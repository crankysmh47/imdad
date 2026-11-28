/**
 * Lightweight automated unit tests for Imdad frontend (Section F.8).
 * Run with: node --test web/tests/run_tests.mjs
 * Requires zero API keys and zero external packages.
 */

import test from "node:test";
import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { dirname, join } from "node:path";

import { resampleMono, encodePcm16LE, float32ToPcm16k, decodePcm16LE, TARGET_SAMPLE_RATE } from "../js/audio/pcm.js";
import { normalizeText, matchLocations, nearestLandmark, setGazetteerEntries } from "../js/dispatcher/gazetteer.js";
import { createLocatingController, LOCATING_PHASES } from "../js/dispatcher/locating-sequence.js";
import { createApiClient, ApiError } from "../js/core/api.js";
import { assignmentRoute, trackingUrl, suggestedDispatchUnit, formatHumanCaseId, suggestDeskFromPin, buildSimulatedRoute, formatEta, haversineKm } from "../js/core/utils.js";

const __dirname = dirname(fileURLToPath(import.meta.url));
const gazetteerData = JSON.parse(readFileSync(join(__dirname, "../data/gazetteer.json"), "utf-8"));
const entries = gazetteerData.entries;
setGazetteerEntries(entries, gazetteerData.match_rules);
const locationCases = JSON.parse(readFileSync(join(__dirname, "location-cases.json"), "utf-8"));

test("tracking links stay on the frontend and live routes use supplied geometry", () => {
  const origin = "https://imdad.test";
  const path = "/?track=demo&case=IMD-demo#caller";
  assert.equal(trackingUrl(path, origin).href, origin + path);
  assert.equal(trackingUrl("//elsewhere.test" + path, origin), null);
  assert.equal(trackingUrl("/?track=demo#caller", origin), null);
  const coordinates = [[73.08, 33.65], [73.09, 33.66]];
  assert.deepEqual(assignmentRoute({ source: "osrm", route: { coordinates } }), { coords: coordinates, simulated: false });
  assert.equal(assignmentRoute({ source: "unavailable", start: coordinates[0], pin: coordinates[1] }), null);
});

test("a reassessed fire takes priority once the requested ambulance is en route", () => {
  const ambulance = { unit_id: "RWP-A2", capability: "ambulance" };
  const fire = { unit_id: "RWP-F1", capability: "fire" };
  const caseView = {
    assessment: { resources: ["ambulance", "fire"] },
    candidates: [ambulance, fire],
    assignments: [{ capability: "ambulance", status: "en_route" }],
  };
  assert.equal(suggestedDispatchUnit(caseView), fire);
  caseView.assignments[0].status = "declined";
  assert.equal(suggestedDispatchUnit(caseView), ambulance);
});

test("PCM resampler downsamples 48kHz to 16kHz with exact 3:1 length and even byte count", () => {
  const input = new Float32Array(4800); // 100ms at 48kHz
  for (let i = 0; i < input.length; i++) {
    input[i] = Math.sin((2 * Math.PI * 440 * i) / 48000) * 0.5;
  }
  const resampled = resampleMono(input, 48000, TARGET_SAMPLE_RATE);
  assert.equal(resampled.length, 1600);

  const pcm = float32ToPcm16k(input, 48000);
  assert.equal(pcm.byteLength, 3200);
  assert.equal(pcm.byteLength % 2, 0);
});

test("PCM 16-bit LE encoder clamps out-of-range samples and round-trips accurately", () => {
  const samples = new Float32Array([-1.5, -1.0, -0.5, 0, 0.5, 1.0, 1.5, Number.NaN]);
  const buf = encodePcm16LE(samples);
  assert.equal(buf.byteLength, samples.length * 2);

  const view = new DataView(buf);
  assert.equal(view.getInt16(0, true), -32768);
  assert.equal(view.getInt16(2, true), -32768);
  assert.equal(view.getInt16(6, true), 0);
  assert.equal(view.getInt16(10, true), 32767);
  assert.equal(view.getInt16(12, true), 32767);
  assert.equal(view.getInt16(14, true), 0);

  const decoded = decodePcm16LE(buf);
  assert.ok(Math.abs(decoded[2] - -0.5) < 0.001);
  assert.ok(Math.abs(decoded[4] - 0.5) < 0.001);
});

test("The two sets of 50 landmarks resolve in English, Urdu and Roman Urdu", () => {
  const core = entries.slice(0, 100);
  for (const desk of ["islamabad", "rawalpindi"]) assert.equal(core.filter((entry) => entry.desk === desk).length, 50);
  for (const entry of core) {
    const context = entry.context ? " Islamabad" : "";
    const roman = entry.aliases.find((alias) => /^[\x00-\x7F]+$/.test(alias) && /[a-z]/i.test(alias) &&
      alias.toLowerCase() !== entry.name.toLowerCase());
    assert.ok(roman, entry.id);
    for (const phrase of [entry.name, entry.urdu, roman]) {
      assert.equal(matchLocations(phrase + context).best?.entry.id, entry.id, phrase);
    }
  }
});

test("Gazetteer geometry and original transcript evidence are constrained to verified matches", () => {
  for (const e of entries) {
    if (!e.coords) {
      assert.equal(e.precision, "unverified");
      assert.equal(e.source, null);
      continue;
    }
    const [lng, lat] = e.coords;
    assert.ok(lng >= 72.8 && lng <= 73.35, `Longitude out of bounds for ${e.id}: ${lng}`);
    assert.ok(lat >= 33.45 && lat <= 33.85, `Latitude out of bounds for ${e.id}: ${lat}`);
    assert.ok(e.source.length && e.source.every(({url, geometry}) =>
      /^https:\/\/www\.openstreetmap\.org\/(node|way|relation)\/\d+$/.test(url) && ["point", "line", "area"].includes(geometry)));
  }
  for (const sample of locationCases) {
    const result = matchLocations(sample.text);
    assert.equal(result.best?.entry.id ?? null, sample.best, sample.text);
    if (sample.qualifier) assert.equal(result.best.qualifier, sample.qualifier, sample.text);
    if (sample.evidence) assert.equal(result.best.matchedAlias, sample.evidence, sample.text);
    if (sample.candidates) assert.deepEqual(result.candidates.map((match) => match.entry.id).sort(), sample.candidates.sort(), sample.text);
    for (const span of result.spans) assert.equal(sample.text.slice(span.start, span.end), span.text, sample.text);
  }

  const faizabadUrdu = "فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔";
  const m1 = matchLocations(faizabadUrdu, entries, { preferredDesk: "rawalpindi" });
  assert.ok(m1.best);
  assert.equal(m1.best.entry.id, "faizabad");
  assert.ok(m1.spans.length >= 1);
  assert.ok(m1.spans[0].text.includes("فیض آباد"));
  assert.equal(m1.candidates.length, 1);

  const m2 = matchLocations("Accident reported near Sector F-10 Markaz", entries, { preferredDesk: "islamabad" });
  assert.equal(m2.best?.entry.id, "f10");

  const m3 = matchLocations("اب گاڑی میں آگ لگ گئی ہے۔", entries);
  assert.equal(m3.best, null);
  assert.equal(m3.candidates.length, 0);

  const near = nearestLandmark([73.08694, 33.66444], entries);
  assert.equal(near?.id, "faizabad");
  assert.equal(normalizeText("  فیض آباد پل! "), "فیض اباد پل");
});

test("Locating timeline progresses through all phases and supports skip & reduced motion", () => {
  let fakeNow = 0;
  let queuedCb = null;
  const phases = [];
  let completed = false;

  const ctrl = createLocatingController({
    now: () => fakeNow,
    raf: (cb) => {
      queuedCb = cb;
      return 1;
    },
    cancelRaf: () => {
      queuedCb = null;
    },
    onPhaseChange: (p) => phases.push(p),
    onComplete: () => {
      completed = true;
    },
  });

  ctrl.start({
    phrase: "Faizabad Bridge",
    target: { name: "Faizabad Bridge", coords: [73.08694, 33.66444], source: "api" },
    candidates: [
      { name: "Faizabad Bridge", coords: [73.08694, 33.66444], isTarget: true },
      { name: "Zero Point", coords: [73.06277, 33.69141], isTarget: false },
    ],
    reducedMotion: false,
  });

  for (const tMs of [10, LOCATING_PHASES.INTERPRETING_END + 1, LOCATING_PHASES.SCAN_END + 1,
    LOCATING_PHASES.MATCH_END + 1, LOCATING_PHASES.CONVERGE_END + 1, LOCATING_PHASES.TOTAL_MS + 10]) {
    fakeNow = tMs;
    if (queuedCb) {
      const fn = queuedCb;
      queuedCb = null;
      fn(fakeNow);
    }
  }
  assert.deepEqual(phases, ["interpreting", "scanning", "matching", "converging", "locked"]);
  assert.equal(completed, true);

  // Reduced motion completes synchronously in locked state with zero animation frames
  const rmPhases = [];
  let rmDone = false;
  const rmCtrl = createLocatingController({
    now: () => 0,
    raf: () => {
      throw new Error("raf must not be called in reduced motion");
    },
    onPhaseChange: (p) => rmPhases.push(p),
    onComplete: () => {
      rmDone = true;
    },
  });
  rmCtrl.start({
    phrase: "Faizabad Bridge",
    target: { name: "Faizabad Bridge", coords: [73.08694, 33.66444], source: "api" },
    reducedMotion: true,
  });
  assert.deepEqual(rmPhases, ["locked"]);
  assert.equal(rmDone, true);

  // Skip finishes immediately
  const skipPhases = [];
  const skipCtrl = createLocatingController({
    now: () => 0,
    raf: (cb) => {
      queuedCb = cb;
      return 1;
    },
    cancelRaf: () => {
      queuedCb = null;
    },
    onPhaseChange: (p) => skipPhases.push(p),
  });
  skipCtrl.start({
    phrase: "Saddar",
    target: { name: "Saddar", coords: [73.05372, 33.59154], source: "gazetteer" },
  });
  assert.equal(skipCtrl.skip(), true);
  assert.deepEqual(skipPhases, ["locked"]);
  assert.equal(skipCtrl.isActive(), false);
});

test("API client uses same-origin paths, retries GET on 503, never retries POST, maps 401/409", async () => {
  const calls = [];
  let failGetOnce = true;

  const mockFetch = async (url, init) => {
    calls.push({ url, method: init.method, headers: init.headers, body: init.body });
    if (url === "/api/v1/health" && failGetOnce) {
      failGetOnce = false;
      return new Response(JSON.stringify({ detail: "Temporary" }), { status: 503 });
    }
    if (url === "/api/v1/health") {
      return new Response(JSON.stringify({ mode: "fixture", ready: true }), { status: 200 });
    }
    if (url === "/api/v1/cases" && init.method === "GET") {
      return new Response(JSON.stringify({ detail: "Session expired" }), { status: 401 });
    }
    if (url.includes("/actions") && init.method === "POST") {
      return new Response(JSON.stringify({ detail: "Unit already reserved" }), { status: 409 });
    }
    return new Response(JSON.stringify({ ok: true }), { status: 200 });
  };

  const client = createApiClient({ fetchImpl: mockFetch });
  const health = await client.health();
  assert.equal(health.data.mode, "fixture");
  assert.equal(calls.filter((c) => c.url === "/api/v1/health").length, 2);

  await assert.rejects(
    () => client.listCases("expired-tok"),
    (err) => err instanceof ApiError && err.status === 401 && err.code === "UNAUTHORIZED"
  );

  const prePostCount = calls.length;
  await assert.rejects(
    () => client.caseAction("IMD-1", "tok", { action: "approve", action_id: "a1" }),
    (err) => err instanceof ApiError && err.status === 409 && err.code === "CONFLICT"
  );
  // POST must never auto-retry
  assert.equal(calls.length - prePostCount, 1);
});

test("Utility helpers format human IDs, suggest desks accurately, and build simulated routes", () => {
  const h1 = formatHumanCaseId("IMD-abc123456789", "rawalpindi");
  const h2 = formatHumanCaseId("IMD-abc123456789", "rawalpindi");
  assert.equal(h1, h2);
  assert.match(h1, /^IMD-RWP-\d{4}$/);

  assert.equal(suggestDeskFromPin([73.08694, 33.66444]), "rawalpindi");
  assert.equal(suggestDeskFromPin([73.0715, 33.7152]), "islamabad");

  const curve = buildSimulatedRoute([73.068, 33.6247], [73.08694, 33.66444], 20);
  assert.equal(curve.length, 21);
  assert.equal(formatEta(270), "5 min");
  assert.equal(formatEta(null), null);
  assert.ok(haversineKm([73.068, 33.6247], [73.08694, 33.66444]) > 4);
});

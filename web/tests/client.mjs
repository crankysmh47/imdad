import assert from "node:assert/strict";
import { pcmEncoder } from "../voice.js";
import { caseReference } from "../ui.js";
import { api, cancelReads, trackingPath, voiceUrl } from "../api.js";

for (const rate of [8000, 16000, 44100, 48000]) {
  const encode = pcmEncoder(rate);
  const frames = new Float32Array(rate).fill(0.5);
  const first = encode(frames.subarray(0, 3));
  const second = encode(frames.subarray(3));
  assert.equal(first.byteLength + second.byteLength, 32000);
  assert.equal(new DataView(second).getInt16(0, true), 16384);
}
assert.notEqual(
  caseReference("NG-123456789abc", "rawalpindi"),
  caseReference("NG-123456789abd", "rawalpindi"),
);
assert.equal(caseReference("NG-example", "rawalpindi"), "NG-example");
globalThis.location = new URL("https://nida.test/");
assert.equal(voiceUrl().href, "wss://nida.test/api/v1/voice");
assert.equal(
  trackingPath("/?track=test&case=test#caller"),
  "/?track=test&case=test#caller",
);
assert.equal(trackingPath("//example.org/?track=a&case=b#caller"), null);
const validFetch = globalThis.fetch;
let attempts = 0;
globalThis.fetch = async (path, options) => {
  assert.equal(path, "/api/v1/health");
  assert.equal(options.method, "GET");
  if (++attempts === 1) return new Response("{}", { status: 503 });
  return Response.json({ ready: true });
};
assert.deepEqual(await api("/health"), { ready: true });
assert.equal(attempts, 2);
globalThis.fetch = async (path, options) => {
  assert.equal(path, "/api/v1/session");
  assert.equal(options.method, "POST");
  return Response.json({ detail: "Incorrect credentials" }, { status: 401 });
};
await assert.rejects(api("/session", null, { role: "crew" }), { status: 401 });
globalThis.fetch = async (_, options) =>
  new Promise((_, reject) =>
    options.signal.addEventListener(
      "abort",
      () => reject(options.signal.reason),
      { once: true },
    ),
  );
const reading = api("/cases");
cancelReads();
await assert.rejects(reading, { name: "AbortError" });
globalThis.fetch = validFetch;
console.log(
  "API retry, HTTP errors, abort, scoped link, case reference and PCM encoding passed.",
);

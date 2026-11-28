/**
 * Local Twin Cities gazetteer matcher for Nida-Grid.
 * Pure, deterministic matching against web/data/gazetteer.json (no external geocoding calls).
 * Supports Urdu script normalization, English/Roman Urdu aliases, phrase span highlighting,
 * and candidate scoring for the locating choreography.
 */

let cachedEntries = null;

export function normalizeText(raw) {
  if (!raw || typeof raw !== "string") return "";
  return raw
    .toLowerCase()
    // Normalize common Urdu/Arabic character variants
    .replace(/[\u064A\u06CC]/g, "ی")
    .replace(/[\u0643\u06A9]/g, "ک")
    .replace(/[\u0622\u0623\u0625\u0627]/g, "ا")
    .replace(/[\u06C1\u06BE\u0647]/g, "ہ")
    .replace(/[\u064B-\u065F\u0670]/g, "") // strip diacritics
    .replace(/[-_.,!?؟،؛:()]/g, " ")
    .replace(/\s+/g, " ")
    .trim();
}

export async function loadGazetteer(url = "/data/gazetteer.json") {
  if (cachedEntries) return cachedEntries;
  const res = await fetch(url);
  if (!res.ok) throw new Error(`Failed to load gazetteer (${res.status})`);
  const data = await res.json();
  cachedEntries = Array.isArray(data?.entries) ? data.entries : [];
  return cachedEntries;
}

export function setGazetteerEntries(entries) {
  cachedEntries = Array.isArray(entries) ? entries : [];
}

/**
 * Match a transcript or place query against gazetteer entries.
 * Returns ranked candidates: { entry, matchedAlias, score, confidence, source: "gazetteer" }.
 * Also returns matched raw substrings for underlining in the Urdu transcript.
 */
export function matchLocations(text, entries = cachedEntries || [], { preferredDesk = null, limit = 4 } = {}) {
  if (!text || !entries || !entries.length) {
    return { best: null, candidates: [], spans: [] };
  }
  const norm = normalizeText(text);
  if (!norm) return { best: null, candidates: [], spans: [] };

  const matches = [];
  const rawSpans = [];

  for (const entry of entries) {
    const allAliases = [entry.name, entry.urdu, ...(entry.aliases || [])].filter(Boolean);
    let bestScore = 0;
    let bestAlias = null;

    for (const alias of allAliases) {
      const normAlias = normalizeText(alias);
      if (!normAlias || normAlias.length < 2) continue;

      // Exact or word-boundary substring match
      const idx = norm.indexOf(normAlias);
      if (idx !== -1) {
        const beforeOk = idx === 0 || norm[idx - 1] === " ";
        const afterIdx = idx + normAlias.length;
        const afterOk = afterIdx === norm.length || norm[afterIdx] === " ";
        let score = 0.65 + Math.min(0.28, normAlias.length * 0.02);
        if (beforeOk && afterOk) score += 0.06;
        if (preferredDesk && entry.desk === preferredDesk) score += 0.03;
        score = Math.min(0.98, Number(score.toFixed(2)));
        if (score > bestScore) {
          bestScore = score;
          bestAlias = alias;
        }
        // Locate raw alias in original text (case-insensitive) for transcript underline
        const rawIdx = findRawSpan(text, alias);
        if (rawIdx) {
          rawSpans.push({ start: rawIdx.start, end: rawIdx.end, text: text.slice(rawIdx.start, rawIdx.end), entry });
        }
      }
    }

    if (bestScore > 0) {
      matches.push({
        entry,
        matchedAlias: bestAlias,
        score: bestScore,
        confidence: bestScore,
        source: "gazetteer",
      });
    }
  }

  matches.sort((a, b) => b.score - a.score || a.entry.id.localeCompare(b.entry.id));

  // If we found 1 strong match, add 2-3 nearby same-desk distractors with lower score
  // ONLY for the candidate-matching radar visualization when helpful, clearly scored lower.
  let candidates = matches.slice(0, limit);
  if (candidates.length === 1 && entries.length > 1) {
    const top = candidates[0].entry;
    const nearby = entries
      .filter((e) => e.id !== top.id)
      .map((e) => ({
        entry: e,
        dist: Math.hypot(e.coords[0] - top.coords[0], e.coords[1] - top.coords[1]),
      }))
      .sort((a, b) => a.dist - b.dist)
      .slice(0, 2)
      .map((item, i) => ({
        entry: item.entry,
        matchedAlias: item.entry.name,
        score: Number((0.42 - i * 0.11).toFixed(2)),
        confidence: Number((0.42 - i * 0.11).toFixed(2)),
        source: "gazetteer",
        nearbyCandidate: true,
      }));
    candidates = [...candidates, ...nearby];
  }

  // Deduplicate overlapping spans, preferring longer matches
  rawSpans.sort((a, b) => a.start - b.start || (b.end - b.start) - (a.end - a.start));
  const spans = [];
  for (const sp of rawSpans) {
    const last = spans[spans.length - 1];
    if (!last || sp.start >= last.end) {
      spans.push(sp);
    }
  }

  return {
    best: matches[0] || null,
    candidates,
    spans,
  };
}

function findRawSpan(text, alias) {
  const lowerText = text.toLowerCase();
  const lowerAlias = alias.toLowerCase();
  const pos = lowerText.indexOf(lowerAlias);
  if (pos !== -1) {
    return { start: pos, end: pos + alias.length };
  }
  return null;
}

/**
 * Find the closest gazetteer landmark to a [lng, lat] coordinate (within ~2.5km).
 */
export function nearestLandmark(pin, entries = cachedEntries || []) {
  if (!Array.isArray(pin) || pin.length !== 2 || !entries.length) return null;
  let best = null;
  let bestDist = Infinity;
  for (const entry of entries) {
    const d = Math.hypot(entry.coords[0] - pin[0], entry.coords[1] - pin[1]);
    if (d < bestDist) {
      bestDist = d;
      best = entry;
    }
  }
  // ~0.025 deg is roughly 2.5km
  return bestDist <= 0.025 ? best : null;
}

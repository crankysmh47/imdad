/** Deterministic Twin Cities aliases with evidence offsets into the original transcript. */
let cachedEntries = null;
let loadPending = null;
const compiledGazetteers = new WeakMap();
const LETTERS = /[\p{L}\p{N}]/u;
const MARKS = /[\p{M}\u200c\u200dـ]/u;
const inputChars = [..."أإآيكہه٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹"];
const outputChars = [..."ااایکہہ01234567890123456789"];
const substitutions = new Map(inputChars.map((char, index) => [char, outputChars[index]]));

function tokenize(text) {
  const tokens = [];
  let value = "";
  let start = 0;
  let end = 0;
  let offset = 0;
  for (const scalar of text) {
    const next = offset + scalar.length;
    for (const char of scalar.toLowerCase().normalize("NFKD")) {
      const letter = substitutions.get(char) || char;
      if (MARKS.test(letter)) {
        if (value) end = next;
      } else if (LETTERS.test(letter)) {
        if (!value) start = offset;
        value += letter;
        end = next;
      } else if (value) {
        tokens.push({ value, start, end });
        value = "";
      }
    }
    offset = next;
  }
  if (value) tokens.push({ value, start, end });
  return tokens;
}

const wordList = (text) => tokenize(text).map(({ value }) => value);
export const normalizeText = (text) => typeof text === "string" ? wordList(text).join(" ") : "";

function starts(words, phrase) { return phrase.every((word, i) => words[i] === word); }
function findPrefix(words, phrases = []) { return phrases.find((phrase) => starts(words, phrase)); }
function ends(words, phrases = []) { return phrases.some((phrase) => phrase.length <= words.length && starts(words.slice(-phrase.length), phrase)); }
function includes(words, phrases = []) { return phrases.length > 0 && words.some((_word, i) => findPrefix(words.slice(i), phrases)); }

export async function loadGazetteer(url = "/data/gazetteer.json") {
  if (cachedEntries) return cachedEntries;
  if (!loadPending) {
    loadPending = fetch(url).then(async (response) => {
      if (!response.ok) throw new Error("Failed to load gazetteer (" + response.status + ")");
      const data = await response.json();
      setGazetteerEntries(data.entries, data.match_rules);
      return cachedEntries;
    }).finally(() => { loadPending = null; });
  }
  return loadPending;
}

function compile(entries, rules = {}) {
  const aliases = new Map();
  const patterns = new Map();
  const digits = new Map();
  for (const [name, values] of Object.entries(rules)) {
    if (Array.isArray(values)) patterns.set(name, values.map(wordList));
  }
  for (const [digit, values] of Object.entries(rules.digits || {})) {
    for (const value of values) digits.set(normalizeText(value), digit);
  }
  for (const entry of entries) {
    const phrases = new Set([entry.name, entry.urdu, ...(entry.aliases || [])].filter(Boolean).map(normalizeText));
    for (const phrase of phrases) {
      if (!phrase) continue;
      const words = phrase.split(" ");
      if (!aliases.has(words[0])) aliases.set(words[0], []);
      aliases.get(words[0]).push({ entry, words });
    }
  }
  const compiled = { aliases, patterns, digits };
  compiledGazetteers.set(entries, compiled);
  return compiled;
}

export function setGazetteerEntries(entries, rules) {
  cachedEntries = Array.isArray(entries) ? entries : [];
  compile(cachedEntries, rules);
}

export function matchLocations(text, entries = cachedEntries || [], { preferredDesk = null, limit = 5 } = {}) {
  if (typeof text !== "string" || !text || !entries.length) return { best: null, candidates: [], spans: [] };
  const { aliases, patterns, digits } = compiledGazetteers.get(entries) || compile(entries);
  const tokens = tokenize(text);
  const words = tokens.map(({ value }) => value);
  const uncertain = includes(words, patterns.get("uncertain"));
  const matches = [];
  for (const [index, word] of words.entries()) {
    for (const { entry, words: phrase } of aliases.get(word) || []) {
      if (!starts(words.slice(index), phrase) || (entry.context && !includes(words, patterns.get(entry.context)))) continue;
      const aliasEnd = index + phrase.length;
      let end = aliasEnd;
      const before = words.slice(Math.max(0, index - 5), index);
      let after = words.slice(end, end + 5);
      let qualifier = "";
      const digit = digits.get(after[0]);
      if (entry.sector && digit) {
        const separator = text.slice(tokens[end - 1].end, tokens[end].start);
        if (separator.includes("/") || findPrefix(after.slice(1), patterns.get("scene_after"))) {
          qualifier = entry.sector + "/" + digit;
          end += 1;
          after = after.slice(1);
        }
      }
      const subarea = entry.sector ? findPrefix(after, patterns.get("subarea")) : null;
      const block = ["development", "neighborhood"].includes(entry.kind) && after.length >= 2
        ? findPrefix(after, patterns.get("block")) : null;
      const gate = findPrefix(after, patterns.get("gate"));
      const direction = entry.boundary_sensitive ? findPrefix(after, patterns.get("direction")) : null;
      const explicitEntry = Boolean(gate && findPrefix(after.slice(gate.length), patterns.get("scene_after")));
      const length = subarea?.length || (block ? 2 : 0) || gate?.length || direction?.length || 0;
      if (!qualifier && length) {
        qualifier = text.slice(tokens[end].start, tokens[end + length - 1].end);
        end += length;
        after = after.slice(length);
      }
      const rejected = !uncertain && (findPrefix(after, patterns.get("correction")) || ends(before, patterns.get("negative_before")));
      const background = findPrefix(after, patterns.get("travel_after")) || ends(before, patterns.get("travel_before"));
      const scene = findPrefix(after, patterns.get("scene_after")) || ends(before, patterns.get("scene_before")) || qualifier;
      const start = tokens[index].start;
      const stop = tokens[end - 1].end;
      matches.push({
        entry, start, end: stop, aliasEnd: tokens[aliasEnd - 1].end,
        matchedAlias: text.slice(start, stop), qualifier, rejected: Boolean(rejected),
        background: Boolean(background), scene: Boolean(scene), explicitEntry, source: "gazetteer",
        reference: entry.subsectors?.[qualifier.split("/").at(-1)]?.coords || entry.coords,
      });
    }
  }
  const specific = matches.filter((match) => !matches.some((other) => other.start <= match.start && other.aliasEnd >= match.aliasEnd &&
    (other.start !== match.start || other.aliasEnd !== match.aliasEnd)));
  specific.sort((a, b) => a.start - b.start || b.end - a.end || a.entry.id.localeCompare(b.entry.id));
  const unique = new Map();
  const spans = [];
  const relevance = (match) => 8 * Number(!match.rejected) + 4 * Number(!match.background) +
    2 * Number(match.explicitEntry) + Number(match.scene);
  for (const match of specific) {
    const previous = unique.get(match.entry.id);
    if (!previous || relevance(match) >= relevance(previous)) unique.set(match.entry.id, match);
    if (!spans.length || match.start >= spans.at(-1).end) {
      spans.push({ start: match.start, end: match.end, text: match.matchedAlias, entry: match.entry });
    }
  }
  const eligible = [...unique.values()].filter((match) => !match.rejected && !match.background)
    .sort((a, b) => relevance(b) - relevance(a) || Number(b.entry.desk === preferredDesk) - Number(a.entry.desk === preferredDesk) ||
      a.entry.id.localeCompare(b.entry.id));
  const scene = eligible.filter((match) => match.scene);
  const precise = eligible.filter((match) => match.explicitEntry);
  const conflict = eligible.length > 1 && (uncertain || includes(words, patterns.get("alternative")));
  const best = eligible.length === 1 ? eligible[0] : !conflict && precise.length === 1
    ? precise[0] : !conflict && scene.length === 1 ? scene[0] : null;
  return { best, candidates: eligible.slice(0, limit), spans };
}

export function nearestLandmark(pin, entries = cachedEntries || []) {
  if (!Array.isArray(pin) || pin.length !== 2) return null;
  let closest = null;
  let closestDistance = 0.025;
  for (const entry of entries) {
    if (!entry.coords || !["point", "junction"].includes(entry.precision)) continue;
    const distance = Math.hypot(entry.coords[0] - pin[0], entry.coords[1] - pin[1]);
    if (distance < closestDistance) {
      closest = entry;
      closestDistance = distance;
    }
  }
  return closest;
}

// The map and confirmation action must use the same scene coordinates.
export function sceneMapPoint(caseView, localPin, locatingTarget) {
  const suggestion = caseView.location_suggestion;
  const reference = !caseView.pin_confirmed && suggestion?.name ? suggestion.reference : null;
  return [localPin, caseView.pin, reference, locatingTarget?.coords].find(
    (point) => Array.isArray(point) && point.length === 2 && point.every(Number.isFinite)
  ) || null;
}

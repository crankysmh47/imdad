"""Training landmark resolution and short-lived, opt-in browser GPS."""

import json
import math
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock

from fastapi import HTTPException

GAZETTEER = json.loads(
    (Path(__file__).parent / "web/data/gazetteer.json").read_text(encoding="utf-8")
)
LANDMARKS = GAZETTEER["entries"]
RULES = GAZETTEER.get("match_rules", {})
CHARACTERS = str.maketrans("أإآيكہه٠١٢٣٤٥٦٧٨٩۰۱۲۳۴۵۶۷۸۹", "ااایکہہ01234567890123456789")


def _tokens(text):
    """Return normalized words with offsets back into the original transcript."""
    tokens = []
    buffer = []
    start = end = 0
    for offset, char in enumerate(text):
        for letter in unicodedata.normalize("NFKD", char.lower()).translate(CHARACTERS):
            if unicodedata.category(letter)[0] == "M" or letter in "\u200c\u200dـ":
                if buffer:
                    end = offset + 1
            elif letter.isalnum():
                if not buffer:
                    start = offset
                buffer.append(letter)
                end = offset + 1
            elif buffer:
                tokens.append(("".join(buffer), start, end))
                buffer = []
    if buffer:
        tokens.append(("".join(buffer), start, end))
    return tokens


def _word_list(text):
    return [word for word, _, _ in _tokens(text)]


def _phrases(values):
    return tuple(tuple(_word_list(value)) for value in values)


def _starts(words, phrases):
    return any(tuple(words[:len(phrase)]) == phrase for phrase in phrases)


def _ends(words, phrases):
    return any(tuple(words[-len(phrase):]) == phrase for phrase in phrases)


def _includes(words, phrases):
    return any(_starts(words[i:], phrases) for i in range(len(words)))


PATTERNS = {key: _phrases(values) for key, values in RULES.items() if isinstance(values, list)}
SECTOR_DIGITS = {word: str(digit) for digit, group in RULES.get("digits", {}).items() for text in group for word in _word_list(text)}
ALIASES = {}
for _entry in LANDMARKS:
    for _alias in set((_entry["name"], _entry["urdu"], *_entry["aliases"])):
        _words = _word_list(_alias)
        if _words:
            ALIASES.setdefault(_words[0], {})[(_entry["id"], tuple(_words))] = _entry


def resolve_location(text, desk=None):
    tokens = _tokens(text)
    words = [token[0] for token in tokens]
    uncertain = _includes(words, PATTERNS.get("uncertain", ()))
    matches = []
    for start, word in enumerate(words):
        for (_, phrase), entry in ALIASES.get(word, {}).items():
            end = start + len(phrase)
            if tuple(words[start:end]) != phrase:
                continue
            alias_end = end
            if entry.get("context") and not _includes(words, PATTERNS.get(entry["context"], ())):
                continue
            before, after = words[max(0, start - 5):start], words[end:end + 5]
            qualifier = ""
            digit = SECTOR_DIGITS.get(after[0]) if after else None
            if entry.get("sector") and digit:
                slash = "/" in text[tokens[end - 1][2]:tokens[end][1]]
                if slash or _starts(after[1:], PATTERNS.get("scene_after", ())):
                    qualifier = entry["sector"] + "/" + digit
                    end += 1
                    after = after[1:]
            if not qualifier and entry.get("sector") and _starts(after, PATTERNS.get("subarea", ())):
                qualifier = text[tokens[end][1]:tokens[end][2]]
                end += 1
                after = after[1:]
            if not qualifier and entry["kind"] in ("development", "neighborhood") and len(after) >= 2 and _starts(after, PATTERNS.get("block", ())):
                qualifier = text[tokens[end][1]:tokens[end + 1][2]]
                end += 2
                after = after[2:]
            gate = next((phrase for phrase in PATTERNS.get("gate", ()) if tuple(after[:len(phrase)]) == phrase), ())
            explicit_entry = bool(gate) and _starts(after[len(gate):], PATTERNS.get("scene_after", ()))
            if not qualifier and gate:
                qualifier = text[tokens[end][1]:tokens[end + len(gate) - 1][2]]
                end += len(gate)
                after = after[len(gate):]
            if not qualifier and entry.get("boundary_sensitive"):
                direction = next((phrase for phrase in PATTERNS.get("direction", ())
                                  if tuple(after[:len(phrase)]) == phrase), ())
                if direction:
                    qualifier = text[tokens[end][1]:tokens[end + len(direction) - 1][2]]
                    end += len(direction)
                    after = after[len(direction):]
            rejected = not uncertain and (_starts(after, PATTERNS.get("correction", ())) or
                                         _ends(before, PATTERNS.get("negative_before", ())))
            background = (_starts(after, PATTERNS.get("travel_after", ())) or
                          _ends(before, PATTERNS.get("travel_before", ())))
            scene = (_starts(after, PATTERNS.get("scene_after", ())) or
                     _ends(before, PATTERNS.get("scene_before", ())) or bool(qualifier))
            matches.append({"entry": entry, "start": tokens[start][1], "end": tokens[end - 1][2],
                            "alias_end": tokens[alias_end - 1][2], "qualifier": qualifier,
                            "rejected": rejected, "background": background, "scene": scene,
                            "explicit_entry": explicit_entry})

    matches.sort(key=lambda match: (match["start"], -match["end"], match["entry"]["id"]))
    candidates = {}
    for match in matches:
        if any(other["start"] <= match["start"] and other["alias_end"] >= match["alias_end"] and
               (other["start"], other["alias_end"]) != (match["start"], match["alias_end"]) for other in matches):
            continue
        key = match["entry"]["id"]
        score = (not match["rejected"], not match["background"], match["explicit_entry"], match["scene"])
        current = candidates.get(key)
        if not current or score >= current[0]:
            candidates[key] = (score, match)

    ranked = [pair[1] for pair in sorted(candidates.values(),
              key=lambda pair: (*(-int(value) for value in pair[0]),
                                pair[1]["entry"]["desk"] != desk, pair[1]["entry"]["id"]))]
    eligible = [match for match in ranked if not match["rejected"] and not match["background"]]
    scene = [match for match in eligible if match["scene"]]
    conflict = len(eligible) > 1 and (_includes(words, PATTERNS.get("alternative", ())) or uncertain)
    precise = [match for match in eligible if match["explicit_entry"]]
    best = eligible[0] if len(eligible) == 1 else None
    if not conflict and not best:
        best = precise[0] if len(precise) == 1 else scene[0] if len(scene) == 1 else None
    return best, eligible


def _location_option(text, match):
    entry = match["entry"]
    qualifier = match["qualifier"]
    subsection = entry.get("subsectors", {}).get(qualifier.split("/")[-1])
    return {
        "name": entry["name"],
        "evidence": text[match["start"]:match["end"]],
        "qualifier": qualifier,
        "precision": entry["precision"],
        "boundary_sensitive": entry.get("boundary_sensitive", False),
        "reference": subsection["coords"] if subsection else entry["coords"],
    }


def location_suggestion(text, desk=None):
    best, candidates = resolve_location(text, desk)
    if not candidates:
        return None
    options = [_location_option(text, match) for match in candidates[:5]]
    if best is None:
        return {"candidates": options, "precision": "ambiguous", "name": None, "point": None}
    result = _location_option(text, best)
    point = result["reference"] if result["precision"] in ("point", "junction") and not best["qualifier"] else None
    return {**result, "point": point, "candidates": options}


class LivePositions:
    """Only the latest fix, in memory for the single app process."""

    def __init__(self):
        self._fixes = {}
        self._lock = Lock()

    def read(self, key):
        with self._lock:
            fix = self._fixes.get(key)
            if fix and fix[0] <= time.monotonic():
                self._fixes.pop(key)
                return None
            return self._public(fix[1]) if fix else None

    @staticmethod
    def _public(fix):
        return {k: v for k, v in fix.items() if not k.startswith("_")}

    def write(self, key, point, *, owner=None, metadata=None):
        with self._lock:
            now = time.monotonic()
            for expired in [k for k, (until, _) in self._fixes.items() if until <= now]:
                self._fixes.pop(expired)
            current = self._fixes.get(key)
            if current and owner and current[1].get("_owner") not in (None, owner):
                raise HTTPException(409, "Another phone is sharing this unit. Stop sharing there or wait for its fix to expire.")
            if point is None:
                self._fixes.pop(key, None)
                return None
            received = time.time()
            metadata = metadata or {}
            captured = metadata.get("captured_at", received * 1000)
            accuracy = metadata.get("accuracy")
            if type(captured) not in (int, float) or not math.isfinite(captured) or abs(captured / 1000 - received) > 30:
                raise HTTPException(422, "Share a recent location fix.")
            if accuracy is not None and (type(accuracy) not in (int, float) or not math.isfinite(accuracy) or accuracy < 0):
                raise HTTPException(422, "Invalid GPS accuracy.")
            if current and current[1]["_captured"] > captured:
                raise HTTPException(409, "A more recent location is already shown.")
            fix = {"point": point, "at": datetime.fromtimestamp(captured / 1000, timezone.utc).isoformat(), "accuracy": accuracy,
                   "_owner": owner, "_captured": captured}
            self._fixes[key] = (now + 30, fix)
            return self._public(fix)

"""Training landmark resolution and short-lived, opt-in browser GPS."""

import json
import re
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock

LANDMARKS = json.loads(
    (Path(__file__).parent / "web/data/gazetteer.json").read_text(encoding="utf-8")
)["entries"]


def _normalized(text):
    text = unicodedata.normalize("NFKC", text.lower())
    text = re.sub(r"[ؐ-ًؚ-ٰٟـ]", "", text)
    text = text.translate(str.maketrans("أإآيك", "ااایک"))
    return " " + re.sub(r"[^\w]+|_", " ", text).strip() + " "


def spoken_location(text):
    spoken = _normalized(text)
    matches = [
        (place["name"], place["coords"]) for place in LANDMARKS
        if any(_normalized(alias) in spoken for alias in place["aliases"])
    ]
    return matches[0] if len(matches) == 1 else None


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
            return fix[1] if fix else None

    def write(self, key, point):
        with self._lock:
            now = time.monotonic()
            for expired in [k for k, (until, _) in self._fixes.items() if until <= now]:
                self._fixes.pop(expired)
            if point is None:
                self._fixes.pop(key, None)
                return None
            fix = {"point": point, "at": datetime.now(timezone.utc).isoformat()}
            self._fixes[key] = (now + 30, fix)
            return fix

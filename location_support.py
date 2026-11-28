"""Training landmark resolution and short-lived, opt-in browser GPS."""

import json
import math
import re
import time
import unicodedata
from datetime import datetime, timezone
from pathlib import Path
from threading import Lock

from fastapi import HTTPException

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

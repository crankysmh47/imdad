"""Revision-scoped operator corrections and optional Urdu synthesis."""

import base64
import io
import json
import os
import re
import threading
import wave
from functools import lru_cache
from uuid import uuid4

from fastapi import HTTPException

FIELDS = ("place_text", "incident_detail", "affected", "injury", "fire", "trapped")
_tts_lock = threading.Lock()


def make_readback(data, turns, revision):
    field = data.get("field")
    value = data.get("value")
    script = data.get("script")
    source = next((turn for turn in turns if turn["seq"] == data.get("seq") and turn["role"] == "caller"), None)
    if field not in FIELDS or source is None or not isinstance(script, str) or not 1 <= len(script.strip()) <= 320:
        raise HTTPException(422, "Choose a caller turn, a field, and a short Urdu readback.")
    if field == "affected":
        valid = type(value) is int and 0 <= value <= 999
    elif field in ("injury", "fire", "trapped"):
        valid = value in ("reported", "denied", "unknown")
    else:
        valid = isinstance(value, str) and 1 <= len(value.strip()) <= 240
    if not valid:
        raise HTTPException(422, "Invalid corrected value.")
    return {
        "id": str(uuid4()), "revision": revision, "seq": source["seq"],
        "field": field, "original": source["text"], "value": value, "script": script.strip(),
        "state": "sent",
    }


def readbacks(conn, case_id):
    return [json.loads(row[0]) for row in conn.execute(
        "SELECT payload_json FROM readbacks WHERE case_id = ? ORDER BY rowid", (case_id,)
    )]


def apply_readbacks(assessment, records):
    if not assessment:
        return assessment
    confirmed = {}
    for item in records:
        if item["state"] == "confirmed":
            confirmed[item["field"]] = item["value"]
    result = dict(assessment)
    if not confirmed:
        return result
    hazards = dict(result["hazards"])
    resources = list(result["resources"])
    for field, value in confirmed.items():
        if field in hazards:
            hazards[field] = value
            service = {"injury": "ambulance", "fire": "fire", "trapped": "rescue"}[field]
            if value == "reported" and service not in resources:
                resources.append(service)
            if value != "reported" and service in resources and (field != "injury" or not {"crash", "medical"}.intersection(result["tags"])):
                resources.remove(service)
        else:
            result[field] = value
    result.update(hazards=hazards, resources=resources, confirmed_corrections=confirmed)
    if resources:
        result.update(action="suggest_dispatch", urgency="prompt_review")
    elif result["action"] == "suggest_dispatch":
        result.update(action="clarify", urgency="unknown")
    return result


@lru_cache(maxsize=2)
def _voice(model_path):
    from piper import PiperVoice
    return PiperVoice.load(model_path)


_SECTOR_LETTERS = {
    "D": "ڈی",
    "E": "ای",
    "F": "ایف",
    "G": "جی",
    "H": "ایچ",
    "I": "آئی",
}


def _normalize_urdu_tts_script(script: str) -> str:
    """Phoneticize mixed Latin Twin Cities tokens so Piper ur_PK reads them clearly."""
    normalized = re.sub(r"\bI\.?J\.?P\.?\b", "آئی جے پی", script, flags=re.IGNORECASE)
    normalized = re.sub(r"\bPIMS\b", "پمز", normalized, flags=re.IGNORECASE)
    normalized = re.sub(r"\bG\.?T\.?\b", "جی ٹی", normalized, flags=re.IGNORECASE)

    def _replace_sector(match: re.Match) -> str:
        letter = _SECTOR_LETTERS.get(match.group(1).upper(), match.group(1))
        return f"{letter} {match.group(2)}"

    return re.sub(r"\b([DEFGHI])-?(\d{1,2})\b", _replace_sector, normalized, flags=re.IGNORECASE)


def synthesize(script):
    english = bool(re.search(r"[A-Za-z]", script)) and not re.search(r"[\u0600-\u06ff]", script)
    path = os.getenv("IMDAD_ENGLISH_VOICE" if english else "IMDAD_URDU_VOICE")
    if not path:
        raise HTTPException(503, "Readback audio is unavailable. Read the displayed script over push-to-talk.")
    spoken = script if english else _normalize_urdu_tts_script(script)
    try:
        with _tts_lock:
            output = io.BytesIO()
            with wave.open(output, "wb") as wav:
                _voice(path).synthesize_wav(spoken, wav)
        return {"audio": base64.b64encode(output.getvalue()).decode("ascii")}
    except (ImportError, OSError, RuntimeError, ValueError) as error:
        raise HTTPException(503, "Readback audio is unavailable. Read the displayed script over push-to-talk.") from error

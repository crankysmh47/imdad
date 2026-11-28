"""Protect credential rollover, Urdu facts, roster and readback scope."""

import os
import sys
import tempfile
from email.message import Message
from pathlib import Path
from unittest.mock import patch
from urllib.error import HTTPError
from urllib.request import Request
from uuid import uuid4

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
from fastapi.testclient import TestClient
from backend import groq_io
from backend.assess import assess_turns
from backend.voice import transcribe_pcm_16k
from run import create_app


def check_groq():
    request = Request(groq_io.GROQ_BASE + "/chat/completions")
    headers = Message()
    headers["Retry-After"] = "8"
    invalid = HTTPError(request.full_url, 401, "", headers, None)
    throttled = HTTPError(request.full_url, 429, "", headers, None)
    with patch.object(groq_io, "groq_keys", return_value=["fake-revoked", "fake-valid"]), \
         patch.object(groq_io, "urlopen", side_effect=[invalid, "ok", throttled]) as send:
        assert groq_io.open_inference(request, timeout=1, model="test") == "ok"
        assert request.get_header("Authorization") == "Bearer fake-valid"
        for _ in range(2):
            try:
                groq_io.open_inference(request, timeout=1, model="test")
            except OSError:
                pass
            else:
                raise AssertionError("Rate limiting should return promptly during cooldown")
        assert send.call_count == 3


def check_http():
    with tempfile.TemporaryDirectory() as tmp, patch.dict(os.environ, {
        "IMDAD_DB_PATH": str(Path(tmp) / "release.db"), "IMDAD_LLM_PROVIDER": "stub",
        "IMDAD_ASR_PROVIDER": "stub", "IMDAD_OSRM_BASE": "offline", "IMDAD_PASSCODE": "release-test",
    }), TestClient(create_app(live=True)) as client:
        def call(path, token=None, expect=200, **payload):
            request = client.post if payload else client.get
            headers = {"Authorization": "Bearer " + token} if token else {}
            response = request("/api/v1" + path, headers=headers, **({"json": payload} if payload else {}))
            assert response.status_code == expect, (response.status_code, response.text)
            return response.json()

        def sign(role, name):
            return call("/session", role=role, id=name, passcode="release-test")["token"]

        rwp, isb = sign("dispatcher", "rawalpindi"), sign("dispatcher", "islamabad")
        unit = dict(unit_id="RWP-TEST", name="Release ambulance", capability="ambulance",
                    state="available", start=[73.08, 33.66])
        call("/units", rwp, **unit)
        call("/units", isb, expect=409, **unit)
        assert {u["unit_id"] for u in call("/units", rwp)["units"]} >= {"RWP-TEST"}
        ticket = call("/cases", desk="rawalpindi", pin=[73.08, 33.66], text="Crash at Faizabad")
        path, caller = "/cases/" + ticket["case_id"], ticket["caller_token"]
        original = call(path, rwp)

        def action(token, verb, **kwargs):
            return call(path + "/actions", token, action_id=str(uuid4()), action=verb, **kwargs)

        corrected = action(rwp, "correct_readback", seq=1, revision=original["assessment"]["revision"], previous=None,
                           field="place_text", value="Khanna Bridge", script="کیا آپ کھنہ پل پر ہیں؟")
        item = corrected["readbacks"][-1]
        assert call(path, caller)["readback"]["script"] == item["script"]
        call(path + "/readback/" + item["id"], isb, expect=403)
        call(path + "/readback/" + item["id"], caller, expect=503)
        action(caller, "readback_reply", readback_id=item["id"], reply="confirmed")
        confirmed = call(path, rwp)
        assert confirmed["turns"] == original["turns"]
        assert confirmed["assessment"]["place_text"] == "Khanna Bridge"
        assert confirmed["assessment"]["revision"] > original["assessment"]["revision"]
        action(rwp, "confirm_pin")
        assignment = action(rwp, "approve", unit_id="RWP-TEST", capability="ambulance",
                            reason="Fixture coverage", revision=None)["assignments"][0]
        call("/units", rwp, expect=409, **(unit | {"state": "retired"}))
        crew1, crew2 = sign("crew", "RWP-TEST"), sign("crew", "RWP-TEST")
        assignment_path = "/crew/assignments/" + assignment["assignment_id"]
        call(assignment_path + "/actions", crew1, action="acknowledge", action_id=str(uuid4()))
        call(assignment_path + "/location", crew1, point=[73.08, 33.66], accuracy=12)
        call(assignment_path + "/location", crew2, expect=409, point=[73.08, 33.66])
        call(assignment_path + "/location", crew1, point=None)
        call(assignment_path + "/location", crew2, point=[73.08, 33.66])
        handoff = call("/cases", desk="rawalpindi", pin=[73.071, 33.704])
        handoff_path = "/cases/" + handoff["case_id"]
        call(handoff_path + "/transfer", rwp, desk="islamabad", reason="Islamabad approach")
        call(handoff_path, rwp, expect=403)
        assert call(handoff_path, isb)["desk"] == "islamabad"
        outside = call("/cases", desk="rawalpindi", pin=[74.3587, 31.5204])
        call("/cases/" + outside["case_id"] + "/actions", rwp, expect=409,
             action="confirm_pin", action_id=str(uuid4()))


if __name__ == "__main__":
    with patch.dict(os.environ, {"IMDAD_LLM_PROVIDER": "stub"}):
        for text, field, expected in [
            ("بس دھواں نظر آ رہا ہے۔ مجھے معلوم نہیں کہ آگ لگی ہے یا نہیں۔", "fire", "unknown"),
            ("ایک آدمی لفٹ میں پھنسا ہوا ہے، کسی کو چوٹ نہیں آئی۔", "injury", "denied"),
        ]:
            assert assess_turns([{"seq": 1, "role": "caller", "text": text}], 1)["hazards"][field] == expected
        assert transcribe_pcm_16k(bytes(64_000)) == ""
    check_groq()
    check_http()
    print("Urdu facts, roster, GPS ownership, coverage, readback scoping and Groq failover passed.")

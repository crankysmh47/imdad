"""Check the shared text fixtures and both ticket APIs against the offline gazetteer."""

import json
import os
import sys
import tempfile
from pathlib import Path
from unittest.mock import patch
from uuid import uuid4

from fastapi.testclient import TestClient

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))

from location_support import LANDMARKS, location_suggestion, resolve_location
from run import create_app


def check_matcher():
    for desk in ("islamabad", "rawalpindi"):
        rows = [row for row in LANDMARKS[:100] if row["desk"] == desk]
        assert len(rows) == 50
        for row in rows:
            roman = next(alias for alias in row["aliases"] if alias.isascii() and any(c.isalpha() for c in alias)
                         and alias.casefold() != row["name"].casefold())
            context = " Islamabad" if row.get("context") else ""
            for phrase in (row["name"], row["urdu"], roman):
                match, _ = resolve_location(phrase + context, desk)
                assert match and match["entry"]["id"] == row["id"], (row["id"], phrase)

    fixture = ROOT / "web/tests/location-cases.json"
    for sample in json.loads(fixture.read_text(encoding="utf-8")):
        match, candidates = resolve_location(sample["text"])
        assert (match["entry"]["id"] if match else None) == sample["best"], sample["text"]
        if "candidates" in sample:
            assert sorted(item["entry"]["id"] for item in candidates) == sorted(sample["candidates"])
        if match and "qualifier" in sample:
            assert match["qualifier"] == sample["qualifier"]
        if match and "evidence" in sample:
            assert sample["text"][match["start"]:match["end"]] == sample["evidence"]
        suggested = location_suggestion(sample["text"])
        if suggested and suggested["point"]:
            assert match["entry"]["source"] and match["entry"]["precision"] in ("point", "junction")


def check_ticket_flow(client):
    def session(desk, text, **fields):
        response = client.post("/api/v1/cases", json={"desk": desk, "text": text, **fields})
        assert response.status_code == 200, response.text
        data = response.json()
        return "/api/v1/cases/" + data["case_id"], {"Authorization": "Bearer " + data["caller_token"]}

    path, caller = session("islamabad", "PIMS ke paas accident hua", witness_pin=[73.065, 33.695])
    report = client.get(path, headers=caller).json()
    assert report["spoken_scene"] == "PIMS Hospital"
    assert report["location_suggestion"]["precision"] == "area"
    assert report["pin"] is None and report["witness_pin"] == [73.065, 33.695]

    path, caller = session("rawalpindi", "Banni Chowk par crash hua", request_call=True)
    report = client.get(path, headers=caller).json()
    assert report["spoken_scene"] == "Banni Chowk" and report["call_waiting"] is True
    assert report["pin"] and report["pin_confirmed"] is False
    login = client.post("/api/v1/session", json={"role": "dispatcher", "id": "rawalpindi", "passcode": "imdad"})
    staff = {"Authorization": "Bearer " + login.json()["token"]}
    confirmed = client.post(path + "/actions", headers=staff, json={"action": "confirm_pin", "action_id": uuid4().hex})
    assert confirmed.status_code == 200, confirmed.text
    changed = client.post(path + "/actions", headers=caller,
                          json={"action": "caller_followup", "action_id": uuid4().hex, "text": "Committee Chowk near the crossing"})
    assert changed.status_code == 200, changed.text
    assert changed.json()["pin"] == report["pin"] and changed.json()["pin_confirmed"] is True


if __name__ == "__main__":
    check_matcher()
    with tempfile.TemporaryDirectory() as temp:
        with patch.dict(os.environ, {"IMDAD_DB_PATH": str(Path(temp) / "imdad.db"), "IMDAD_PASSCODE": "imdad",
                                     "IMDAD_LLM_PROVIDER": "stub", "IMDAD_OSRM_BASE": "offline"}):
            for live in (False, True):
                with TestClient(create_app(live)) as client:
                    check_ticket_flow(client)
    print("100 places, matched evidence, scope and confirmed pins passed in fixture and live APIs.")

"""Characterization and behavioral tests for the offline Python facts bridge."""

from __future__ import annotations

import json
import socket
import sys
from pathlib import Path
from unittest.mock import patch

import pytest

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.assess import _extract_deterministic, _validate_and_map
from semester.bridge import produce


def test_characterize_legacy_validate_and_map_urdu_positive_control():
    turns = [{"seq": 1, "role": "caller", "text": "مری روڈ پر گاڑی ٹکرائی ہے، ایک شخص زخمی ہے۔"}]
    det = _extract_deterministic(turns)
    mapped = _validate_and_map(det, turns, 1)

    assert list(mapped.keys()) == [
        "revision", "through_seq", "tags", "place_text", "affected",
        "hazards", "action", "urgency", "resources", "rules", "evidence",
    ]
    assert mapped["tags"] == ["crash"]
    assert mapped["hazards"] == {"injury": "reported", "fire": "unknown", "trapped": "unknown"}
    assert mapped["affected"] == 1
    assert mapped["place_text"] == "مری روڈ"
    assert mapped["action"] == "suggest_dispatch"
    assert mapped["resources"] == ["ambulance"]
    assert mapped["rules"] == ["crash_with_injury"]


def test_bridge_enforces_strict_turn_validation_and_fire_suppression():
    # Raw fixture with evidenced fire tag + denied fire must preserve fire_tag_suppressed
    turns = [{"seq": 1, "role": "caller", "text": "گاڑی میں آگ نہیں لگی، بس دھواں ہے۔"}]
    raw = {
        "tags": ["fire"],
        "hazards": {"injury": "unknown", "fire": "denied", "trapped": "unknown"},
        "place_text": None,
        "affected": None,
        "explicit_referral": False,
        "explicit_non_emergency": False,
        "evidence": [
            {"seq": 1, "field": "tags.fire", "quote": "آگ"},
            {"seq": 1, "field": "hazards.fire", "quote": "آگ نہیں لگی"},
        ],
    }
    facts, diags = produce.normalize_bridge_facts(raw, turns)
    assert "fire" not in facts["tags"]
    assert facts["hazards"]["fire"] == "denied"
    assert "fire_tag_suppressed" in facts["flags"]
    assert "tags.fire" in facts["evidenceFields"]
    assert diags == []

    # Both explicit flags set emits diagnostic and keeps both flags
    turns2 = [{"seq": 1, "role": "caller", "text": "دفتر کے اوقات اور بجلی بند ہے۔"}]
    raw_conflict = {
        "tags": [],
        "hazards": {"injury": "unknown", "fire": "unknown", "trapped": "unknown"},
        "place_text": "X" * 300,
        "affected": True,
        "explicit_referral": True,
        "explicit_non_emergency": True,
        "evidence": [
            {"seq": 1, "field": "action", "quote": "دفتر کے اوقات"},
            {"seq": 1, "field": "place_text", "quote": "X"},
            {"seq": 1, "field": "affected", "quote": "بجلی"},
        ],
    }
    facts2, diags2 = produce.normalize_bridge_facts(raw_conflict, turns2)
    assert facts2["affected"] is None  # boolean excluded
    assert facts2["placeText"] is None  # > 256 chars excluded
    assert set(facts2["flags"]) == {"explicit_referral", "explicit_non_emergency"}
    assert any("CONFLICT" in d for d in diags2)


def test_bridge_builds_urdu_and_failover_scenarios_and_rejects_bad_turns(tmp_path):
    urdu_events = produce.build_scenario_events("urdu", run_id="demo1")
    assert len(urdu_events) == 1
    ev = urdu_events[0]
    assert ev["type"] == "facts"
    assert ev["data"]["tags"] == ["crash"]
    assert ev["data"]["hazards"]["injury"] == "reported"
    assert ev["data"]["affected"] == 1
    assert ev["data"]["placeText"] == "مری روڈ"

    failover_events = produce.build_scenario_events("failover", run_id="demo1")
    assert [e["type"] for e in failover_events] == ["facts", "pin", "availability", "availability", "close"]

    # Reject nonfinal and duplicate seq turns
    bad_nonfinal = tmp_path / "nonfinal.jsonl"
    bad_nonfinal.write_text('{"kind":"turn","caseId":"C1","seq":1,"role":"caller","final":false,"text":"hi"}\n', encoding="utf-8")
    with pytest.raises(ValueError):
        produce.build_scenario_events("custom", input_path=str(bad_nonfinal))

    bad_dup = tmp_path / "dup.jsonl"
    bad_dup.write_text(
        '{"kind":"turn","caseId":"C1","seq":1,"role":"caller","final":true,"text":"hello"}\n'
        '{"kind":"turn","caseId":"C1","seq":1,"role":"caller","final":true,"text":"again"}\n',
        encoding="utf-8",
    )
    with pytest.raises(ValueError):
        produce.build_scenario_events("custom", input_path=str(bad_dup))


def test_bridge_offline_blocks_non_loopback_and_retries_only_5xx(capsys):
    # Reject non-loopback target URL immediately
    with pytest.raises(ValueError):
        produce.main(["--scenario", "urdu", "--base", "http://example.com:8314"])

    # Dry-run succeeds offline with zero outbound sockets
    real_create_connection = socket.create_connection

    def guarded_connect(address, *args, **kwargs):
        host = address[0]
        if host not in ("127.0.0.1", "localhost", "::1"):
            raise AssertionError(f"Forbidden outbound network connection to {host}")
        return real_create_connection(address, *args, **kwargs)

    with patch.object(socket, "create_connection", side_effect=guarded_connect):
        rc = produce.main(["--scenario", "urdu", "--dry-run"])
    assert rc == 0
    out = capsys.readouterr().out.strip().splitlines()
    assert len(out) == 1
    parsed = json.loads(out[0])
    assert parsed["type"] == "facts"


def test_bridge_urdu_negation_fire_suppression_and_http_retry_bounds(tmp_path):
    # Multi-turn Urdu fire -> explicit Urdu negation yields fire_tag_suppressed
    neg_jsonl = tmp_path / "neg.jsonl"
    neg_jsonl.write_text(
        '{"kind":"turn","caseId":"C9","seq":1,"role":"caller","final":true,"text":"گاڑی میں آگ لگ گئی ہے۔"}\n'
        '{"kind":"turn","caseId":"C9","seq":2,"role":"caller","final":true,"text":"آگ نہیں لگی، بس دھواں ہے۔"}\n',
        encoding="utf-8",
    )
    evs = produce.build_scenario_events("custom", run_id="demo1", input_path=str(neg_jsonl))
    rev2 = evs[1]["data"]
    assert "fire" not in rev2["tags"]
    assert rev2["hazards"]["fire"] == "denied"
    assert "fire_tag_suppressed" in rev2["flags"]

    # Mock HTTP 503 retries up to 3 times with identical eventId, then succeeds on 4th attempt
    from io import BytesIO
    from urllib.error import HTTPError

    attempts = []

    class FakeResp:
        def __init__(self, body: bytes):
            self._body = body

        def read(self):
            return self._body

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

    def fake_urlopen(req, timeout=3.0):
        attempts.append(json.loads(req.data.decode("utf-8"))["eventId"])
        if len(attempts) <= 3:
            raise HTTPError(req.full_url, 503, "Busy", {}, BytesIO(b'{"code":"CAPACITY_EXCEEDED"}'))
        return FakeResp(b'{"runId":"demo1","eventId":"e1","seq":1}')

    with patch.object(produce, "urlopen", side_effect=fake_urlopen):
        receipt = produce.post_event_with_retries("http://127.0.0.1:8314", evs[0])
    assert receipt["seq"] == 1
    assert len(attempts) == 4
    assert len(set(attempts)) == 1  # identical eventId across retries

    # 4xx aborts immediately with zero retries
    attempts_4xx = []

    def fake_409(req, timeout=3.0):
        attempts_4xx.append(1)
        raise HTTPError(req.full_url, 409, "Conflict", {}, BytesIO(b'{"code":"STALE_REVISION"}'))

    with patch.object(produce, "urlopen", side_effect=fake_409):
        with pytest.raises(RuntimeError, match="Client error 409"):
            produce.post_event_with_retries("http://127.0.0.1:8314", evs[0])
    assert len(attempts_4xx) == 1

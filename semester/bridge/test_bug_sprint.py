"""Bug sprint regression tests reproducing real baseline defects (Part 5.3)."""

from __future__ import annotations

import sys
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.assess import _validate_and_map


def test_b01_boolean_affected_rejected():
    turns = [{"seq": 1, "role": "caller", "text": "مری روڈ پر گاڑی ٹکرائی ہے، ایک شخص زخمی ہے۔"}]

    # Boolean True/False must never pass integer validation for affected
    bad_true = {"affected": True, "evidence": [{"seq": 1, "field": "affected", "quote": "ایک"}]}
    bad_false = {"affected": False, "evidence": [{"seq": 1, "field": "affected", "quote": "ایک"}]}
    res_true = _validate_and_map(bad_true, turns, 1)
    res_false = _validate_and_map(bad_false, turns, 1)
    assert res_true["affected"] is None, f"Expected None for boolean affected=True, got {res_true['affected']!r}"
    assert res_false["affected"] is None, f"Expected None for boolean affected=False, got {res_false['affected']!r}"

    # Legitimate 0 and 1 integers still accepted
    ok_zero = {"affected": 0, "evidence": [{"seq": 1, "field": "affected", "quote": "ایک"}]}
    ok_one = {"affected": 1, "evidence": [{"seq": 1, "field": "affected", "quote": "ایک"}]}
    assert _validate_and_map(ok_zero, turns, 1)["affected"] == 0
    assert _validate_and_map(ok_one, turns, 1)["affected"] == 1


def test_b02_boolean_evidence_seq_rejected():
    turns = [{"seq": 1, "role": "caller", "text": "مری روڈ پر گاڑی ٹکرائی ہے، ایک شخص زخمی ہے۔"}]

    # Boolean seq=True must NOT match turn seq=1 or validate tags.crash evidence
    bad_seq = {"tags": ["crash"], "evidence": [{"seq": True, "field": "tags.crash", "quote": "ٹکرائی"}]}
    res = _validate_and_map(bad_seq, turns, 1)
    assert "reported_collision" not in res["rules"], (
        f"Boolean evidence seq=True should be rejected, got rules={res['rules']!r}"
    )
    assert res["evidence"] == []

    # Legitimate integer seq=1 continues to work
    ok_seq = {"tags": ["crash"], "evidence": [{"seq": 1, "field": "tags.crash", "quote": "ٹکرائی"}]}
    ok_res = _validate_and_map(ok_seq, turns, 1)
    assert "reported_collision" in ok_res["rules"]
    assert len(ok_res["evidence"]) == 1

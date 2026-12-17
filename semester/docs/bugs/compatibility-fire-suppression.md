# Compatibility Finding — IDRL 1.0 Fire-Tag Suppression vs. IDRL 1.1 Fix

- **Category:** Language / policy compatibility finding (counted separately from runtime defects B01 & B02 per handoff Part 5.3)
- **Affected Files:** `semester/src/test/resources/assignment2.idrl` (IDRL 1.0), `semester/src/main/resources/policies/default.idrl` (IDRL 1.1), `backend/assess.py`

## Finding
In the inherited mapper (`backend/assess.py`) and Assignment 2 policy (`assignment2.idrl`), when a caller mentions fire (`tags.fire`) and subsequently denies fire (`hazards.fire == "denied"`):
1. Fact normalization deletes `"fire"` from `tags` before rule evaluation.
2. IDRL 1.0 Rule 65 (`fire_denied_safety_guard`) checks `WHEN TAG "fire" AND HAZARD fire IS "denied"`.
3. Because `"fire"` was already removed from `tags`, IDRL 1.0 Rule 65 never matches, leaving no audit note of the suppressed fire tag.

## Resolution in IDRL 1.1 & Bridge
1. `backend/assess.py:_normalize_facts` captures `fire_tag_had_evidence = "fire" in tags` before removing `"fire"`, exposing `fire_tag_suppressed` cleanly to `semester/bridge/produce.py`.
2. `default.idrl` (IDRL 1.1) Rule 65 checks `WHEN FLAG "fire_tag_suppressed" AND HAZARD fire IS "denied"`, preserving an auditable `NOTE` while `ExecutionGate` independently forbids any `fire` unit request unless `hazards.fire == "reported"` with `hazards.fire` evidence.
3. Verified in `IdrlGoldenTracesTest.goldenCases7Through10()` and `test_produce.py::test_bridge_urdu_negation_fire_suppression_and_http_retry_bounds`.

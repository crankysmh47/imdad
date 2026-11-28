"""Live backend verification suite: shared smoke check + concurrency, SRS rules, OSRM cache, and restart persistence."""

from __future__ import annotations

import os
import sys
import tempfile
import threading
import time
from concurrent.futures import ThreadPoolExecutor
from pathlib import Path
from uuid import uuid4

import uvicorn

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from checks.smoke import free_port, http_json, run_smoke
from run import create_app


def _start_live_server(db_path: Path):
    os.environ["IMDAD_DB_PATH"] = str(db_path)
    os.environ["IMDAD_PASSCODE"] = "live-test-pass"
    port = free_port()
    server = uvicorn.Server(uvicorn.Config(create_app(live=True), host="127.0.0.1", port=port, log_level="error"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    base = f"http://127.0.0.1:{port}"
    deadline = time.monotonic() + 10.0
    while time.monotonic() < deadline:
        try:
            if http_json(base, "/api/v1/health").get("ready"):
                return base, server, thread
        except Exception:
            time.sleep(0.1)
    raise RuntimeError("Live server failed to become ready")


def _stop_live_server(server, thread) -> None:
    server.should_exit = True
    thread.join(timeout=5)


def main() -> None:
    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "nida_verify.sqlite3"
        os.environ["IMDAD_OSRM_BASE"] = "offline"
        os.environ["IMDAD_LLM_PROVIDER"] = "stub"
        os.environ["IMDAD_ASR_PROVIDER"] = "stub"
        os.environ["IMDAD_ASR_STUB_SCRIPTED"] = "0"
        os.environ["IMDAD_ANALYSIS_DISABLED"] = "0"
        os.environ["IMDAD_SESSION_TTL_SECONDS"] = "7200"

        base, server, thread = _start_live_server(db_path)
        try:
            # 1. Shared contract smoke suite against live backend
            run_smoke(base, passcode="live-test-pass", rwp_dispatcher="rawalpindi", isb_dispatcher="islamabad")
            print("OK [1/7] Shared smoke suite passed on live backend")

            # Sign in Rawalpindi operator for deeper SRS checks
            desk = http_json(base, "/api/v1/session", "POST", body={"role": "dispatcher", "id": "rawalpindi", "passcode": "live-test-pass"})
            desk_token = desk["token"]

            # 2. Concurrent SQLite unit reservation race (6 threads, 1 available unit)
            c_a = http_json(base, "/api/v1/cases", "POST", body={"desk": "rawalpindi", "pin": [73.08694, 33.66444], "witness_pin": None, "text": None})
            c_b = http_json(base, "/api/v1/cases", "POST", body={"desk": "rawalpindi", "pin": [73.08700, 33.66450], "witness_pin": None, "text": None})
            v_a = http_json(base, f"/api/v1/cases/{c_a['case_id']}/actions", "POST", token=desk_token, body={"action": "confirm_pin", "action_id": str(uuid4())})
            http_json(base, f"/api/v1/cases/{c_b['case_id']}/actions", "POST", token=desk_token, body={"action": "confirm_pin", "action_id": str(uuid4())})
            target_unit = next(c for c in v_a["candidates"] if c["capability"] == "ambulance")

            def try_reserve(idx: int) -> int:
                cid = c_a["case_id"] if idx % 2 == 0 else c_b["case_id"]
                import json
                from urllib.error import HTTPError
                from urllib.request import Request, urlopen
                req = Request(
                    f"{base}/api/v1/cases/{cid}/actions",
                    data=json.dumps({
                        "action": "approve",
                        "action_id": str(uuid4()),
                        "unit_id": target_unit["unit_id"],
                        "capability": target_unit["capability"],
                        "revision": None,
                        "reason": f"Race attempt {idx}",
                    }).encode("utf-8"),
                    headers={"Authorization": f"Bearer {desk_token}", "Content-Type": "application/json"},
                    method="POST",
                )
                try:
                    with urlopen(req, timeout=5) as resp:
                        return resp.status
                except HTTPError as err:
                    return err.code

            with ThreadPoolExecutor(max_workers=6) as pool:
                statuses = list(pool.map(try_reserve, range(6)))
            assert statuses.count(200) == 1 and statuses.count(409) == 5, f"Unexpected race statuses: {statuses}"

            # Clear the winning race assignment so target_unit returns to available
            winning_case_id = next(
                cid for cid in (c_a["case_id"], c_b["case_id"])
                if http_json(base, f"/api/v1/cases/{cid}", token=desk_token)["assignments"]
            )
            win_assign_id = http_json(base, f"/api/v1/cases/{winning_case_id}", token=desk_token)["assignments"][0]["assignment_id"]
            win_crew_tok = http_json(base, "/api/v1/session", "POST", body={"role": "crew", "id": target_unit["unit_id"], "passcode": "live-test-pass"})["token"]
            for act in ("acknowledge", "depart", "arrive", "clear"):
                http_json(base, f"/api/v1/crew/assignments/{win_assign_id}/actions", "POST", token=win_crew_tok, body={"action": act, "action_id": str(uuid4())})
            print("OK [2/7] Concurrent SQLite reservation race (1x200, 5x409)")

            # 3. Urdu negation & non-emergency rules (T02) + stale proposal guard (R06/R10)
            neg_case = http_json(base, "/api/v1/cases", "POST", body={
                "desk": "rawalpindi",
                "pin": [73.08694, 33.66444],
                "witness_pin": None,
                "text": "گاڑی ٹکرائی ہے مگر آگ نہیں لگی",
            })
            neg_view = http_json(base, f"/api/v1/cases/{neg_case['case_id']}/actions", "POST", token=desk_token, body={"action": "confirm_pin", "action_id": str(uuid4())})
            assess1 = neg_view["assessment"]
            assert assess1["tags"] == ["crash"] and assess1["hazards"]["fire"] == "denied", assess1
            assert "fire" not in assess1["resources"], assess1
            assert all(e["quote"] in "گاڑی ٹکرائی ہے مگر آگ نہیں لگی" for e in assess1["evidence"]), assess1

            # Trigger revision 2 and confirm stale revision 1 fails with 409
            reassessed = http_json(base, f"/api/v1/cases/{neg_case['case_id']}/actions", "POST", token=desk_token, body={"action": "review_new_info", "action_id": str(uuid4())})
            assert reassessed["assessment"]["revision"] == 2
            http_json(base, f"/api/v1/cases/{neg_case['case_id']}/actions", "POST", token=desk_token, body={
                "action": "approve",
                "action_id": str(uuid4()),
                "unit_id": "RWP-F1",
                "capability": "fire",
                "revision": 1,
                "reason": "Stale revision",
            }, expected=409)

            non_em = http_json(base, "/api/v1/cases", "POST", body={
                "desk": "rawalpindi",
                "pin": None,
                "witness_pin": None,
                "text": "دفتر کے اوقات کیا ہیں؟",
            })
            non_em_view = http_json(base, f"/api/v1/cases/{non_em['case_id']}", token=desk_token)
            assert non_em_view["status"] == "received" and non_em_view["assessment"]["action"] == "review_non_emergency", non_em_view
            print("OK [3/7] Urdu negation, non-emergency review, and stale proposal 409")

            # 4. OSRM offline dated cache vs uncached unavailable (R09)
            cached_case = http_json(base, "/api/v1/cases", "POST", body={"desk": "rawalpindi", "pin": [73.08694, 33.66444], "witness_pin": None, "text": None})
            cached_view = http_json(base, f"/api/v1/cases/{cached_case['case_id']}/actions", "POST", token=desk_token, body={"action": "confirm_pin", "action_id": str(uuid4())})
            rwp_a1 = next(c for c in cached_view["candidates"] if c["unit_id"] == "RWP-A1")
            assert rwp_a1["source"] == "cached" and rwp_a1["eta_seconds"] == 416, rwp_a1

            uncached_case = http_json(base, "/api/v1/cases", "POST", body={"desk": "rawalpindi", "pin": [73.05000, 33.61000], "witness_pin": None, "text": None})
            uncached_view = http_json(base, f"/api/v1/cases/{uncached_case['case_id']}/actions", "POST", token=desk_token, body={"action": "confirm_pin", "action_id": str(uuid4())})
            rwp_a1_un = next(c for c in uncached_view["candidates"] if c["unit_id"] == "RWP-A1")
            assert rwp_a1_un["source"] == "unavailable" and rwp_a1_un["eta_seconds"] is None, rwp_a1_un
            print("OK [4/7] OSRM dated cache hit and unavailable fallback (no straight-line ETA)")

            # 5. Analysis unavailable fallback + close/reopen episode isolation (T08)
            os.environ["IMDAD_ANALYSIS_DISABLED"] = "1"
            t8_case = http_json(base, "/api/v1/cases", "POST", body={"desk": "rawalpindi", "pin": [73.08694, 33.66444], "witness_pin": None, "text": "گاڑی ٹکرائی ہے"})
            t8_id = t8_case["case_id"]
            t8_view = http_json(base, f"/api/v1/cases/{t8_id}/actions", "POST", token=desk_token, body={"action": "confirm_pin", "action_id": str(uuid4())})
            assert t8_view["assessment"] is None
            t8_fire = next(c for c in t8_view["candidates"] if c["capability"] == "fire")
            t8_app = http_json(base, f"/api/v1/cases/{t8_id}/actions", "POST", token=desk_token, body={
                "action": "approve",
                "action_id": str(uuid4()),
                "unit_id": t8_fire["unit_id"],
                "capability": "fire",
                "revision": None,
                "reason": "Manual dispatch when analysis unavailable",
            })
            f1_tok = http_json(base, "/api/v1/session", "POST", body={"role": "crew", "id": t8_fire["unit_id"], "passcode": "live-test-pass"})["token"]
            a_id = t8_app["assignments"][0]["assignment_id"]
            for act in ("acknowledge", "depart", "arrive", "clear"):
                http_json(base, f"/api/v1/crew/assignments/{a_id}/actions", "POST", token=f1_tok, body={"action": act, "action_id": str(uuid4())})
            http_json(base, f"/api/v1/cases/{t8_id}/actions", "POST", token=desk_token, body={"action": "close", "action_id": str(uuid4()), "reason": "Done"})
            reopened = http_json(base, f"/api/v1/cases/{t8_id}/actions", "POST", token=desk_token, body={"action": "reopen", "action_id": str(uuid4()), "reason": "Caller called back"})
            assert reopened["status"] == "under_review" and len(reopened["assignments"]) == 1
            os.environ["IMDAD_ANALYSIS_DISABLED"] = "0"
            print("OK [5/7] Analysis-disabled manual dispatch and episode-isolated close/reopen")

            # 6. Token expiry returns 401 (T07 / R16)
            os.environ["IMDAD_SESSION_TTL_SECONDS"] = "-1"
            expired_sess = http_json(base, "/api/v1/session", "POST", body={"role": "dispatcher", "id": "rawalpindi", "passcode": "live-test-pass"})
            os.environ["IMDAD_SESSION_TTL_SECONDS"] = "7200"
            http_json(base, "/api/v1/cases", token=expired_sess["token"], expected=401)
            print("OK [6/7] Expired session token rejected with 401")

            # 7. Simulations endpoint + persistence across server restart
            sims = http_json(base, "/api/v1/simulations")
            assert set(sims.keys()) == {"F59", "F60", "F61", "F62", "F63", "F64", "F65", "F66"}
        finally:
            _stop_live_server(server, thread)

        base2, server2, thread2 = _start_live_server(db_path)
        try:
            persisted = http_json(base2, f"/api/v1/cases/{t8_id}", token=desk_token)
            assert persisted["status"] == "under_review" and len(persisted["events"]) >= 5
            print("OK [7/8] Restart persistence and F59-F66 simulation catalog verified")

            # 8. T10 follow-ons: R17 duplicate-call linking & R18 shift handover
            w1 = http_json(base2, "/api/v1/cases", "POST", body={
                "desk": "rawalpindi",
                "pin": [73.08694, 33.66444],
                "witness_pin": [73.08500, 33.66350],
                "text": "فیض آباد پل کے قریب گاڑی ٹکرائی ہے۔",
            })
            w2 = http_json(base2, "/api/v1/cases", "POST", body={
                "desk": "rawalpindi",
                "pin": [73.08720, 33.66460],
                "witness_pin": [73.08900, 33.66600],
                "text": "جی ہاں ایک شخص زخمی بھی ہے۔",
            })
            op1_tok = http_json(base2, "/api/v1/session", "POST", body={"role": "dispatcher", "id": "rwp-op1", "passcode": "live-test-pass"})["token"]
            w1_view = http_json(base2, f"/api/v1/cases/{w1['case_id']}", token=op1_tok)
            assert any(d["case_id"] == w2["case_id"] for d in w1_view["possible_duplicates"]), w1_view

            http_json(base2, f"/api/v1/cases/{w1['case_id']}/actions", "POST", token=op1_tok, body={
                "action": "confirm_pin", "action_id": str(uuid4()),
            })
            linked_view = http_json(base2, f"/api/v1/cases/{w1['case_id']}/actions", "POST", token=op1_tok, body={
                "action": "link_case", "action_id": str(uuid4()), "witness_case_id": w2["case_id"],
            })
            assert w2["case_id"] in linked_view["linked_cases"] and len(linked_view["turns"]) == 2
            w2_caller_view = http_json(base2, f"/api/v1/cases/{w2['case_id']}", token=w2["caller_token"])
            assert w2_caller_view["case_id"] == w2["case_id"]
            assert w2_caller_view["witness_pin"] == [73.08900, 33.66600]
            assert w2_caller_view["pin_confirmed"] is True

            # R18 shift handover from rwp-op1 to rwp-op2
            op2_tok = http_json(base2, "/api/v1/session", "POST", body={"role": "dispatcher", "id": "rwp-op2", "passcode": "live-test-pass"})["token"]
            handover = http_json(base2, "/api/v1/handover", token=op2_tok)
            assert handover["desk"] == "rawalpindi"
            assert any(item["case_id"] == w1["case_id"] for item in handover["open_cases"])
            assert all(item["case_id"] != w2["case_id"] for item in handover["open_cases"])
            print("OK [8/8] R17 duplicate-call linking and R18 shift handover verified")
        finally:
            _stop_live_server(server2, thread2)

    print("LIVE BACKEND VERIFICATION PASSED")


if __name__ == "__main__":
    main()

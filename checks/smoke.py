"""Shared HTTP and WebSocket contract smoke check for Nida-Grid."""

import argparse
import json
import socket
import sys
import threading
import time
from pathlib import Path
from urllib.error import HTTPError
from urllib.parse import parse_qs, urlparse
from urllib.request import Request, urlopen
from uuid import uuid4

import uvicorn
from websockets.sync.client import connect

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from run import create_app


def free_port() -> int:
    with socket.socket(socket.AF_INET, socket.SOCK_STREAM) as sock:
        sock.bind(("127.0.0.1", 0))
        return sock.getsockname()[1]


def http_json(base: str, path: str, method: str = "GET", token: str | None = None, body=None, expected: int = 200):
    headers = {}
    if token:
        headers["Authorization"] = f"Bearer {token}"
    data = None
    if body is not None:
        headers["Content-Type"] = "application/json"
        data = json.dumps(body).encode("utf-8")
    req = Request(f"{base}{path}", data=data, headers=headers, method=method)
    try:
        with urlopen(req, timeout=5) as resp:
            status = resp.status
            raw = resp.read().decode("utf-8")
    except HTTPError as err:
        status = err.code
        raw = err.read().decode("utf-8")
    assert status == expected, f"{method} {path} expected {expected}, got {status}: {raw}"
    return json.loads(raw)


def http_text(base: str, path: str, expected: int = 200) -> str:
    req = Request(f"{base}{path}", method="GET")
    with urlopen(req, timeout=5) as resp:
        assert resp.status == expected, f"GET {path} expected {expected}, got {resp.status}"
        return resp.read().decode("utf-8")


def wait_ready(base: str) -> dict:
    deadline = time.monotonic() + 10.0
    last_err = None
    while time.monotonic() < deadline:
        try:
            health = http_json(base, "/api/v1/health")
            if health.get("ready"):
                return health
        except Exception as exc:  # noqa: BLE001 - polling startup
            last_err = exc
        time.sleep(0.1)
    raise RuntimeError(f"Server did not become ready at {base}: {last_err}")


def run_smoke(base: str, passcode: str, rwp_dispatcher: str, isb_dispatcher: str) -> None:
    health = wait_ready(base)
    mode = health["mode"]
    html = http_text(base, "/")
    assert "Nida-Grid" in html, "Root static mount did not serve starter UI"
    print(f"OK health ({mode}) and static root")

    http_json(base, "/api/v1/session", "POST", body={"role": "dispatcher", "id": rwp_dispatcher, "passcode": "wrong"}, expected=401)
    rwp_desk = http_json(base, "/api/v1/session", "POST", body={"role": "dispatcher", "id": rwp_dispatcher, "passcode": passcode})
    isb_desk = http_json(base, "/api/v1/session", "POST", body={"role": "dispatcher", "id": isb_dispatcher, "passcode": passcode})
    rwp_token, isb_token = rwp_desk["token"], isb_desk["token"]
    assert rwp_desk["unit_id"] is None and isb_desk["unit_id"] is None

    crash_text = "فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔"
    case1 = http_json(base, "/api/v1/cases", "POST", body={
        "desk": "rawalpindi",
        "pin": [73.08600, 33.66400],
        "witness_pin": [73.08500, 33.66350],
        "text": crash_text,
    })
    case2 = http_json(base, "/api/v1/cases", "POST", body={
        "desk": "rawalpindi",
        "pin": [73.08710, 33.66480],
        "witness_pin": None,
        "text": crash_text,
    })
    isb_case = http_json(base, "/api/v1/cases", "POST", body={
        "desk": "islamabad",
        "pin": [73.06990, 33.69950],
        "witness_pin": None,
        "text": None,
    })
    c1_id, c1_token = case1["case_id"], case1["caller_token"]
    c2_id, c2_token = case2["case_id"], case2["caller_token"]
    isb_id = isb_case["case_id"]

    # Cross-desk and cross-caller isolation
    http_json(base, f"/api/v1/cases/{c1_id}", token=isb_token, expected=403)
    http_json(base, f"/api/v1/cases/{c1_id}", token=c2_token, expected=403)
    print("OK session auth, case creation, and isolation")

    # Caller updates pin, dispatcher confirms pin
    http_json(base, f"/api/v1/cases/{c1_id}/actions", "POST", token=c1_token, body={
        "action": "set_pin", "action_id": str(uuid4()), "pin": [73.08694, 33.66444],
    })
    desk_view = http_json(base, f"/api/v1/cases/{c1_id}/actions", "POST", token=rwp_token, body={
        "action": "confirm_pin", "action_id": str(uuid4()),
    })
    assert desk_view["pin_confirmed"] is True and desk_view["status"] == "under_review"
    candidates = desk_view["candidates"]
    assert candidates, "Expected eligible Rawalpindi candidates after confirm_pin"
    assert all(c["unit_id"].startswith("RWP-") and c["unit_id"] != "RWP-A3" for c in candidates)

    amb = next(c for c in candidates if c["capability"] == "ambulance")
    rev = desk_view["assessment"]["revision"]
    approve_id = str(uuid4())
    approve_body = {
        "action": "approve",
        "action_id": approve_id,
        "unit_id": amb["unit_id"],
        "capability": amb["capability"],
        "revision": rev,
        "reason": None,
    }
    approved = http_json(base, f"/api/v1/cases/{c1_id}/actions", "POST", token=rwp_token, body=approve_body)
    # Replay same action_id + payload -> same single assignment, same single receipt
    replayed = http_json(base, f"/api/v1/cases/{c1_id}/actions", "POST", token=rwp_token, body=approve_body)
    assert len(approved["assignments"]) == 1 and len(replayed["assignments"]) == 1
    assert approved["assignments"][0]["assignment_id"] == replayed["assignments"][0]["assignment_id"]
    # Reuse action_id with modified payload -> 409
    http_json(base, f"/api/v1/cases/{c1_id}/actions", "POST", token=rwp_token, body={**approve_body, "reason": "mutated"}, expected=409)

    # Second Rawalpindi case cannot reserve the already-assigned unit
    http_json(base, f"/api/v1/cases/{c2_id}/actions", "POST", token=rwp_token, body={
        "action": "confirm_pin", "action_id": str(uuid4()),
    })
    http_json(base, f"/api/v1/cases/{c2_id}/actions", "POST", token=rwp_token, body={
        "action": "approve", "action_id": str(uuid4()),
        "unit_id": amb["unit_id"], "capability": amb["capability"],
        "revision": None, "reason": "Competing reservation",
    }, expected=409)
    print("OK pin confirmation, idempotent approval, and conflict guard")

    # Caller WhatsApp preview + scoped tracking link isolation
    caller_view = http_json(base, f"/api/v1/cases/{c1_id}", token=c1_token)
    wa = caller_view["whatsapp_preview"]
    assert wa and wa["simulated"] is True and wa["case_id"] == c1_id
    for private_key in ("turns", "assessment", "candidates", "events"):
        assert private_key not in caller_view

    track_token = parse_qs(urlparse(wa["tracking_path"]).query)["track"][0]
    track_view = http_json(base, f"/api/v1/cases/{c1_id}", token=track_token)
    for hidden_key in ("witness_pin", "reconnect_requested", "whatsapp_preview", "turns", "assessment", "candidates", "events"):
        assert hidden_key not in track_view
    for a in track_view["assignments"]:
        assert "hazards" not in a and "dispatch_receipt_id" not in a
    print("OK caller and scoped tracking link views")

    # Crew lifecycle: acknowledge -> depart -> arrive -> clear -> close -> reopen
    crew_sess = http_json(base, "/api/v1/session", "POST", body={"role": "crew", "id": amb["unit_id"], "passcode": passcode})
    crew_token = crew_sess["token"]
    inbox = http_json(base, "/api/v1/crew/assignments", token=crew_token)
    assignment_id = approved["assignments"][0]["assignment_id"]
    assert any(a["assignment_id"] == assignment_id for a in inbox["assignments"])

    http_json(base, f"/api/v1/crew/assignments/{assignment_id}/actions", "POST", token=crew_token, body={"action": "acknowledge", "action_id": str(uuid4())})
    assert http_json(base, f"/api/v1/cases/{c1_id}", token=track_token)["status"] == "assigned"

    http_json(base, f"/api/v1/crew/assignments/{assignment_id}/actions", "POST", token=crew_token, body={"action": "depart", "action_id": str(uuid4())})
    assert http_json(base, f"/api/v1/cases/{c1_id}", token=track_token)["status"] == "en_route"

    http_json(base, f"/api/v1/cases/{c1_id}/actions", "POST", token=rwp_token, body={"action": "close", "action_id": str(uuid4()), "reason": "premature"}, expected=409)

    http_json(base, f"/api/v1/crew/assignments/{assignment_id}/actions", "POST", token=crew_token, body={"action": "arrive", "action_id": str(uuid4())})
    assert http_json(base, f"/api/v1/cases/{c1_id}", token=track_token)["status"] == "arrived"

    http_json(base, f"/api/v1/crew/assignments/{assignment_id}/actions", "POST", token=crew_token, body={"action": "clear", "action_id": str(uuid4())})
    closed = http_json(base, f"/api/v1/cases/{c1_id}/actions", "POST", token=rwp_token, body={"action": "close", "action_id": str(uuid4()), "reason": "Resolved"})
    assert closed["status"] == "closed"
    reopened = http_json(base, f"/api/v1/cases/{c1_id}/actions", "POST", token=rwp_token, body={"action": "reopen", "action_id": str(uuid4()), "reason": "Follow-up"})
    assert reopened["status"] == "under_review"
    print("OK crew status transitions, close guard, and reopen")

    # Islamabad manual approval + decline flow
    isb_view = http_json(base, f"/api/v1/cases/{isb_id}/actions", "POST", token=isb_token, body={"action": "confirm_pin", "action_id": str(uuid4())})
    isb_unit = isb_view["candidates"][0]
    isb_approved = http_json(base, f"/api/v1/cases/{isb_id}/actions", "POST", token=isb_token, body={
        "action": "approve", "action_id": str(uuid4()),
        "unit_id": isb_unit["unit_id"], "capability": isb_unit["capability"],
        "revision": None, "reason": "Manual Islamabad check",
    })
    isb_assignment_id = isb_approved["assignments"][0]["assignment_id"]
    isb_crew = http_json(base, "/api/v1/session", "POST", body={"role": "crew", "id": isb_unit["unit_id"], "passcode": passcode})
    http_json(base, f"/api/v1/crew/assignments/{isb_assignment_id}/actions", "POST", token=isb_crew["token"], body={"action": "decline", "action_id": str(uuid4())})
    after_decline = http_json(base, f"/api/v1/cases/{isb_id}", token=isb_token)
    assert after_decline["status"] == "under_review"
    assert all(c["unit_id"] != isb_unit["unit_id"] for c in after_decline["candidates"])
    print("OK Islamabad manual approval and crew decline")

    # Voice WebSocket: crew rejection, reconnect flag clear, PCM relay, and fixture FIRE turn
    ws_base = base.replace("http://", "ws://", 1).replace("https://", "wss://", 1) + "/api/v1/voice"
    with connect(ws_base) as crew_ws:
        crew_ws.send(json.dumps({"type": "join", "case_id": c1_id, "token": crew_token}))
        err_msg = json.loads(crew_ws.recv(timeout=3))
        assert err_msg["type"] == "error"

    http_json(base, f"/api/v1/cases/{c1_id}/actions", "POST", token=rwp_token, body={"action": "request_reconnect", "action_id": str(uuid4())})
    assert http_json(base, f"/api/v1/cases/{c1_id}", token=c1_token)["reconnect_requested"] is True

    with connect(ws_base) as caller_ws, connect(ws_base) as desk_ws:
        caller_ws.send(json.dumps({"type": "join", "case_id": c1_id, "token": c1_token}))
        assert json.loads(caller_ws.recv(timeout=3)) == {"type": "ready"}
        assert http_json(base, f"/api/v1/cases/{c1_id}", token=c1_token)["reconnect_requested"] is False

        desk_ws.send(json.dumps({"type": "join", "case_id": c1_id, "token": rwp_token}))
        assert json.loads(desk_ws.recv(timeout=3)) == {"type": "ready"}

        pcm = bytes(range(256)) * 2 + bytes(128)  # 640 bytes, multiple of 2
        caller_ws.send(json.dumps({"type": "turn_start"}))
        caller_ws.send(pcm)
        caller_ws.send(json.dumps({"type": "turn_end"}))

        got_pcm = b""
        got_partial = False
        got_final = None
        deadline = time.monotonic() + 5.0
        while time.monotonic() < deadline:
            msg = desk_ws.recv(timeout=2)
            if isinstance(msg, bytes):
                got_pcm += msg
            else:
                parsed = json.loads(msg)
                if parsed.get("type") == "partial":
                    got_partial = True
                elif parsed.get("type") == "final":
                    got_final = parsed["turn"]
            if got_pcm == pcm and (mode != "fixture" or (got_partial and got_final)):
                break

        assert got_pcm == pcm, f"Expected 640 relayed PCM bytes, got {len(got_pcm)}"
        if mode == "fixture":
            assert got_partial and got_final and "آگ" in got_final["text"]
            reassessed = http_json(base, f"/api/v1/cases/{c1_id}/actions", "POST", token=rwp_token, body={
                "action": "review_new_info", "action_id": str(uuid4()),
            })
            assert reassessed["assessment"]["hazards"]["fire"] == "reported"
            assert "fire" in reassessed["assessment"]["resources"]
    print("OK voice WebSocket auth, reconnect, PCM relay, and reassessment")
    print("SMOKE CHECK PASSED")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--base", help="Base URL of an already running server, e.g. http://127.0.0.1:8001")
    parser.add_argument("--passcode", default="fixture")
    parser.add_argument("--rwp-dispatcher", default="rawalpindi")
    parser.add_argument("--isb-dispatcher", default="islamabad")
    args = parser.parse_args()

    if args.base:
        run_smoke(args.base.rstrip("/"), args.passcode, args.rwp_dispatcher, args.isb_dispatcher)
        return

    port = free_port()
    server = uvicorn.Server(uvicorn.Config(create_app(live=False), host="127.0.0.1", port=port, log_level="error"))
    thread = threading.Thread(target=server.run, daemon=True)
    thread.start()
    try:
        run_smoke(f"http://127.0.0.1:{port}", args.passcode, args.rwp_dispatcher, args.isb_dispatcher)
    finally:
        server.should_exit = True
        thread.join(timeout=5)


if __name__ == "__main__":
    main()

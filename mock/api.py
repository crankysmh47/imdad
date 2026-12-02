"""Local in-memory contract fixture. All decisions and road estimates are scripted."""

from datetime import datetime, timedelta, timezone
from secrets import token_urlsafe
from urllib.parse import urlencode
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, Response, WebSocket, WebSocketDisconnect
from backend.readback import apply_readbacks, make_readback, synthesize
from backend.api import operator_details
from backend.media import MAX_PHOTOS, encode_media, read_voice_note, scene_photo
from backend.voice import TALKING_DISPATCHERS, _pcm16_to_wav_bytes, relay_voice
from location_support import LivePositions, location_suggestion

router = APIRouter(prefix="/api/v1")
positions = LivePositions()
media = {}
cases, tokens, assignments, actions, peers = {}, {}, {}, {}, {}
desks = {"rawalpindi": ("RWP", 73.0670, 33.6247), "islamabad": ("ISB", 73.0695, 33.6991)}
units = {}
for desk, (prefix, lon, lat) in desks.items():
    for i, (suffix, capability, eta) in enumerate([
        ("A1", "ambulance", 360), ("A2", "ambulance", 270), ("A3", "ambulance", 180),
        ("F1", "fire", 420), ("R1", "rescue", 480)
    ]):
        units[f"{prefix}-{suffix}"] = {
            "desk": desk, "capability": capability, "eta_seconds": eta,
            "start": [round(lon + i * 0.001, 6), lat],
            "busy": suffix == "A3", "source": "fixture"
        }


def now():
    return datetime.now(timezone.utc)


def stamp():
    return now().isoformat()


def issue(role, **scope):
    token = token_urlsafe(24)
    tokens[token] = {"role": role, "expires": now() + timedelta(hours=2), **scope}
    return token


def identity(token, *roles):
    actor = tokens.get(token)
    if not actor or actor["expires"] <= now():
        raise HTTPException(401, "Session expired or missing.")
    if actor["role"] not in roles:
        raise HTTPException(403, "This role cannot take that action.")
    return actor


def actor_for(request, *roles):
    bearer = request.headers.get("authorization", "")
    return identity(bearer.removeprefix("Bearer ") if bearer.startswith("Bearer ") else "", *roles)


def pick_case(case_id, actor):
    case = cases.get(case_id)
    if actor["role"] == "dispatcher":
        if case and case["desk"] != actor["desk"]:
            raise HTTPException(403, "Case belongs to another desk.")
    elif actor["case_id"] != case_id:
        raise HTTPException(403, "Link belongs to another case.")
    if not case:
        raise HTTPException(404, "Case unavailable.")
    return case


def point(value):
    if value is None:
        return None
    if not (isinstance(value, list) and len(value) == 2
            and all(type(n) in (int, float) for n in value)
            and -180 <= value[0] <= 180 and -90 <= value[1] <= 90):
        raise HTTPException(422, "Supply [longitude, latitude].")
    return value


def require_text(value):
    if not isinstance(value, str) or not value.strip():
        raise HTTPException(422, "Text is required.")
    return value.strip()


def event(case, kind, role, **detail):
    at = stamp()
    case["updated_at"] = at
    case["events"].append({"type": kind, "at": at, "actor": role, "detail": detail})


def add_turn(case, text, source):
    turn = {"seq": len(case["turns"]) + 1, "role": "caller", "source": source, "text": text,
            "start_ms": 0 if source == "voice" else None,
            "end_ms": 1000 if source == "voice" else None}
    case["turns"].append(turn)
    event(case, "final_turn", "caller", seq=turn["seq"])
    if not case["pin_confirmed"] and not case.get("linked_to") and case["status"] in {"received", "under_review"} and (
        case["pin"] is None or case.get("location_suggestion")
    ):
        location = location_suggestion(text, case["desk"])
        if location:
            case["location_suggestion"] = location
            case["spoken_scene"], case["pin"] = location["name"], location["point"]
            event(case, "scene_suggested", "system", **location)
    if case["assessment"] is None:
        assess(case)
    return turn


CRASH = "فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔"
FIRE = "اب گاڑی میں آگ لگ گئی ہے۔"


def assess(case):
    turns = case["turns"]
    if not turns:
        return
    revision = 1 + (case["assessment"] or {}).get("revision", 0)
    tags, resources, evidence = [], [], []
    hazards = dict.fromkeys(("injury", "fire", "trapped"), "unknown")
    affected = None
    crash = next((t for t in turns if "ٹکرائی" in t["text"]
                  or "crash" in t["text"].lower()), None)
    if crash:
        tags.append("crash")
        resources.append("ambulance")
        evidence.append({"field": "tags.crash", "seq": crash["seq"], "quote": crash["text"]})
        if "ایک شخص زخمی" in crash["text"]:
            hazards["injury"], affected = "reported", 1
            for field in ("affected", "hazards.injury"):
                evidence.append({"field": field, "seq": crash["seq"], "quote": "ایک شخص زخمی"})
    fire = next((t for t in reversed(turns) if "آگ" in t["text"]), None)
    if fire:
        hazards["fire"] = "denied" if "نہیں" in fire["text"] else "reported"
        evidence.append({"field": "hazards.fire", "seq": fire["seq"], "quote": fire["text"]})
        if hazards["fire"] == "reported":
            tags.append("fire")
            resources.append("fire")
            evidence.append({"field": "tags.fire", "seq": fire["seq"], "quote": fire["text"]})
    case["assessment"] = {
        "revision": revision, "through_seq": turns[-1]["seq"], "tags": tags,
        "place_text": None, "affected": affected, "hazards": hazards,
        "action": "suggest_dispatch" if resources else "clarify",
        "urgency": "prompt_review" if resources else "unknown",
        "resources": resources, "rules": ["fixture_" + tag for tag in tags], "evidence": evidence
    }
    event(case, "assessment", "system", revision=revision)


def available(unit_id):
    return not units[unit_id]["busy"] and not any(
        a["unit_id"] == unit_id and a["status"] not in {"cleared", "declined"}
        for a in assignments.values()
    )


def candidates(case):
    if not case["pin_confirmed"] or case["status"] in {"closed", "referred"}:
        return []
    return [
        {"unit_id": unit_id, **{k: unit[k] for k in ("capability", "start", "eta_seconds", "source")}}
        for unit_id, unit in sorted(units.items(), key=lambda entry: (entry[1]["eta_seconds"], entry[0]))
        if unit["desk"] == case["desk"] and available(unit_id)
    ]


def view(case, actor):
    role = actor["role"]
    public = {"case_id", "desk", "status", "created_at", "updated_at", "pin", "pin_confirmed", "spoken_scene"}
    if role == "caller":
        public |= {"witness_pin", "reconnect_requested", "whatsapp_preview", "location_suggestion"}
    result = (
        {**case, "candidates": candidates(case), "whatsapp_preview": None}
        if role == "dispatcher" else {k: v for k, v in case.items() if k in public}
    )
    result["assignments"] = [
        assignment_view(a, live=role != "tracking", private=role == "dispatcher")
        for a in case["assignments"]
    ]
    records = case.get("readbacks", [])
    if role == "dispatcher":
        result["assessment"] = apply_readbacks(case.get("assessment"), records)
    if role == "caller" and records:
        result["readback"] = {k: records[-1][k] for k in ("id", "script", "state")}
    if role == "dispatcher":
        result["operator_details"] = next((e["detail"] for e in reversed(case["events"]) if e["type"] == "operator_details"), None)
    if role != "tracking":
        result["call_waiting"] = bool(case.get("call_waiting")) and case["status"] not in ("closed", "referred")
        result["media"] = [{"kind": k, "id": i} for k, i in media.get(case["case_id"], {})]
    if role != "tracking" and case["status"] not in {"closed", "referred"}:
        result["dispatcher_joined"] = case["case_id"] in TALKING_DISPATCHERS
        result["caller_gps"] = positions.read(("caller", case["case_id"]))
    return result


def assignment_view(a, *, live, private=True):
    item = {k: v for k, v in a.items() if private or k not in {"hazards", "dispatch_receipt_id"}}
    if live and a["status"] in ("acknowledged", "en_route", "arrived"):
        item["crew_gps"] = positions.read(("crew", a["assignment_id"]))
    return item


@router.post("/cases/{case_id}/location")
def share_caller_location(case_id: str, data: dict, request: Request):
    case = pick_case(case_id, actor_for(request, "caller"))
    position = point(data["point"]) if "point" in data else point([])
    if position is not None and case["status"] in {"closed", "referred"}:
        raise HTTPException(409, "Location sharing is closed for this report.")
    return {"location": positions.write(("caller", case_id), position)}


@router.post("/crew/assignments/{assignment_id}/location")
def share_crew_location(assignment_id: str, data: dict, request: Request):
    actor = actor_for(request, "crew")
    assignment = assignments.get(assignment_id)
    if not assignment or assignment["unit_id"] != actor["unit_id"]:
        raise HTTPException(403, "Assignment belongs to another crew.")
    position = point(data["point"]) if "point" in data else point([])
    if position is not None and assignment["status"] not in ("acknowledged", "en_route", "arrived"):
        raise HTTPException(409, "Location sharing is unavailable for this assignment.")
    return {"location": positions.write(("crew", assignment_id), position,
                                            owner=request.headers.get("authorization"), metadata=data)}


def log_key(request, resource, data):
    key = (request.headers.get("authorization"), resource, require_text(data.get("action_id")))
    prior = actions.get(key)
    if prior is not None and prior != data:
        raise HTTPException(409, "Action ID already used with a different payload.")
    return key


@router.get("/health")
def health():
    return {"mode": "fixture", "ready": True}


@router.post("/session")
def sign_in(data: dict):
    role, name = data.get("role"), data.get("id")
    if data.get("passcode") != "imdad" or not isinstance(name, str):
        raise HTTPException(401, "Incorrect fixture credentials.")
    if role == "dispatcher" and name in desks:
        desk, unit_id = name, None
    elif role == "crew" and name in units:
        desk, unit_id = units[name]["desk"], name
    else:
        raise HTTPException(401, "Incorrect fixture credentials.")
    return {"role": role, "desk": desk, "unit_id": unit_id,
            "token": issue(role, desk=desk, unit_id=unit_id)}


@router.post("/cases")
def create_case(data: dict):
    desk = require_text(data.get("desk"))
    if desk not in desks:
        raise HTTPException(422, "Choose Rawalpindi or Islamabad.")
    report = data.get("text")
    if report is not None:
        report = require_text(report)
    case_id = "IMD-" + uuid4().hex[:12]
    case = {
        "case_id": case_id, "desk": desk, "status": "received",
        "created_at": stamp(), "updated_at": stamp(),
        "pin": point(data.get("pin")), "witness_pin": point(data.get("witness_pin")),
        "pin_confirmed": False, "reconnect_requested": False, "turns": [],
        "assessment": None, "assignments": [], "events": [], "whatsapp_preview": None
    }
    case["call_waiting"] = data.get("request_call") is True
    cases[case_id] = case
    event(case, "received", "caller", call_receipt_id="demo-call-" + case_id)
    if report:
        add_turn(case, report, "text")
    return {"case_id": case_id, "caller_token": issue("caller", case_id=case_id)}


@router.get("/cases")
def list_cases(request: Request):
    actor = actor_for(request, "dispatcher")
    return {"cases": [{k: case[k] for k in ("case_id", "desk", "status", "created_at")} |
                      {"call_waiting": bool(case.get("call_waiting")) and case["status"] not in ("closed","referred"),
                       "urgency": (case.get("assessment") or {}).get("urgency"),
                       "tags": (case.get("assessment") or {}).get("tags", []),
                       "category": (case.get("operator_details") or {}).get("category")}
                      for case in cases.values() if case["desk"] == actor["desk"]]}


@router.get("/cases/{case_id}")
def get_case(case_id: str, request: Request):
    actor = actor_for(request, "caller", "tracking", "dispatcher")
    return view(pick_case(case_id, actor), actor)


def approve(case, data):
    name = require_text(data.get("unit_id"))
    options = {c["unit_id"]: c for c in candidates(case)}
    if name not in options or options[name]["capability"] != data.get("capability"):
        raise HTTPException(409, "Unit is ineligible or no longer available.")
    selected = options[name]
    assessment = case["assessment"] or {}
    revision = data.get("revision")
    if revision is None:
        require_text(data.get("reason"))
    elif revision != assessment.get("revision"):
        raise HTTPException(409, "Review the latest assessment before approval.")
    elif selected["capability"] not in assessment["resources"]:
        require_text(data.get("reason"))

    assignment_id = "demo-" + uuid4().hex
    assignment = {
        **selected, "assignment_id": assignment_id, "case_id": case["case_id"],
        "status": "assigned", "pin": case["pin"], "updated_at": stamp(),
        "route": {"type": "LineString", "coordinates": [selected["start"], case["pin"]]},
        "hazards": assessment.get("hazards") or dict.fromkeys(("injury", "fire", "trapped"), "unknown"), "dispatch_receipt_id": "demo-dispatch-" + assignment_id
    }
    assignments[assignment_id] = assignment
    case["assignments"].append(assignment)
    if case["status"] not in {"arrived", "en_route"}:
        case["status"] = "assigned"
    if case["whatsapp_preview"] is None:
        token = issue("tracking", case_id=case["case_id"])
        query = urlencode({"track": token, "case": case["case_id"]})
        case["whatsapp_preview"] = {
            "receipt_id": "demo-wa-" + case["case_id"], "simulated": True,
            "case_id": case["case_id"], "text": "Demo unit assigned. Open your case for updates.",
            "tracking_path": "/?" + query + "#caller", "expires_at": tokens[token]["expires"].isoformat()
        }
    event(case, "approved", "dispatcher", assignment_id=assignment_id, revision=revision, reason=data.get("reason"))


@router.post("/cases/{case_id}/actions")
def case_action(case_id: str, data: dict, request: Request):
    actor = actor_for(request, "dispatcher", "caller")
    case = pick_case(case_id, actor)
    action = require_text(data.get("action"))
    if (action in ("set_pin", "readback_reply", "readback_played", "caller_followup", "request_call", "cancel_call")) != (actor["role"] == "caller"):
        raise HTTPException(403, "This action belongs to the other role.")
    key = log_key(request, case_id, data)
    if key in actions:
        return view(case, actor)
    status = case["status"]
    if status in {"closed", "referred"} and action != "reopen":
        raise HTTPException(409, "Reopen the case first.")
    detail = {"reason": data.get("reason")}
    if action in ("request_call", "cancel_call"):
        case["call_waiting"] = action == "request_call"
    elif action == "operator_details":
        detail = operator_details(data)
        if status == "received":
            case["status"] = "under_review"
    elif action == "caller_followup":
        text = require_text(data.get("text"))
        if len(text) > 1500:
            raise HTTPException(422, "Keep the update to 1500 characters.")
        add_turn(case, text, "text")
        case["reconnect_requested"] = False
    elif action == "correct_readback":
        records = case.setdefault("readbacks", [])
        revision = (case.get("assessment") or {}).get("revision")
        if data.get("revision") != revision or data.get("previous") != (records[-1]["id"] if records else None):
            raise HTTPException(409, "Review the latest case.")
        records.append(make_readback(data, case["turns"], revision))
    elif action in ("readback_reply", "readback_played"):
        records = case.get("readbacks", [])
        if not records or data.get("readback_id") != records[-1]["id"]:
            raise HTTPException(409, "Read back the latest correction.")
        item = records[-1]
        if action == "readback_reply":
            if item["state"] in ("confirmed", "needs_change") or data.get("reply") not in ("confirmed", "needs_change"):
                raise HTTPException(409, "Choose a reply for an open correction.")
            item["state"] = data["reply"]
            if item["state"] == "confirmed" and item["field"] == "place_text":
                case["pin_confirmed"] = False
        elif item["state"] == "sent":
            item["state"] = "played"
    elif action == "set_pin":
        if case["assignments"]:
            raise HTTPException(409, "The pin is locked after assignment.")
        if data.get("pin") is None:
            raise HTTPException(422, "Supply [longitude, latitude].")
        case["pin"] = point(data.get("pin"))
        case["pin_confirmed"] = False
        case.pop("spoken_scene", None)
        case.pop("location_suggestion", None)
        if "witness_pin" in data:
            case["witness_pin"] = point(data["witness_pin"])
    elif action == "open_review":
        if status == "received":
            case["status"] = "under_review"
    elif action == "confirm_pin":
        if "pin" in data:
            case["pin"] = point(data["pin"])
        if case["pin"] is None:
            raise HTTPException(409, "Wait for the caller to place a pin.")
        case["pin_confirmed"] = True
        if status == "received":
            case["status"] = "under_review"
    elif action == "review_new_info":
        assess(case)
    elif action == "request_reconnect":
        case["reconnect_requested"] = True
    elif action == "approve":
        approve(case, data)
    elif action in {"close", "refer", "reopen"}:
        require_text(data.get("reason"))
        if action == "reopen" and status not in {"closed", "referred"}:
            raise HTTPException(409, "Only a closed or referred case can reopen.")
        if any(a["status"] not in {"cleared", "declined"} for a in case["assignments"]):
            raise HTTPException(409, "Clear the outstanding assignments first.")
        case["status"] = {"close": "closed", "refer": "referred", "reopen": "under_review"}[action]
        if action in {"close", "refer"}:
            positions.write(("caller", case_id), None)
    else:
        raise HTTPException(422, "Unknown case action.")
    if action != "approve":
        event(case, action, actor["role"], **detail)
    actions[key] = data
    return view(case, actor)


@router.post("/cases/{case_id}/photos")
def add_photo(case_id: str, data: dict, request: Request):
    case = pick_case(case_id, actor_for(request, "caller"))
    if case["status"] in ("closed", "referred"):
        raise HTTPException(409, "This report is closed.")
    key, content = scene_photo(data)
    attachments = media.setdefault(case_id, {})
    if ("photo", key) not in attachments and sum(k == "photo" for k, _ in attachments) >= MAX_PHOTOS:
        raise HTTPException(409, "This report already has four photos.")
    attachments["photo", key] = content
    event(case, "scene_photo", "caller", photo=key)
    return {"id": key}


@router.get("/cases/{case_id}/media/{kind}/{media_id}")
def case_attachment(case_id: str, kind: str, media_id: str, request: Request, raw: bool = False):
    pick_case(case_id, actor_for(request, "caller", "dispatcher"))
    content = media.get(case_id, {}).get((kind, media_id))
    if content is None:
        raise HTTPException(404, "Attachment unavailable.")
    mime = "audio/wav" if kind == "voice" else "image/jpeg"
    return Response(content, media_type=mime) if raw else encode_media(content, mime)


@router.post("/cases/{case_id}/voice-notes/{recording_id}")
async def upload_voice_note(case_id: str, recording_id: str, request: Request):
    case = pick_case(case_id, actor_for(request, "caller"))
    if case["status"] in ("closed", "referred"):
        raise HTTPException(409, "This report is closed.")
    pcm = await read_voice_note(request)
    receipts = case.setdefault("recording_receipts", {})
    if recording_id not in receipts:
        clips = media.setdefault(case_id, {})
        if sum(kind == "voice" for kind, _ in clips) >= 8:
            raise HTTPException(409, "This report already has eight recordings.")
        turn = add_turn(case, FIRE if case["turns"] else CRASH, "voice")
        clip = receipts[recording_id] = str(turn["seq"])
        clips["voice", clip] = _pcm16_to_wav_bytes(pcm)
    return {"id": receipts[recording_id]}


@router.post("/cases/{case_id}/transfer")
async def transfer_case(case_id: str, data: dict, request: Request):
    actor = actor_for(request, "dispatcher")
    case = pick_case(case_id, actor)
    desk = data.get("desk")
    reason = require_text(data.get("reason"))
    if desk not in desks or desk == case["desk"] or case["assignments"] or case["status"] in ("closed", "referred"):
        raise HTTPException(409, "Transfer an open unassigned case to the other desk.")
    event(case, "transferred", "dispatcher", reason=reason, from_desk=case["desk"], to=desk)
    case.update(desk=desk, pin_confirmed=False)
    TALKING_DISPATCHERS.discard(case_id)
    peer = peers.pop((case_id, "dispatcher"), None)
    if peer:
        try:
            await peer.close(code=1008)
        except RuntimeError:
            pass
    return {"desk": desk}


@router.get("/cases/{case_id}/readback/{readback_id}")
def readback_audio(case_id: str, readback_id: str, request: Request):
    case = pick_case(case_id, actor_for(request, "caller", "dispatcher"))
    rows = case.get("readbacks", [])
    if not rows or rows[-1]["id"] != readback_id:
        raise HTTPException(404, "Readback unavailable.")
    return synthesize(rows[-1]["script"])


@router.get("/units")
def unit_roster(request: Request):
    actor = actor_for(request, "dispatcher")
    result = []
    for unit_id, unit in sorted(units.items()):
        if unit["desk"] != actor["desk"]:
            continue
        active = next((a for a in assignments.values() if a["unit_id"] == unit_id and a["status"] not in ("cleared", "declined")), {})
        result.append(dict(unit) | {"unit_id": unit_id, "name": unit.get("name", unit_id),
            "state": unit.get("state", "busy" if unit["busy"] else "available"),
            "status": active.get("status"), "updated_at": active.get("updated_at"),
            "crew_gps": positions.read(("crew", active["assignment_id"])) if active else None})
    return {"units": result}


@router.post("/units")
def save_unit(data: dict, request: Request):
    actor = actor_for(request, "dispatcher")
    uid = require_text(data.get("unit_id")).upper()
    name = require_text(data.get("name"))
    start = point(data.get("start"))
    state, capability = data.get("state"), data.get("capability")
    if not start or capability not in ("ambulance", "fire", "rescue") or state not in ("available", "busy", "off_duty", "retired"):
        raise HTTPException(422, "Invalid unit.")
    if uid in units and (units[uid]["desk"] != actor["desk"] or
       any(a["unit_id"] == uid and a["status"] not in ("cleared", "declined") for a in assignments.values())):
        raise HTTPException(409, "Unit is unavailable for editing.")
    units[uid] = {"desk": actor["desk"], "capability": capability, "start": start, "name": name,
                  "busy": state != "available", "state": state, "eta_seconds": 300, "source": "fixture"}
    return {"unit_id": uid}


@router.get("/crew/assignments")
def crew_inbox(request: Request):
    actor = actor_for(request, "crew")
    return {"assignments": [
        assignment_view(a, live=True)
        for a in assignments.values() if a["unit_id"] == actor["unit_id"]
    ]}


@router.post("/crew/assignments/{assignment_id}/actions")
def crew_action(assignment_id: str, data: dict, request: Request):
    actor = actor_for(request, "crew")
    a = assignments.get(assignment_id)
    if not a or a["unit_id"] != actor["unit_id"]:
        raise HTTPException(403, "Assignment belongs to another crew.")
    key = log_key(request, assignment_id, data)
    if key in actions:
        return a
    transitions = {
        "acknowledge": ("assigned", "acknowledged"), "decline": ("assigned", "declined"),
        "depart": ("acknowledged", "en_route"), "arrive": ("en_route", "arrived"),
        "clear": ("arrived", "cleared")
    }
    action = require_text(data.get("action"))
    if action not in transitions:
        raise HTTPException(422, "Unknown crew action.")
    before, after = transitions[action]
    if a["status"] != before:
        raise HTTPException(409, "This crew status transition is unavailable.")
    a["status"], a["updated_at"] = after, stamp()
    case = cases[a["case_id"]]
    reached = {item["status"] for item in case["assignments"]}
    if "arrived" in reached or "cleared" in reached:
        case["status"] = "arrived"
    elif "en_route" in reached:
        case["status"] = "en_route"
    elif reached & {"assigned", "acknowledged"}:
        case["status"] = "assigned"
    else:
        case["status"] = "under_review"
    if action == "decline":
        units[a["unit_id"]]["busy"] = True
    if action in {"decline", "clear"}:
        positions.write(("crew", assignment_id), None)
    event(case, after, "crew", assignment_id=assignment_id)
    actions[key] = data
    return a


@router.websocket("/voice")
async def voice(ws: WebSocket):
    await ws.accept()
    connection = None
    try:
        join = await ws.receive_json()
        if join.get("type") != "join":
            raise HTTPException(422, "Join the case before speaking.")
        actor = identity(join.get("token"), "caller", "dispatcher")
        case = pick_case(join.get("case_id"), actor)
        role = actor["role"]
        connection = (case["case_id"], role)
        previous = peers.get(connection)
        if previous is not None and getattr(previous.state, "voice_token", None) != join.get("token"):
            raise HTTPException(409, "This voice role is connected in another tab.")
        ws.state.voice_token = join.get("token")
        peers[connection] = ws
        if previous is not None:
            if role == "dispatcher":
                TALKING_DISPATCHERS.discard(case["case_id"])
            try:
                await previous.close(code=1008)
            except RuntimeError:
                pass
        if role == "caller":
            case["reconnect_requested"] = False
        await ws.send_json({"type": "ready"})
        if role == "caller" and case["case_id"] in TALKING_DISPATCHERS:
            await ws.send_json({"type": "conversation", "joined": True})
        other = "dispatcher" if role == "caller" else "caller"
        active = False
        recorded = bytearray()
        while True:
            message = await ws.receive()
            if message["type"] == "websocket.disconnect" or peers.get(connection) is not ws:
                break
            peer = peers.get((case["case_id"], other))
            if message.get("bytes") is not None:
                if active and len(message["bytes"]) % 2 == 0 and len(recorded) + len(message["bytes"]) <= 1_920_000:
                    recorded.extend(message["bytes"])
                if active and peer and len(message["bytes"]) % 2 == 0:
                    await relay_voice(peer, message["bytes"])
                continue
            import json
            control = json.loads(message["text"])
            command = control.get("type")
            spoken = sum(turn["source"] == "voice" for turn in case["turns"])
            phrase = CRASH if not spoken and not case["turns"] else FIRE
            if role == "dispatcher" and command in ("join_conversation", "leave_conversation"):
                joined = command == "join_conversation"
                if joined:
                    TALKING_DISPATCHERS.add(case["case_id"])
                    case["call_waiting"] = False
                else:
                    TALKING_DISPATCHERS.discard(case["case_id"])
                    active = False
                await ws.send_json({"type": "conversation", "joined": joined})
                await relay_voice(peer, {"type": "conversation", "joined": joined})
            elif command == "turn_start":
                active = True
                recorded.clear()
                if role == "caller" and peer:
                    await relay_voice(peer, {"type": "partial", "text": phrase[:24]})
            elif command == "turn_end" and active:
                active = False
                if role == "caller":
                    receipt = control.get("receipt") is True
                    if receipt:
                        await ws.send_json({"type": "turn_received"})
                    recording_id = control.get("recording_id")
                    receipts = case.setdefault("recording_receipts", {})
                    saved = receipts.get(recording_id) if receipt else None
                    if saved:
                        await ws.send_json({"type": "turn_saved"})
                        continue
                    turn = add_turn(case, phrase, "voice")
                    if receipt:
                        receipts[recording_id] = turn["seq"]
                        if recorded:
                            media.setdefault(case["case_id"], {})["voice", str(turn["seq"])] = _pcm16_to_wav_bytes(recorded)
                        await ws.send_json({"type": "turn_saved"})
                    await relay_voice(peer, {"type": "final", "turn": turn})
                    if case["assessment"]:
                        await relay_voice(peer, {"type": "case_updated", "revision": case["assessment"]["revision"]})
    except (WebSocketDisconnect, RuntimeError):
        pass
    except (HTTPException, TypeError, ValueError, AttributeError) as error:
        await ws.send_json({"type": "error", "detail": getattr(error, "detail", "Invalid fixture voice message.")})
        await ws.close(code=1008)
    finally:
        if connection is not None and peers.get(connection) is ws:
            peers.pop(connection, None)
            if connection[1] == "dispatcher":
                TALKING_DISPATCHERS.discard(connection[0])

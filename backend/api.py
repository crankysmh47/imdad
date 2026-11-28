"""Live Nida-Grid backend API implementing contracts/v1.md plus R17/R18 follow-ons."""

from __future__ import annotations

import json
import math
import os
import sqlite3
import threading
from datetime import datetime, timedelta
from uuid import uuid4

from fastapi import APIRouter, HTTPException, Request, WebSocket

from backend.assess import assess_turns, warmup_llm
from backend.config import load_env_once
from backend.db import (
    DESKS,
    actor_for_request,
    add_turn_tx,
    append_event,
    check_idempotency,
    db_conn,
    format_assignment,
    get_dispatchers,
    get_latest_assessment,
    get_passcode,
    get_turns,
    immediate_tx,
    issue_session,
    new_case_id,
    pick_case_row,
    recompute_case_status_for_episode,
    record_idempotency,
    save_assessment,
    stamp,
)
from backend.routing import fetch_route, rank_candidates
from backend.simulations import incoming_call, sample_catalog, send_assignment, whatsapp_tracking
from backend.voice import handle_voice, warmup_asr
from location_support import LivePositions

router = APIRouter(prefix="/api/v1")
positions = LivePositions()


def _require_text(value) -> str:
    if not isinstance(value, str) or not value.strip():
        raise HTTPException(422, "Text is required.")
    return value.strip()


def _parse_point(value) -> list[float] | None:
    if value is None:
        return None
    if not (
        isinstance(value, list)
        and len(value) == 2
        and all(type(n) in (int, float) for n in value)
        and -180 <= value[0] <= 180
        and -90 <= value[1] <= 90
    ):
        raise HTTPException(422, "Supply [longitude, latitude].")
    return [float(value[0]), float(value[1])]


def _haversine_meters(a: list[float], b: list[float]) -> float:
    r = 6_371_000.0
    lon1, lat1, lon2, lat2 = map(math.radians, (a[0], a[1], b[0], b[1]))
    dlon = lon2 - lon1
    dlat = lat2 - lat1
    h = math.sin(dlat / 2) ** 2 + math.cos(lat1) * math.cos(lat2) * math.sin(dlon / 2) ** 2
    return 2 * r * math.asin(math.sqrt(h))


def _possible_duplicates(conn: sqlite3.Connection, case_row: sqlite3.Row) -> list[dict]:
    if case_row["pin_lon"] is None or case_row["linked_to"] is not None:
        return []
    pin = [case_row["pin_lon"], case_row["pin_lat"]]
    base_time = datetime.fromisoformat(case_row["created_at"])
    rows = conn.execute(
        """
        SELECT c.* FROM cases c
        WHERE c.desk = ? AND c.case_id != ? AND c.linked_to IS NULL
          AND c.status NOT IN ('closed', 'referred')
          AND c.pin_lon IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM assignments a WHERE a.case_id = c.case_id)
        """,
        (case_row["desk"], case_row["case_id"]),
    ).fetchall()
    matches = []
    for r in rows:
        delta = abs(datetime.fromisoformat(r["created_at"]) - base_time)
        if delta > timedelta(minutes=30):
            continue
        dist = _haversine_meters(pin, [r["pin_lon"], r["pin_lat"]])
        if dist <= 500.0:
            matches.append({"case_id": r["case_id"], "distance_meters": round(dist, 1), "status": r["status"]})
    matches.sort(key=lambda m: m["distance_meters"])
    return matches


def _build_case_view(conn: sqlite3.Connection, case_row: sqlite3.Row, actor: dict) -> dict:
    case_id = case_row["case_id"]
    linked_primary = case_row["linked_to"]
    shared_case_id = linked_primary or case_id
    shared_row = (
        conn.execute("SELECT * FROM cases WHERE case_id = ?", (shared_case_id,)).fetchone()
        if linked_primary
        else case_row
    ) or case_row

    pin = [shared_row["pin_lon"], shared_row["pin_lat"]] if shared_row["pin_lon"] is not None else None
    witness_pin = [case_row["witness_lon"], case_row["witness_lat"]] if case_row["witness_lon"] is not None else None
    assignment_rows = conn.execute(
        "SELECT * FROM assignments WHERE case_id = ? ORDER BY rowid ASC",
        (shared_case_id,),
    ).fetchall()

    role = actor["role"]
    scene_event = conn.execute(
        """SELECT type, detail_json FROM events WHERE case_id = ?
        AND type IN ('set_pin', 'scene_suggested') ORDER BY id DESC LIMIT 1""",
        (case_id if role == "dispatcher" else shared_case_id,),
    ).fetchone()
    spoken_scene = (
        json.loads(scene_event["detail_json"])["name"]
        if scene_event and scene_event["type"] == "scene_suggested" else None
    )
    caller_gps = (
        positions.read(("caller", case_id))
        if role != "tracking" and shared_row["status"] not in ("closed", "referred")
        else None
    )
    if role == "dispatcher":
        candidates = []
        if shared_row["pin_confirmed"] and pin is not None and shared_row["status"] not in ("closed", "referred"):
            eligible_rows = conn.execute(
                """
                SELECT u.* FROM units u
                WHERE u.desk = ? AND u.state = 'available'
                  AND NOT EXISTS (
                      SELECT 1 FROM assignments a
                      WHERE a.unit_id = u.unit_id AND a.status NOT IN ('cleared', 'declined')
                  )
                """,
                (shared_row["desk"],),
            ).fetchall()
            candidates = rank_candidates(conn, [dict(r) for r in eligible_rows], pin)

        event_rows = conn.execute(
            "SELECT type, at, actor, detail_json FROM events WHERE case_id = ? ORDER BY id ASC",
            (case_id,),
        ).fetchall()
        events = [
            {"type": r["type"], "at": r["at"], "actor": r["actor"], "detail": json.loads(r["detail_json"])}
            for r in event_rows
        ]
        linked_children = [
            r["case_id"]
            for r in conn.execute("SELECT case_id FROM cases WHERE linked_to = ? ORDER BY created_at ASC", (case_id,)).fetchall()
        ]
        return {
            "case_id": case_id,
            "desk": case_row["desk"],
            "status": shared_row["status"],
            "created_at": case_row["created_at"],
            "updated_at": case_row["updated_at"],
            "pin": [case_row["pin_lon"], case_row["pin_lat"]] if case_row["pin_lon"] is not None else None,
            "pin_confirmed": bool(case_row["pin_confirmed"]),
            "witness_pin": witness_pin,
            "caller_gps": caller_gps,
            "spoken_scene": spoken_scene,
            "reconnect_requested": bool(case_row["reconnect_requested"]),
            "linked_to": linked_primary,
            "linked_cases": linked_children,
            "possible_duplicates": _possible_duplicates(conn, case_row),
            "turns": get_turns(conn, case_id),
            "assessment": get_latest_assessment(conn, case_id),
            "candidates": candidates,
            "assignments": [_assignment_view(r, live=True) for r in assignment_rows],
            "whatsapp_preview": None,
            "events": events,
        }

    view = {
        "case_id": case_id,
        "desk": case_row["desk"],
        "status": shared_row["status"],
        "created_at": case_row["created_at"],
        "updated_at": shared_row["updated_at"],
        "pin": pin,
        "pin_confirmed": bool(shared_row["pin_confirmed"]),
        "spoken_scene": spoken_scene,
        "assignments": [
            _assignment_view(r, live=role == "caller", private=False) for r in assignment_rows
        ],
    }
    if role == "caller":
        wa_row = conn.execute("SELECT * FROM whatsapp_previews WHERE case_id = ?", (shared_case_id,)).fetchone()
        wa_preview = None
        if wa_row:
            wa_preview = {
                "receipt_id": wa_row["receipt_id"],
                "simulated": True,
                "case_id": wa_row["case_id"],
                "text": wa_row["text"],
                "tracking_path": wa_row["tracking_path"],
                "expires_at": wa_row["expires_at"],
            }
        view["witness_pin"] = witness_pin
        view["caller_gps"] = caller_gps
        view["reconnect_requested"] = bool(case_row["reconnect_requested"])
        view["whatsapp_preview"] = wa_preview
    return view


def _assignment_view(row, *, live, private=True):
    item = format_assignment(row, include_private=private)
    if live and row["status"] in ("acknowledged", "en_route", "arrived"):
        item["crew_gps"] = positions.read(("crew", row["assignment_id"]))
    return item


@router.post("/cases/{case_id}/location")
def share_caller_location(case_id: str, data: dict, request: Request):
    with db_conn() as conn, immediate_tx(conn):
        actor = actor_for_request(conn, request, "caller")
        case = pick_case_row(conn, case_id, actor)
        point = _parse_point(data["point"]) if "point" in data else _parse_point([])
        if point is not None and case["status"] in ("closed", "referred"):
            raise HTTPException(409, "Location sharing is closed for this report.")
        return {"location": positions.write(("caller", case_id), point)}


@router.post("/crew/assignments/{assignment_id}/location")
def share_crew_location(assignment_id: str, data: dict, request: Request):
    with db_conn() as conn, immediate_tx(conn):
        actor = actor_for_request(conn, request, "crew")
        row = conn.execute("SELECT * FROM assignments WHERE assignment_id = ?", (assignment_id,)).fetchone()
        if not row or row["unit_id"] != actor["unit_id"]:
            raise HTTPException(403, "Assignment belongs to another crew.")
        point = _parse_point(data["point"]) if "point" in data else _parse_point([])
        if point is not None and row["status"] not in ("acknowledged", "en_route", "arrived"):
            raise HTTPException(409, "Location sharing is unavailable for this assignment.")
        return {"location": positions.write(("crew", assignment_id), point)}


@router.on_event("startup")
def _startup_warmup() -> None:
    load_env_once()
    if os.getenv("NIDA_WARMUP_ON_STARTUP") == "1":
        threading.Thread(target=lambda: (warmup_asr(), warmup_llm()), daemon=True).start()


@router.get("/health")
def health():
    try:
        with db_conn() as conn:
            conn.execute("SELECT 1").fetchone()
        return {"mode": "live", "ready": True}
    except Exception:
        return {"mode": "live", "ready": False}


@router.get("/simulations")
def simulations():
    return sample_catalog()


@router.get("/handover")
def shift_handover(request: Request):
    """R18 follow-on: derive open-case handover summary from existing events and assignments."""
    with db_conn() as conn:
        actor = actor_for_request(conn, request, "dispatcher")
        open_cases = conn.execute(
            """
            SELECT * FROM cases
            WHERE desk = ? AND status NOT IN ('closed', 'referred') AND linked_to IS NULL
            ORDER BY updated_at DESC
            """,
            (actor["desk"],),
        ).fetchall()
        items = []
        for c in open_cases:
            cid = c["case_id"]
            last_ev = conn.execute(
                "SELECT type, at, actor, detail_json FROM events WHERE case_id = ? ORDER BY id DESC LIMIT 1",
                (cid,),
            ).fetchone()
            turns = get_turns(conn, cid)
            latest_assess = get_latest_assessment(conn, cid)
            active_assigns = conn.execute(
                "SELECT capability, status, unit_id FROM assignments WHERE case_id = ? AND episode = ? AND status NOT IN ('cleared', 'declined')",
                (cid, c["episode"]),
            ).fetchall()
            declined_count = int(
                conn.execute(
                    "SELECT COUNT(*) FROM assignments WHERE case_id = ? AND episode = ? AND status = 'declined'",
                    (cid, c["episode"]),
                ).fetchone()[0]
            )
            unresolved = []
            if not c["pin_confirmed"]:
                unresolved.append("unconfirmed_pin")
            if c["reconnect_requested"]:
                unresolved.append("reconnect_requested")
            if declined_count:
                unresolved.append("declined_unit")
            caller_seqs = [t["seq"] for t in turns if t["role"] == "caller"]
            if caller_seqs and (latest_assess is None or caller_seqs[-1] > latest_assess["through_seq"]):
                unresolved.append("unreviewed_turns")
            if latest_assess and latest_assess["action"] != "suggest_dispatch":
                unresolved.append(latest_assess["action"])

            assigned_caps = {a["capability"] for a in active_assigns}
            pending_resources = [
                r for r in (latest_assess or {}).get("resources", []) if r not in assigned_caps
            ]
            items.append({
                "case_id": cid,
                "status": c["status"],
                "updated_at": c["updated_at"],
                "last_action": {
                    "type": last_ev["type"],
                    "at": last_ev["at"],
                    "actor": last_ev["actor"],
                } if last_ev else None,
                "unresolved_questions": unresolved,
                "pending_resources": pending_resources,
                "active_assignments": [dict(a) for a in active_assigns],
            })
        return {"desk": actor["desk"], "open_cases": items}


@router.post("/session")
def sign_in(data: dict):
    role = data.get("role")
    name = data.get("id")
    if data.get("passcode") != get_passcode() or not isinstance(name, str):
        raise HTTPException(401, "Incorrect credentials.")

    with db_conn() as conn:
        dispatchers = get_dispatchers()
        if role == "dispatcher" and name in dispatchers:
            desk, unit_id = dispatchers[name], None
        elif role == "crew":
            unit = conn.execute("SELECT desk, unit_id FROM units WHERE unit_id = ?", (name,)).fetchone()
            if not unit:
                raise HTTPException(401, "Incorrect credentials.")
            desk, unit_id = unit["desk"], unit["unit_id"]
        else:
            raise HTTPException(401, "Incorrect credentials.")

        with immediate_tx(conn):
            token, _ = issue_session(conn, role, desk=desk, unit_id=unit_id)
    return {"role": role, "desk": desk, "unit_id": unit_id, "token": token}


@router.post("/cases")
def create_case(data: dict):
    desk = _require_text(data.get("desk"))
    if desk not in DESKS:
        raise HTTPException(422, "Choose rawalpindi or islamabad.")
    pin = _parse_point(data.get("pin"))
    witness_pin = _parse_point(data.get("witness_pin"))
    report = data.get("text")
    if report is not None:
        report = _require_text(report)

    case_id = new_case_id()
    ts = stamp()
    call_sim = incoming_call(case_id)

    with db_conn() as conn:
        with immediate_tx(conn):
            conn.execute(
                """
                INSERT INTO cases (case_id, desk, status, episode, created_at, updated_at, pin_lon, pin_lat, pin_confirmed, witness_lon, witness_lat, reconnect_requested, linked_to)
                VALUES (?, ?, 'received', 1, ?, ?, ?, ?, 0, ?, ?, 0, NULL)
                """,
                (
                    case_id,
                    desk,
                    ts,
                    ts,
                    pin[0] if pin else None,
                    pin[1] if pin else None,
                    witness_pin[0] if witness_pin else None,
                    witness_pin[1] if witness_pin else None,
                ),
            )
            append_event(conn, case_id, "received", "caller", {"call_receipt_id": call_sim["call_receipt_id"]}, at=ts)
            caller_token, _ = issue_session(conn, "caller", case_id=case_id)

        if report is not None:
            add_turn_tx(conn, case_id, "caller", "text", report, assess_fn=assess_turns)

    return {"case_id": case_id, "caller_token": caller_token}


@router.get("/cases")
def list_cases(request: Request):
    with db_conn() as conn:
        actor = actor_for_request(conn, request, "dispatcher")
        rows = conn.execute(
            "SELECT case_id, desk, status, created_at FROM cases WHERE desk = ? ORDER BY created_at DESC",
            (actor["desk"],),
        ).fetchall()
        return {"cases": [dict(r) for r in rows]}


@router.get("/cases/{case_id}")
def get_case(case_id: str, request: Request):
    with db_conn() as conn:
        actor = actor_for_request(conn, request, "caller", "tracking", "dispatcher")
        case_row = pick_case_row(conn, case_id, actor)
        return _build_case_view(conn, case_row, actor)


def _prepare_approve(conn: sqlite3.Connection, case_row: sqlite3.Row, data: dict) -> tuple[str, str, int | None, str | None, int | None, str, dict | None]:
    if case_row["linked_to"] is not None:
        raise HTTPException(409, "Approve units on the primary linked case instead.")
    if case_row["status"] in ("closed", "referred"):
        raise HTTPException(409, "Reopen the case first.")
    if not case_row["pin_confirmed"] or case_row["pin_lon"] is None:
        raise HTTPException(409, "Confirm the caller pin before approval.")

    unit_id = _require_text(data.get("unit_id"))
    capability = _require_text(data.get("capability"))
    unit = conn.execute("SELECT * FROM units WHERE unit_id = ?", (unit_id,)).fetchone()
    if not unit or unit["desk"] != case_row["desk"] or unit["capability"] != capability or unit["state"] != "available":
        raise HTTPException(409, "Unit is ineligible or no longer available.")

    active = conn.execute(
        "SELECT 1 FROM assignments WHERE unit_id = ? AND status NOT IN ('cleared', 'declined') LIMIT 1",
        (unit_id,),
    ).fetchone()
    if active:
        raise HTTPException(409, "Unit is ineligible or no longer available.")

    assessment = get_latest_assessment(conn, case_row["case_id"])
    revision = data.get("revision")
    reason = data.get("reason")
    if revision is None:
        reason = _require_text(reason)
    else:
        if assessment is None or revision != assessment["revision"]:
            raise HTTPException(409, "Review the latest assessment before approval.")
        if capability not in assessment["resources"]:
            reason = _require_text(reason)

    eta, source, route = fetch_route(
        conn,
        [unit["start_lon"], unit["start_lat"]],
        [case_row["pin_lon"], case_row["pin_lat"]],
    )
    return unit_id, capability, revision, reason, eta, source, route


@router.post("/cases/{case_id}/actions")
def case_action(case_id: str, data: dict, request: Request):
    action = _require_text(data.get("action"))
    action_id = _require_text(data.get("action_id"))

    with db_conn() as conn:
        actor = actor_for_request(conn, request, "dispatcher", "caller")
        case_row = pick_case_row(conn, case_id, actor)
        if (action == "set_pin") != (actor["role"] == "caller"):
            raise HTTPException(403, "This action belongs to the other role.")
        if check_idempotency(conn, actor["actor_key"], case_id, action_id, data):
            return _build_case_view(conn, case_row, actor)

        if action == "approve":
            unit_id, capability, revision, reason, eta, source, route = _prepare_approve(conn, case_row, data)
            with immediate_tx(conn):
                case_row = pick_case_row(conn, case_id, actor)
                if check_idempotency(conn, actor["actor_key"], case_id, action_id, data):
                    return _build_case_view(conn, case_row, actor)
                if case_row["status"] in ("closed", "referred") or not case_row["pin_confirmed"] or case_row["linked_to"] is not None:
                    raise HTTPException(409, "Case cannot be assigned in its current state.")

                unit = conn.execute("SELECT * FROM units WHERE unit_id = ?", (unit_id,)).fetchone()
                if not unit or unit["desk"] != case_row["desk"] or unit["capability"] != capability or unit["state"] != "available":
                    raise HTTPException(409, "Unit is ineligible or no longer available.")

                assessment = get_latest_assessment(conn, case_id)
                if revision is not None and (assessment is None or revision != assessment["revision"]):
                    raise HTTPException(409, "Review the latest assessment before approval.")

                assignment_id = "demo-" + uuid4().hex
                receipt = send_assignment(assignment_id, unit_id, case_id)
                hazards = (assessment or {}).get("hazards") or dict.fromkeys(("injury", "fire", "trapped"), "unknown")
                ts = stamp()
                try:
                    conn.execute(
                        """
                        INSERT INTO assignments (
                            assignment_id, case_id, episode, unit_id, capability, status,
                            pin_lon, pin_lat, start_lon, start_lat, eta_seconds, source,
                            route_json, hazards_json, dispatch_receipt_id, updated_at
                        ) VALUES (?, ?, ?, ?, ?, 'assigned', ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                        """,
                        (
                            assignment_id,
                            case_id,
                            case_row["episode"],
                            unit_id,
                            capability,
                            case_row["pin_lon"],
                            case_row["pin_lat"],
                            unit["start_lon"],
                            unit["start_lat"],
                            eta,
                            source,
                            json.dumps(route) if route else None,
                            json.dumps(hazards),
                            receipt["dispatch_receipt_id"],
                            ts,
                        ),
                    )
                except sqlite3.IntegrityError as exc:
                    raise HTTPException(409, "Unit is ineligible or no longer available.") from exc

                conn.execute("UPDATE units SET state = 'assigned' WHERE unit_id = ?", (unit_id,))
                if case_row["status"] not in ("arrived", "en_route"):
                    conn.execute("UPDATE cases SET status = 'assigned' WHERE case_id = ?", (case_id,))

                if not conn.execute("SELECT 1 FROM whatsapp_previews WHERE case_id = ?", (case_id,)).fetchone():
                    track_token, expires_at = issue_session(conn, "tracking", case_id=case_id)
                    wa = whatsapp_tracking(case_id, track_token, expires_at)
                    conn.execute(
                        "INSERT INTO whatsapp_previews (case_id, receipt_id, text, tracking_path, expires_at) VALUES (?, ?, ?, ?, ?)",
                        (case_id, wa["receipt_id"], wa["text"], wa["tracking_path"], wa["expires_at"]),
                    )

                detail = {
                    "assignment_id": assignment_id,
                    "unit_id": unit_id,
                    "capability": capability,
                    "revision": revision,
                    "reason": reason,
                    "dispatch_receipt_id": receipt["dispatch_receipt_id"],
                }
                if assessment and (revision is None or capability not in assessment["resources"]):
                    detail["proposed_resources"] = assessment["resources"]
                append_event(conn, case_id, "approved", "dispatcher", detail, at=ts)
                record_idempotency(conn, actor["actor_key"], case_id, action_id, data)
            return _build_case_view(conn, pick_case_row(conn, case_id, actor), actor)

        with immediate_tx(conn):
            case_row = pick_case_row(conn, case_id, actor)
            if check_idempotency(conn, actor["actor_key"], case_id, action_id, data):
                return _build_case_view(conn, case_row, actor)

            status = case_row["status"]
            if status in ("closed", "referred") and action != "reopen":
                raise HTTPException(409, "Reopen the case first.")

            if action == "set_pin":
                has_assignments = conn.execute("SELECT 1 FROM assignments WHERE case_id = ? LIMIT 1", (case_id,)).fetchone()
                if has_assignments:
                    raise HTTPException(409, "The pin is locked after assignment.")
                if data.get("pin") is None:
                    raise HTTPException(422, "Supply [longitude, latitude].")
                pin = _parse_point(data.get("pin"))
                if "witness_pin" in data:
                    witness = _parse_point(data["witness_pin"])
                    conn.execute(
                        "UPDATE cases SET pin_lon = ?, pin_lat = ?, pin_confirmed = 0, witness_lon = ?, witness_lat = ? WHERE case_id = ?",
                        (pin[0], pin[1], witness[0] if witness else None, witness[1] if witness else None, case_id),
                    )
                else:
                    conn.execute(
                        "UPDATE cases SET pin_lon = ?, pin_lat = ?, pin_confirmed = 0 WHERE case_id = ?",
                        (pin[0], pin[1], case_id),
                    )
            elif action == "open_review":
                if status == "received":
                    conn.execute("UPDATE cases SET status = 'under_review' WHERE case_id = ?", (case_id,))
            elif action == "confirm_pin":
                if case_row["pin_lon"] is None:
                    raise HTTPException(409, "Wait for the caller to place a pin.")
                new_status = "under_review" if status == "received" else status
                conn.execute("UPDATE cases SET pin_confirmed = 1, status = ? WHERE case_id = ?", (new_status, case_id))
            elif action == "review_new_info":
                turns = get_turns(conn, case_id)
                latest = get_latest_assessment(conn, case_id)
                next_rev = 1 + (latest["revision"] if latest else 0)
                result = assess_turns(turns, next_rev)
                if result is not None:
                    save_assessment(conn, case_id, result)
            elif action == "request_reconnect":
                conn.execute("UPDATE cases SET reconnect_requested = 1 WHERE case_id = ?", (case_id,))
            elif action == "link_case":
                witness_case_id = _require_text(data.get("witness_case_id"))
                if case_row["linked_to"] is not None or witness_case_id == case_id:
                    raise HTTPException(409, "Cannot link onto a secondary case or self.")
                witness_row = pick_case_row(conn, witness_case_id, actor)
                if witness_row["linked_to"] is not None:
                    raise HTTPException(409, "Witness report is already linked.")
                if conn.execute("SELECT 1 FROM assignments WHERE case_id = ? LIMIT 1", (witness_case_id,)).fetchone():
                    raise HTTPException(409, "Cannot auto-merge a case with existing assignments.")
                conn.execute("UPDATE cases SET linked_to = ? WHERE case_id = ?", (case_id, witness_case_id))
                max_seq = int(
                    conn.execute("SELECT COALESCE(MAX(seq), 0) FROM turns WHERE case_id = ?", (case_id,)).fetchone()[0]
                )
                for wt in get_turns(conn, witness_case_id):
                    if wt["role"] == "caller":
                        max_seq += 1
                        conn.execute(
                            "INSERT INTO turns (case_id, seq, role, source, text, start_ms, end_ms, created_at) VALUES (?, ?, 'caller', ?, ?, ?, ?, ?)",
                            (case_id, max_seq, wt["source"], wt["text"], wt["start_ms"], wt["end_ms"], stamp()),
                        )
                append_event(conn, witness_case_id, "linked", actor["role"], {"primary_case_id": case_id})
            elif action in ("close", "refer", "reopen"):
                _require_text(data.get("reason"))
                if action == "reopen" and status not in ("closed", "referred"):
                    raise HTTPException(409, "Only a closed or referred case can reopen.")
                outstanding = conn.execute(
                    "SELECT 1 FROM assignments WHERE case_id = ? AND status NOT IN ('cleared', 'declined') LIMIT 1",
                    (case_id,),
                ).fetchone()
                if outstanding:
                    raise HTTPException(409, "Clear the outstanding assignments first.")
                if action == "reopen":
                    conn.execute(
                        "UPDATE cases SET status = 'under_review', episode = episode + 1 WHERE case_id = ?",
                        (case_id,),
                    )
                else:
                    target = "closed" if action == "close" else "referred"
                    conn.execute("UPDATE cases SET status = ? WHERE case_id = ?", (target, case_id))
                    positions.write(("caller", case_id), None)
            else:
                raise HTTPException(422, "Unknown case action.")

            event_detail = {"reason": data.get("reason")}
            if action == "link_case":
                event_detail["witness_case_id"] = data.get("witness_case_id")
            append_event(conn, case_id, action, actor["role"], event_detail)
            record_idempotency(conn, actor["actor_key"], case_id, action_id, data)
            updated = pick_case_row(conn, case_id, actor)
        return _build_case_view(conn, updated, actor)


@router.get("/crew/assignments")
def crew_inbox(request: Request):
    with db_conn() as conn:
        actor = actor_for_request(conn, request, "crew")
        rows = conn.execute(
            "SELECT * FROM assignments WHERE unit_id = ? ORDER BY rowid ASC",
            (actor["unit_id"],),
        ).fetchall()
        return {"assignments": [_assignment_view(r, live=True) for r in rows]}


@router.post("/crew/assignments/{assignment_id}/actions")
def crew_action(assignment_id: str, data: dict, request: Request):
    action = _require_text(data.get("action"))
    action_id = _require_text(data.get("action_id"))
    transitions = {
        "acknowledge": ("assigned", "acknowledged"),
        "decline": ("assigned", "declined"),
        "depart": ("acknowledged", "en_route"),
        "arrive": ("en_route", "arrived"),
        "clear": ("arrived", "cleared"),
    }
    if action not in transitions:
        raise HTTPException(422, "Unknown crew action.")

    with db_conn() as conn:
        actor = actor_for_request(conn, request, "crew")
        with immediate_tx(conn):
            row = conn.execute("SELECT * FROM assignments WHERE assignment_id = ?", (assignment_id,)).fetchone()
            if not row or row["unit_id"] != actor["unit_id"]:
                raise HTTPException(403, "Assignment belongs to another crew.")
            if check_idempotency(conn, actor["actor_key"], assignment_id, action_id, data):
                return format_assignment(row, include_private=True)

            before, after = transitions[action]
            if row["status"] != before:
                raise HTTPException(409, "This crew status transition is unavailable.")

            ts = stamp()
            conn.execute(
                "UPDATE assignments SET status = ?, updated_at = ? WHERE assignment_id = ?",
                (after, ts, assignment_id),
            )
            if action == "decline":
                conn.execute("UPDATE units SET state = 'busy' WHERE unit_id = ?", (row["unit_id"],))
            elif action == "clear":
                conn.execute("UPDATE units SET state = 'available' WHERE unit_id = ?", (row["unit_id"],))
            if action in ("decline", "clear"):
                positions.write(("crew", assignment_id), None)

            recompute_case_status_for_episode(conn, row["case_id"], row["episode"])
            append_event(conn, row["case_id"], after, "crew", {"assignment_id": assignment_id}, at=ts)
            record_idempotency(conn, actor["actor_key"], assignment_id, action_id, data)
            updated = conn.execute("SELECT * FROM assignments WHERE assignment_id = ?", (assignment_id,)).fetchone()
        return format_assignment(updated, include_private=True)


@router.websocket("/voice")
async def voice(ws: WebSocket):
    await handle_voice(ws)

"""SQLite persistence, WAL transactions, and scoped sessions for Imdad."""

from __future__ import annotations

import base64
import hmac
import json
import os
import sqlite3
from contextlib import contextmanager, nullcontext
from datetime import datetime, timedelta, timezone
from hashlib import sha256
from pathlib import Path
from secrets import token_urlsafe
from uuid import uuid4

from fastapi import HTTPException, Request

from backend.config import load_env_once
from location_support import location_suggestion

DEFAULT_DB_PATH = Path(__file__).resolve().parents[1] / "imdad.sqlite3"
DESKS = {"rawalpindi", "islamabad"}

SEED_UNITS = [
    ("RWP-A1", "rawalpindi", "ambulance", 73.0670, 33.6247, "available"),
    ("RWP-A2", "rawalpindi", "ambulance", 73.0755, 33.6420, "available"),
    ("RWP-A3", "rawalpindi", "ambulance", 73.0830, 33.6580, "busy"),
    ("RWP-F1", "rawalpindi", "fire", 73.0685, 33.6260, "available"),
    ("RWP-R1", "rawalpindi", "rescue", 73.0700, 33.6275, "available"),
    ("ISB-A1", "islamabad", "ambulance", 73.0695, 33.6991, "available"),
    ("ISB-A2", "islamabad", "ambulance", 73.0735, 33.7045, "available"),
    ("ISB-A3", "islamabad", "ambulance", 73.0760, 33.7080, "busy"),
    ("ISB-F1", "islamabad", "fire", 73.0705, 33.7002, "available"),
    ("ISB-R1", "islamabad", "rescue", 73.0715, 33.7012, "available"),
]

DEFAULT_DISPATCHERS = {
    "rawalpindi": "rawalpindi",
    "rwp-op1": "rawalpindi",
    "rwp-op2": "rawalpindi",
    "islamabad": "islamabad",
    "isb-op1": "islamabad",
    "isb-op2": "islamabad",
}

SCHEMA_SQL = """
CREATE TABLE IF NOT EXISTS units (
    unit_id TEXT PRIMARY KEY,
    desk TEXT NOT NULL,
    capability TEXT NOT NULL,
    start_lon REAL NOT NULL,
    start_lat REAL NOT NULL,
    state TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS unit_names (
    unit_id TEXT PRIMARY KEY,
    name TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS sessions (
    token_hash TEXT PRIMARY KEY,
    role TEXT NOT NULL,
    desk TEXT,
    unit_id TEXT,
    case_id TEXT,
    actor_key TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS cases (
    case_id TEXT PRIMARY KEY,
    desk TEXT NOT NULL,
    status TEXT NOT NULL,
    episode INTEGER NOT NULL DEFAULT 1,
    created_at TEXT NOT NULL,
    updated_at TEXT NOT NULL,
    pin_lon REAL,
    pin_lat REAL,
    pin_confirmed INTEGER NOT NULL DEFAULT 0,
    witness_lon REAL,
    witness_lat REAL,
    reconnect_requested INTEGER NOT NULL DEFAULT 0,
    linked_to TEXT
);

CREATE TABLE IF NOT EXISTS turns (
    case_id TEXT NOT NULL,
    seq INTEGER NOT NULL,
    role TEXT NOT NULL,
    source TEXT NOT NULL,
    text TEXT NOT NULL,
    start_ms INTEGER,
    end_ms INTEGER,
    created_at TEXT NOT NULL,
    PRIMARY KEY (case_id, seq)
);

CREATE TABLE IF NOT EXISTS assessments (
    case_id TEXT NOT NULL,
    revision INTEGER NOT NULL,
    through_seq INTEGER NOT NULL,
    payload_json TEXT NOT NULL,
    created_at TEXT NOT NULL,
    PRIMARY KEY (case_id, revision)
);

CREATE TABLE IF NOT EXISTS assignments (
    assignment_id TEXT PRIMARY KEY,
    case_id TEXT NOT NULL,
    episode INTEGER NOT NULL,
    unit_id TEXT NOT NULL,
    capability TEXT NOT NULL,
    status TEXT NOT NULL,
    pin_lon REAL NOT NULL,
    pin_lat REAL NOT NULL,
    start_lon REAL NOT NULL,
    start_lat REAL NOT NULL,
    eta_seconds INTEGER,
    source TEXT NOT NULL,
    route_json TEXT,
    hazards_json TEXT NOT NULL,
    dispatch_receipt_id TEXT NOT NULL,
    updated_at TEXT NOT NULL
);

CREATE UNIQUE INDEX IF NOT EXISTS idx_active_assignment_unit
    ON assignments(unit_id)
    WHERE status NOT IN ('cleared', 'declined');

CREATE TABLE IF NOT EXISTS whatsapp_previews (
    case_id TEXT PRIMARY KEY,
    receipt_id TEXT NOT NULL,
    text TEXT NOT NULL,
    tracking_path TEXT NOT NULL,
    expires_at TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS events (
    id INTEGER PRIMARY KEY AUTOINCREMENT,
    case_id TEXT NOT NULL,
    type TEXT NOT NULL,
    at TEXT NOT NULL,
    actor TEXT NOT NULL,
    detail_json TEXT NOT NULL
);

CREATE TABLE IF NOT EXISTS case_media (
    case_id TEXT NOT NULL,
    kind TEXT NOT NULL,
    media_id TEXT NOT NULL,
    content BLOB NOT NULL,
    PRIMARY KEY (case_id, kind, media_id)
);

CREATE TABLE IF NOT EXISTS readbacks (
    case_id TEXT NOT NULL,
    readback_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    PRIMARY KEY (case_id, readback_id)
);

CREATE TABLE IF NOT EXISTS actions_log (
    actor_key TEXT NOT NULL,
    resource_id TEXT NOT NULL,
    action_id TEXT NOT NULL,
    payload_json TEXT NOT NULL,
    PRIMARY KEY (actor_key, resource_id, action_id)
);

CREATE TABLE IF NOT EXISTS route_cache (
    start_lon REAL NOT NULL,
    start_lat REAL NOT NULL,
    dest_lon REAL NOT NULL,
    dest_lat REAL NOT NULL,
    eta_seconds INTEGER,
    route_json TEXT,
    source TEXT NOT NULL,
    cached_date TEXT NOT NULL,
    PRIMARY KEY (start_lon, start_lat, dest_lon, dest_lat)
);
"""

_INITIALIZED_PATHS: set[Path] = set()


def get_db_path(db_path: str | Path | None = None) -> Path:
    load_env_once()
    raw = db_path if db_path is not None else os.getenv("IMDAD_DB_PATH")
    current = Path(raw).resolve() if raw else DEFAULT_DB_PATH
    legacy = current.with_name("nida_grid.sqlite3")
    return legacy if current.name == "imdad.sqlite3" and legacy.is_file() and not current.exists() else current


def now_utc() -> datetime:
    return datetime.now(timezone.utc)


def stamp(dt: datetime | None = None) -> str:
    return (dt or now_utc()).isoformat()


def hash_token(token: str) -> str:
    return sha256(token.encode("utf-8")).hexdigest()


def get_passcode() -> str:
    load_env_once()
    return os.getenv("IMDAD_PASSCODE", "imdad")


def get_session_ttl_seconds() -> int:
    load_env_once()
    return int(os.getenv("IMDAD_SESSION_TTL_SECONDS", "86400"))


def _token_secret() -> bytes:
    load_env_once()
    secret = os.getenv("IMDAD_TOKEN_SECRET", "").strip()
    return (secret or f"imdad-v1:{get_passcode()}").encode("utf-8")


def _sign_staff_token(role: str, desk: str | None, unit_id: str | None, expires_ts: int) -> str:
    payload = {"r": role, "d": desk, "u": unit_id, "x": expires_ts, "n": token_urlsafe(9)}
    raw = json.dumps(payload, separators=(",", ":"), sort_keys=True).encode("utf-8")
    b64 = base64.urlsafe_b64encode(raw).decode("ascii").rstrip("=")
    sig = hmac.new(_token_secret(), b64.encode("ascii"), "sha256").digest()
    sig_b64 = base64.urlsafe_b64encode(sig).decode("ascii").rstrip("=")
    return f"imdad.{b64}.{sig_b64}"


def _verify_staff_token(token: str) -> dict | None:
    if not token.startswith("imdad."):
        return None
    parts = token.split(".")
    if len(parts) != 3:
        return None
    _, b64, sig_b64 = parts
    try:
        expected = base64.urlsafe_b64encode(
            hmac.new(_token_secret(), b64.encode("ascii"), "sha256").digest()
        ).decode("ascii").rstrip("=")
        if not hmac.compare_digest(sig_b64, expected):
            return None
        padded = b64 + "=" * (-len(b64) % 4)
        payload = json.loads(base64.urlsafe_b64decode(padded.encode("ascii")).decode("utf-8"))
    except (ValueError, TypeError, UnicodeDecodeError):
        return None
    if payload.get("r") not in ("dispatcher", "crew"):
        return None
    return payload


def get_dispatchers() -> dict[str, str]:
    raw = os.getenv("IMDAD_DISPATCHERS_JSON")
    if not raw:
        return DEFAULT_DISPATCHERS
    parsed = json.loads(raw)
    return {str(k): str(v) for k, v in parsed.items() if v in DESKS}


def _open_connection(path: Path) -> sqlite3.Connection:
    path.parent.mkdir(parents=True, exist_ok=True)
    conn = sqlite3.connect(str(path), timeout=10.0, isolation_level=None, check_same_thread=False)
    conn.row_factory = sqlite3.Row
    conn.execute("PRAGMA foreign_keys = ON")
    conn.execute("PRAGMA busy_timeout = 5000")
    return conn


def init_db(db_path: str | Path | None = None, force: bool = False) -> Path:
    path = get_db_path(db_path)
    if not force and path in _INITIALIZED_PATHS and path.exists():
        return path
    conn = _open_connection(path)
    try:
        conn.execute("PRAGMA journal_mode = WAL")
        conn.executescript(SCHEMA_SQL)
        cols = {r["name"] for r in conn.execute("PRAGMA table_info(cases)").fetchall()}
        if "linked_to" not in cols:
            conn.execute("ALTER TABLE cases ADD COLUMN linked_to TEXT")
        conn.executemany(
            "INSERT OR IGNORE INTO units (unit_id, desk, capability, start_lon, start_lat, state) VALUES (?, ?, ?, ?, ?, ?)",
            SEED_UNITS,
        )
    finally:
        conn.close()
    _INITIALIZED_PATHS.add(path)
    return path


@contextmanager
def db_conn(db_path: str | Path | None = None):
    path = init_db(db_path)
    conn = _open_connection(path)
    try:
        yield conn
    finally:
        conn.close()


@contextmanager
def immediate_tx(conn: sqlite3.Connection):
    conn.execute("BEGIN IMMEDIATE")
    try:
        yield
    except Exception:
        conn.execute("ROLLBACK")
        raise
    else:
        conn.execute("COMMIT")


def issue_session(
    conn: sqlite3.Connection,
    role: str,
    desk: str | None = None,
    unit_id: str | None = None,
    case_id: str | None = None,
    ttl_seconds: int | None = None,
) -> tuple[str, str]:
    """Create and persist a scoped bearer token; returns (token, expires_at)."""
    ttl = ttl_seconds if ttl_seconds is not None else get_session_ttl_seconds()
    expires_dt = now_utc() + timedelta(seconds=ttl)
    if role in ("dispatcher", "crew"):
        token = _sign_staff_token(role, desk, unit_id, int(expires_dt.timestamp()))
    else:
        token = token_urlsafe(24)
    th = hash_token(token)
    expires_at = stamp(expires_dt)
    actor_key = f"{role}:{th[:16]}"
    conn.execute(
        "INSERT INTO sessions (token_hash, role, desk, unit_id, case_id, actor_key, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
        (th, role, desk, unit_id, case_id, actor_key, expires_at),
    )
    return token, expires_at


def identity_from_token(conn: sqlite3.Connection, token: str, *roles: str) -> dict:
    if not token:
        raise HTTPException(401, "Session expired or missing.")
    th = hash_token(token)
    row = conn.execute("SELECT * FROM sessions WHERE token_hash = ?", (th,)).fetchone()
    if not row and token.startswith("imdad."):
        payload = _verify_staff_token(token)
        if payload and int(payload.get("x", 0)) > now_utc().timestamp():
            exp_ts = stamp(datetime.fromtimestamp(int(payload["x"]), timezone.utc))
            actor_key = f"{payload['r']}:{th[:16]}"
            try:
                conn.execute(
                    "INSERT OR IGNORE INTO sessions (token_hash, role, desk, unit_id, case_id, actor_key, expires_at) VALUES (?, ?, ?, ?, ?, ?, ?)",
                    (th, payload["r"], payload.get("d"), payload.get("u"), None, actor_key, exp_ts),
                )
            except sqlite3.OperationalError:
                pass
            row = conn.execute("SELECT * FROM sessions WHERE token_hash = ?", (th,)).fetchone()
    if not row:
        raise HTTPException(401, "Session expired or missing.")
    exp_dt = datetime.fromisoformat(row["expires_at"])
    now = now_utc()
    if exp_dt <= now:
        raise HTTPException(401, "Session expired or missing.")
    ttl = get_session_ttl_seconds()
    if ttl > 60 and (exp_dt - now).total_seconds() < ttl * 0.5:
        new_exp = stamp(now + timedelta(seconds=ttl))
        try:
            conn.execute("UPDATE sessions SET expires_at = ? WHERE token_hash = ?", (new_exp, th))
            row = conn.execute("SELECT * FROM sessions WHERE token_hash = ?", (th,)).fetchone()
        except sqlite3.OperationalError:
            pass
    if roles and row["role"] not in roles:
        raise HTTPException(403, "This role cannot take that action.")
    return dict(row)


def actor_for_request(conn: sqlite3.Connection, request: Request, *roles: str) -> dict:
    bearer = request.headers.get("authorization", "")
    token = bearer.removeprefix("Bearer ") if bearer.startswith("Bearer ") else ""
    return identity_from_token(conn, token, *roles)


def pick_case_row(conn: sqlite3.Connection, case_id: str, actor: dict) -> sqlite3.Row:
    case = conn.execute("SELECT * FROM cases WHERE case_id = ?", (case_id,)).fetchone()
    if actor["role"] == "dispatcher":
        if case and case["desk"] != actor["desk"]:
            raise HTTPException(403, "Case belongs to another desk.")
    elif actor["case_id"] != case_id:
        raise HTTPException(403, "Link belongs to another case.")
    if not case:
        raise HTTPException(404, "Case unavailable.")
    return case


def append_event(conn: sqlite3.Connection, case_id: str, event_type: str, actor: str, detail: dict | None = None, at: str | None = None) -> str:
    ts = at or stamp()
    conn.execute("UPDATE cases SET updated_at = ? WHERE case_id = ?", (ts, case_id))
    conn.execute(
        "INSERT INTO events (case_id, type, at, actor, detail_json) VALUES (?, ?, ?, ?, ?)",
        (case_id, event_type, ts, actor, json.dumps(detail or {}, ensure_ascii=False)),
    )
    return ts


def check_idempotency(conn: sqlite3.Connection, actor_key: str, resource_id: str, action_id: str, payload: dict) -> bool:
    """Return True if exact action was already recorded; raise 409 on payload mismatch."""
    serialized = json.dumps(payload, sort_keys=True, ensure_ascii=False)
    prior = conn.execute(
        "SELECT payload_json FROM actions_log WHERE actor_key = ? AND resource_id = ? AND action_id = ?",
        (actor_key, resource_id, action_id),
    ).fetchone()
    if prior is None:
        return False
    if prior["payload_json"] != serialized:
        raise HTTPException(409, "Action ID already used with a different payload.")
    return True


def record_idempotency(conn: sqlite3.Connection, actor_key: str, resource_id: str, action_id: str, payload: dict) -> None:
    serialized = json.dumps(payload, sort_keys=True, ensure_ascii=False)
    conn.execute(
        "INSERT OR IGNORE INTO actions_log (actor_key, resource_id, action_id, payload_json) VALUES (?, ?, ?, ?)",
        (actor_key, resource_id, action_id, serialized),
    )


def get_turns(conn: sqlite3.Connection, case_id: str) -> list[dict]:
    rows = conn.execute(
        "SELECT seq, role, source, text, start_ms, end_ms FROM turns WHERE case_id = ? ORDER BY seq ASC",
        (case_id,),
    ).fetchall()
    return [dict(r) for r in rows]


def get_latest_assessment(conn: sqlite3.Connection, case_id: str) -> dict | None:
    row = conn.execute(
        "SELECT payload_json FROM assessments WHERE case_id = ? ORDER BY revision DESC LIMIT 1",
        (case_id,),
    ).fetchone()
    return json.loads(row["payload_json"]) if row else None


def save_assessment(conn: sqlite3.Connection, case_id: str, assessment: dict) -> None:
    conn.execute(
        "INSERT INTO assessments (case_id, revision, through_seq, payload_json, created_at) VALUES (?, ?, ?, ?, ?)",
        (case_id, assessment["revision"], assessment["through_seq"], json.dumps(assessment, ensure_ascii=False), stamp()),
    )
    append_event(conn, case_id, "assessment", "system", {"revision": assessment["revision"]})


def add_turn_tx(
    conn: sqlite3.Connection,
    case_id: str,
    role: str,
    source: str,
    text: str,
    start_ms: int | None = None,
    end_ms: int | None = None,
    assess_fn=None,
    recorded_note: bool = False,
    recording_id: str | None = None,
    transaction: bool = True,
) -> dict:
    """Append a final turn atomically and run one auto-assessment on the first final caller turn."""
    with (immediate_tx(conn) if transaction else nullcontext()):
        row = conn.execute("SELECT COALESCE(MAX(seq), 0) AS max_seq FROM turns WHERE case_id = ?", (case_id,)).fetchone()
        seq = int(row["max_seq"]) + 1
        now_ts = stamp()
        conn.execute(
            "INSERT INTO turns (case_id, seq, role, source, text, start_ms, end_ms, created_at) VALUES (?, ?, ?, ?, ?, ?, ?, ?)",
            (case_id, seq, role, source, text, start_ms, end_ms, now_ts),
        )
        turn = {"seq": seq, "role": role, "source": source, "text": text, "start_ms": start_ms, "end_ms": end_ms}
        detail = {"seq": seq}
        if recorded_note:
            detail["recorded_note"] = True
            if recording_id:
                detail["recording_id"] = recording_id
        append_event(conn, case_id, "final_turn", role, detail, at=now_ts)

        if role == "caller" and source in ("voice", "text"):
            case = conn.execute("SELECT desk, pin_lon, pin_confirmed, status, linked_to FROM cases WHERE case_id = ?",
                                (case_id,)).fetchone()
            if case and not case["pin_confirmed"] and case["linked_to"] is None and case["status"] in ("received", "under_review"):
                prior = conn.execute(
                    """SELECT type FROM events WHERE case_id = ? AND type IN ('scene_suggested','set_pin')
                    ORDER BY id DESC LIMIT 1""", (case_id,),
                ).fetchone()
                if case["pin_lon"] is None or prior and prior["type"] == "scene_suggested":
                    location = location_suggestion(text, case["desk"])
                    if location:
                        point = location["point"] or (None, None)
                        conn.execute("UPDATE cases SET pin_lon = ?, pin_lat = ? WHERE case_id = ?", (*point, case_id))
                        append_event(conn, case_id, "scene_suggested", "system", location)

    if role == "caller" and assess_fn is not None:
        assess_first_turn(conn, case_id, assess_fn)
    return turn


def assess_first_turn(conn, case_id, assess_fn):
    if get_latest_assessment(conn, case_id) is not None:
        return
    # Inference can take seconds. Do not hold SQLite's write lock while waiting for it.
    result = assess_fn(get_turns(conn, case_id), 1)
    if result is not None:
        with immediate_tx(conn):
            if get_latest_assessment(conn, case_id) is None:
                save_assessment(conn, case_id, result)


def format_assignment(row: sqlite3.Row, include_private: bool = True) -> dict:
    item = {
        "assignment_id": row["assignment_id"],
        "case_id": row["case_id"],
        "unit_id": row["unit_id"],
        "capability": row["capability"],
        "status": row["status"],
        "pin": [row["pin_lon"], row["pin_lat"]],
        "start": [row["start_lon"], row["start_lat"]],
        "eta_seconds": row["eta_seconds"],
        "source": row["source"],
        "route": json.loads(row["route_json"]) if row["route_json"] else None,
        "updated_at": row["updated_at"],
    }
    if include_private:
        item["hazards"] = json.loads(row["hazards_json"])
        item["dispatch_receipt_id"] = row["dispatch_receipt_id"]
    return item


def recompute_case_status_for_episode(conn: sqlite3.Connection, case_id: str, episode: int) -> str:
    rows = conn.execute(
        "SELECT status FROM assignments WHERE case_id = ? AND episode = ?",
        (case_id, episode),
    ).fetchall()
    reached = {r["status"] for r in rows}
    if "arrived" in reached or "cleared" in reached:
        new_status = "arrived"
    elif "en_route" in reached:
        new_status = "en_route"
    elif reached & {"assigned", "acknowledged"}:
        new_status = "assigned"
    else:
        new_status = "under_review"
    conn.execute("UPDATE cases SET status = ? WHERE case_id = ?", (new_status, case_id))
    return new_status


def new_case_id() -> str:
    return "IMD-" + uuid4().hex[:12]

"""Offline Python facts bridge reading synthetic JSONL turns and emitting simulation events."""

from __future__ import annotations

import argparse
import json
import sys
import time
from pathlib import Path
from urllib.error import HTTPError, URLError
from urllib.parse import urlparse
from urllib.request import Request, urlopen

from backend.assess import _extract_deterministic, _normalize_facts

FIXTURES_DIR = Path(__file__).resolve().parent / "fixtures"
LOOPBACK_HOSTS = {"127.0.0.1", "localhost", "::1"}
ALLOWED_WIRE_EVIDENCE = {
    "tags.crash",
    "tags.medical",
    "tags.fire",
    "tags.other",
    "hazards.injury",
    "hazards.fire",
    "hazards.trapped",
    "affected",
    "place_text",
    "action",
}


def validate_loopback_base(base_url: str) -> str:
    """Restrict HTTP destinations strictly to loopback addresses."""
    parsed = urlparse(base_url)
    if parsed.scheme != "http" or parsed.hostname not in LOOPBACK_HOSTS:
        raise ValueError(f"Bridge destination must be loopback HTTP (127.0.0.1/localhost/::1), got: {base_url}")
    return base_url.rstrip("/")


def normalize_bridge_facts(raw: dict, caller_turns: list[dict]) -> tuple[dict, list[str]]:
    """Normalize extracted facts using backend._normalize_facts plus strict SE314 bridge constraints."""
    norm = _normalize_facts(raw, caller_turns)
    diagnostics: list[str] = []

    tags = list(norm["tags"])
    hazards = dict(norm["hazards"])
    ev_fields = sorted(f for f in norm["ev_fields"] if f in ALLOWED_WIRE_EVIDENCE)
    ev_set = set(ev_fields)

    # Derived fire tag when fire is reported with evidence
    if hazards.get("fire") == "reported" and "fire" not in tags and "hazards.fire" in ev_set:
        tags.append("fire")

    place_text = norm["place_text"]
    if place_text is not None and (not place_text.strip() or len(place_text) > 256):
        diagnostics.append("PLACE_TEXT_OUT_OF_BOUNDS")
        place_text = None

    raw_affected = raw.get("affected")
    affected = norm["affected"]
    if type(raw_affected) is not int or raw_affected < 0 or raw_affected > 1_000_000 or "affected" not in ev_set:
        if affected is not None:
            diagnostics.append("AFFECTED_REJECTED_BY_BRIDGE")
        affected = None

    flags: list[str] = []
    if norm["fire_tag_suppressed"]:
        flags.append("fire_tag_suppressed")

    has_action_ev = "action" in ev_set
    ref = norm["explicit_referral"] is True and has_action_ev
    non_em = norm["explicit_non_emergency"] is True and has_action_ev
    if ref:
        flags.append("explicit_referral")
    if non_em:
        flags.append("explicit_non_emergency")
    if ref and non_em:
        diagnostics.append("CONFLICT_EXPLICIT_FLAGS: referral takes precedence over non_emergency")

    return (
        {
            "tags": tags,
            "hazards": hazards,
            "affected": affected,
            "placeText": place_text,
            "evidenceFields": ev_fields,
            "flags": flags,
        },
        diagnostics,
    )


def _read_jsonl(path: Path) -> list[dict]:
    records: list[dict] = []
    for line_no, raw_line in enumerate(path.read_text(encoding="utf-8").splitlines(), start=1):
        stripped = raw_line.strip()
        if not stripped:
            continue
        obj = json.loads(stripped)
        if not isinstance(obj, dict):
            raise ValueError(f"Line {line_no} must be a JSON object")
        records.append(obj)
    if not records:
        raise ValueError(f"Empty JSONL file: {path}")
    return records


def build_scenario_events(scenario: str, run_id: str = "demo1", input_path: str | None = None) -> list[dict]:
    """Build ordered simulation event envelopes from a scenario fixture or custom JSONL."""
    if input_path:
        path = Path(input_path)
    elif scenario == "urdu":
        path = FIXTURES_DIR / "urdu.jsonl"
    elif scenario == "failover":
        path = FIXTURES_DIR / "failover.jsonl"
    else:
        raise ValueError(f"Unknown scenario: {scenario}")

    records = _read_jsonl(path)
    case_turns: dict[str, list[dict]] = {}
    case_revisions: dict[str, int] = {}
    events: list[dict] = []

    for idx, rec in enumerate(records, start=1):
        kind = rec.get("kind", "turn")
        event_id = rec.get("eventId") or f"py-{scenario}-{idx}"

        if kind == "turn":
            case_id = rec.get("caseId")
            seq = rec.get("seq")
            role = rec.get("role", "caller")
            final = rec.get("final")
            text = rec.get("text")
            if not isinstance(case_id, str) or not case_id:
                raise ValueError(f"Record {idx} missing caseId")
            if final is not True:
                raise ValueError(f"Record {idx} rejected: nonfinal turn")
            if role != "caller":
                raise ValueError(f"Record {idx} rejected: role must be 'caller'")
            if type(seq) is not int or seq <= 0:
                raise ValueError(f"Record {idx} rejected: seq must be positive int")
            if not isinstance(text, str) or not text.strip():
                raise ValueError(f"Record {idx} rejected: text must be nonblank")

            history = case_turns.setdefault(case_id, [])
            if history and seq <= history[-1]["seq"]:
                raise ValueError(f"Record {idx} rejected: duplicate or non-increasing seq {seq}")

            history.append({"seq": seq, "role": "caller", "text": text})
            rev = case_revisions.get(case_id, 0) + 1
            case_revisions[case_id] = rev

            det_raw = _extract_deterministic(history)
            facts_data, _ = normalize_bridge_facts(det_raw, history)
            events.append(
                {
                    "runId": run_id,
                    "eventId": event_id,
                    "type": "facts",
                    "caseId": case_id,
                    "revision": rev,
                    "data": facts_data,
                }
            )
        elif kind == "pin":
            events.append(
                {
                    "runId": run_id,
                    "eventId": event_id,
                    "type": "pin",
                    "caseId": rec["caseId"],
                    "data": {
                        "zoneId": rec["zoneId"],
                        "lon": rec["lon"],
                        "lat": rec["lat"],
                        "confirmed": bool(rec["confirmed"]),
                    },
                }
            )
        elif kind == "availability":
            events.append(
                {
                    "runId": run_id,
                    "eventId": event_id,
                    "type": "availability",
                    "data": {
                        "unitId": rec["unitId"],
                        "serviceable": bool(rec["serviceable"]),
                    },
                }
            )
        elif kind == "close":
            events.append(
                {
                    "runId": run_id,
                    "eventId": event_id,
                    "type": "close",
                    "caseId": rec["caseId"],
                    "data": {"reason": rec["reason"]},
                }
            )
        else:
            raise ValueError(f"Unsupported JSONL record kind: {kind}")

    return events


def post_event_with_retries(base_url: str, event: dict, timeout: float = 3.0, max_retries: int = 3) -> dict:
    """POST one event to /sim/v1/events with bounded retries (max 3) on transient 5xx/network errors."""
    base = validate_loopback_base(base_url)
    body = json.dumps(event, ensure_ascii=False).encode("utf-8")
    req = Request(
        f"{base}/sim/v1/events",
        data=body,
        headers={
            "Content-Type": "application/json; charset=utf-8",
            "X-Imdad-Simulation": "1",
        },
        method="POST",
    )

    attempt = 0
    while True:
        attempt += 1
        try:
            with urlopen(req, timeout=timeout) as resp:
                return json.loads(resp.read().decode("utf-8"))
        except HTTPError as err:
            err_body = err.read().decode("utf-8", errors="replace")
            if 400 <= err.code < 500:
                raise RuntimeError(f"Client error {err.code} for event {event['eventId']}: {err_body}") from err
            if attempt > max_retries:
                raise RuntimeError(f"Server error {err.code} after {max_retries} retries: {err_body}") from err
        except (URLError, TimeoutError, OSError) as exc:
            if attempt > max_retries:
                raise RuntimeError(f"Transport failure after {max_retries} retries: {exc}") from exc
        time.sleep(0.05 * attempt)


def main(argv: list[str] | None = None) -> int:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--scenario", default="urdu", choices=("urdu", "failover", "custom"))
    parser.add_argument("--input", help="Custom JSONL file path when --scenario custom")
    parser.add_argument("--base", default="http://127.0.0.1:8314", help="Loopback simulator base URL")
    parser.add_argument("--run-id", default="demo1")
    parser.add_argument("--interval", type=float, default=1.0, help="Delay in seconds between failover events")
    parser.add_argument("--dry-run", action="store_true", help="Emit normalized event JSONL to stdout without HTTP calls")
    args = parser.parse_args(argv)

    if not args.dry_run:
        validate_loopback_base(args.base)

    events = build_scenario_events(args.scenario, run_id=args.run_id, input_path=args.input)
    if args.dry_run:
        for ev in events:
            print(json.dumps(ev, ensure_ascii=False))
        return 0

    for idx, ev in enumerate(events):
        if idx > 0 and args.scenario == "failover" and args.interval > 0:
            time.sleep(args.interval)
        receipt = post_event_with_retries(args.base, ev)
        print(json.dumps(receipt, ensure_ascii=False))
    return 0


if __name__ == "__main__":
    raise SystemExit(main())

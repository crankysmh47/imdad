"""Labelled simulated partner integrations (F59-F66)."""

from __future__ import annotations

from urllib.parse import urlencode


def incoming_call(case_id: str) -> dict:
    """F60: Mock incoming-call event linked to an in-app browser case."""
    return {"simulated": True, "feature": "F60", "call_receipt_id": f"demo-call-{case_id}"}


def fleet_lookup(desk: str, units: list[dict]) -> dict:
    """F61: Mock fleet roster response for a desk."""
    return {"simulated": True, "feature": "F61", "receipt_id": f"demo-fleet-{desk}", "desk": desk, "units": units}


def send_assignment(assignment_id: str, unit_id: str, case_id: str) -> dict:
    """F62: Simulated dispatch receipt generated after human approval."""
    return {
        "simulated": True,
        "feature": "F62",
        "dispatch_receipt_id": f"demo-dispatch-{assignment_id}",
        "unit_id": unit_id,
        "case_id": case_id,
    }


def whatsapp_tracking(case_id: str, tracking_token: str, expires_at: str) -> dict:
    """F64: Simulated WhatsApp tracking preview with scoped expiring link."""
    query = urlencode({"track": tracking_token, "case": case_id})
    return {
        "receipt_id": f"demo-wa-{case_id}",
        "simulated": True,
        "case_id": case_id,
        "text": f"Demo case {case_id}. A unit has been assigned. View your case for updates.",
        "tracking_path": f"/?{query}#caller",
        "expires_at": expires_at,
    }


def pre_arrival_script(script_id: str = "F59-default") -> dict:
    """F59: Nonclinical pre-arrival sample script."""
    return {
        "feature": "F59",
        "simulated": True,
        "receipt_id": f"demo-script-{script_id}",
        "approved": False,
        "text": "Please keep the call open if you can and stay clear of moving traffic.",
    }


def traffic_condition(segment_id: str = "faizabad-approach") -> dict:
    """F63: Illustrative traffic condition fixture (independent of OSRM ranking)."""
    return {
        "feature": "F63",
        "simulated": True,
        "receipt_id": f"demo-traffic-{segment_id}",
        "segment_id": segment_id,
        "condition": "moderate_congestion",
        "fixture_delay_seconds": 120,
    }


def hospital_availability(hospital_id: str = "demo-rwp-general") -> dict:
    """F65: Fictional receiving hospital status fixture."""
    return {
        "feature": "F65",
        "simulated": True,
        "receipt_id": f"demo-hosp-{hospital_id}",
        "hospital_id": hospital_id,
        "acceptance_state": "illustrative_open",
    }


def mutual_aid(from_desk: str = "rawalpindi", to_desk: str = "islamabad") -> dict:
    """F66: Simulated mutual-aid request/acceptance fixture."""
    return {
        "feature": "F66",
        "simulated": True,
        "receipt_id": f"demo-aid-{from_desk}-{to_desk}",
        "from_desk": from_desk,
        "to_desk": to_desk,
        "status": "accepted_fixture",
    }


def sample_catalog() -> dict:
    """Inspectable catalog covering all eight partner simulations (F59-F66)."""
    return {
        "F59": pre_arrival_script(),
        "F60": incoming_call("IMD-sample"),
        "F61": fleet_lookup("rawalpindi", []),
        "F62": send_assignment("demo-sample", "RWP-A2", "IMD-sample"),
        "F63": traffic_condition(),
        "F64": whatsapp_tracking("IMD-sample", "demo-token", "2026-11-28T00:00:00+00:00"),
        "F65": hospital_availability(),
        "F66": mutual_aid(),
    }

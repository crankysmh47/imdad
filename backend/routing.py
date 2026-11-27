"""OSRM driving-time ranking, route geometry, and dated demonstration cache."""

from __future__ import annotations

import json
import os
import sqlite3
from urllib.request import Request, urlopen

from backend.config import load_env_once

CACHED_ROUTE_DATE = "2026-11-28"

# Pre-seeded real OSRM queries from 2026-11-28 for Twin Cities demonstration endpoints.
# Used ONLY when coordinates match within ~50m and live OSRM is unavailable/offline.
DEMO_ROUTE_CACHE = [
    {
        "start": [73.0670, 33.6247],
        "dest": [73.08694, 33.66444],
        "eta_seconds": 416,
        "route": {
            "type": "LineString",
            "coordinates": [
                [73.066993, 33.624702],
                [73.068045, 33.624319],
                [73.073222, 33.632698],
                [73.08456, 33.661247],
                [73.085324, 33.662742],
                [73.087711, 33.665729],
                [73.08759, 33.666452],
                [73.086571, 33.666682],
                [73.086215, 33.666236],
                [73.087675, 33.663998],
                [73.088457, 33.663415],
                [73.08906, 33.663618],
                [73.088878, 33.664881],
                [73.088097, 33.665167],
                [73.087434, 33.664814],
                [73.086604, 33.663766],
                [73.08684, 33.663091],
                [73.087518, 33.663405],
                [73.087066, 33.664504],
            ],
        },
    },
    {
        "start": [73.0695, 33.6991],
        "dest": [73.0783, 33.7107],
        "eta_seconds": 239,
        "route": {
            "type": "LineString",
            "coordinates": [
                [73.069422, 33.69906],
                [73.068816, 33.699879],
                [73.072441, 33.701748],
                [73.071477, 33.703057],
                [73.072589, 33.703639],
                [73.072609, 33.703823],
                [73.070645, 33.70649],
                [73.071444, 33.706943],
                [73.07234, 33.707884],
                [73.076499, 33.710065],
                [73.077597, 33.711208],
                [73.078054, 33.710557],
                [73.078307, 33.71069],
            ],
        },
    },
]


def _osrm_base() -> str:
    load_env_once()
    return os.getenv("NIDA_OSRM_BASE", "https://router.project-osrm.org").strip().rstrip("/")


def _matches_point(a: list[float], b: list[float], tol: float = 0.0005) -> bool:
    return abs(a[0] - b[0]) <= tol and abs(a[1] - b[1]) <= tol


def _demo_cached_match(start: list[float], dest: list[float]) -> dict | None:
    for entry in DEMO_ROUTE_CACHE:
        if _matches_point(start, entry["start"]) and _matches_point(dest, entry["dest"]):
            return entry
    return None


def _get_json(url: str, timeout: float = 2.5) -> dict:
    req = Request(url, headers={"User-Agent": "Nida-Grid/1.0"})
    with urlopen(req, timeout=timeout) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _read_db_cache(conn: sqlite3.Connection, start: list[float], dest: list[float]) -> sqlite3.Row | None:
    return conn.execute(
        "SELECT eta_seconds, route_json, source FROM route_cache WHERE start_lon = ? AND start_lat = ? AND dest_lon = ? AND dest_lat = ?",
        (start[0], start[1], dest[0], dest[1]),
    ).fetchone()


def _write_db_cache(
    conn: sqlite3.Connection,
    start: list[float],
    dest: list[float],
    eta_seconds: int | None,
    route: dict | None,
    source: str,
) -> None:
    conn.execute(
        """
        INSERT INTO route_cache (start_lon, start_lat, dest_lon, dest_lat, eta_seconds, route_json, source, cached_date)
        VALUES (?, ?, ?, ?, ?, ?, ?, ?)
        ON CONFLICT(start_lon, start_lat, dest_lon, dest_lat) DO UPDATE SET
            eta_seconds = excluded.eta_seconds,
            route_json = COALESCE(excluded.route_json, route_cache.route_json),
            source = excluded.source,
            cached_date = excluded.cached_date
        """,
        (start[0], start[1], dest[0], dest[1], eta_seconds, json.dumps(route) if route else None, source, CACHED_ROUTE_DATE),
    )


def rank_candidates(conn: sqlite3.Connection, units: list[dict], dest: list[float]) -> list[dict]:
    """Return eligible units sorted by driving ETA ascending; never infer straight-line ETA."""
    if not units:
        return []

    base = _osrm_base()
    results: dict[str, tuple[int | None, str]] = {}
    uncached: list[dict] = []

    for u in units:
        start = [u["start_lon"], u["start_lat"]]
        row = _read_db_cache(conn, start, dest)
        if row is not None:
            results[u["unit_id"]] = (row["eta_seconds"], row["source"])
        else:
            uncached.append(u)

    if uncached:
        fetched = False
        if base.lower() not in ("", "offline", "disabled", "none"):
            try:
                coord_parts = [f"{u['start_lon']},{u['start_lat']}" for u in uncached]
                coord_parts.append(f"{dest[0]},{dest[1]}")
                sources = ";".join(str(i) for i in range(len(uncached)))
                dest_idx = len(uncached)
                url = f"{base}/table/v1/driving/{';'.join(coord_parts)}?sources={sources}&destinations={dest_idx}&annotations=duration"
                data = _get_json(url, timeout=2.5)
                durations = data.get("durations") or []
                if data.get("code") == "Ok" and len(durations) == len(uncached):
                    for u, row_dur in zip(uncached, durations):
                        dur = row_dur[0] if row_dur else None
                        eta = int(round(dur)) if isinstance(dur, (int, float)) else None
                        source = "osrm" if eta is not None else "unavailable"
                        results[u["unit_id"]] = (eta, source)
                        _write_db_cache(conn, [u["start_lon"], u["start_lat"]], dest, eta, None, source)
                    fetched = True
            except Exception:
                fetched = False

        if not fetched:
            for u in uncached:
                start = [u["start_lon"], u["start_lat"]]
                demo = _demo_cached_match(start, dest)
                if demo:
                    results[u["unit_id"]] = (demo["eta_seconds"], "cached")
                else:
                    results[u["unit_id"]] = (None, "unavailable")

    ranked = []
    for u in units:
        eta, source = results[u["unit_id"]]
        ranked.append({
            "unit_id": u["unit_id"],
            "capability": u["capability"],
            "start": [u["start_lon"], u["start_lat"]],
            "eta_seconds": eta,
            "source": source,
        })
    ranked.sort(key=lambda item: (item["eta_seconds"] is None, item["eta_seconds"] or 0, item["unit_id"]))
    return ranked


def fetch_route(conn: sqlite3.Connection, start: list[float], dest: list[float]) -> tuple[int | None, str, dict | None]:
    """Fetch driving ETA and GeoJSON LineString geometry for an approved assignment."""
    row = _read_db_cache(conn, start, dest)
    if row is not None and row["route_json"] is not None:
        return row["eta_seconds"], row["source"], json.loads(row["route_json"])

    base = _osrm_base()
    if base.lower() not in ("", "offline", "disabled", "none"):
        try:
            url = f"{base}/route/v1/driving/{start[0]},{start[1]};{dest[0]},{dest[1]}?overview=simplified&geometries=geojson"
            data = _get_json(url, timeout=2.5)
            routes = data.get("routes") or []
            if data.get("code") == "Ok" and routes:
                rt = routes[0]
                eta = int(round(rt["duration"]))
                geom = rt["geometry"]
                _write_db_cache(conn, start, dest, eta, geom, "osrm")
                return eta, "osrm", geom
        except Exception:
            pass

    demo = _demo_cached_match(start, dest)
    if demo:
        return demo["eta_seconds"], "cached", demo["route"]

    if row is not None:
        return row["eta_seconds"], row["source"], None
    return None, "unavailable", None

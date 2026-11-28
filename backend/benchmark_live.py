"""Live end-to-end 5-call Urdu voice + CUDA Whisper + CUDA Qwen LLM + live OSRM benchmark."""

from __future__ import annotations

import json
import os
import sys
import tempfile
import threading
import time
import wave
from pathlib import Path
from uuid import uuid4

import numpy as np
import soundfile as sf
import uvicorn
from math import gcd
from scipy.signal import resample_poly
from websockets.sync.client import connect

ROOT = Path(__file__).resolve().parents[1]
if str(ROOT) not in sys.path:
    sys.path.insert(0, str(ROOT))

from backend.assess import warmup_llm
from backend.voice import warmup_asr
from checks.smoke import free_port, http_json
from run import create_app


def _load_pcm_16k(wav_path: Path) -> bytes:
    data, sr = sf.read(str(wav_path), dtype="float32")
    if data.ndim > 1:
        data = data.mean(axis=1)
    if sr != 16000:
        g = gcd(16000, sr)
        data = resample_poly(data, 16000 // g, sr // g)
    pcm16 = np.clip(data * 32767.0, -32768, 32767).astype(np.int16)
    return pcm16.tobytes()


def main() -> None:
    audio_dir = Path(os.getenv("IMDAD_BENCH_AUDIO_DIR", r"C:\Users\Hank47\AppData\Local\Temp\nida_urdu_bench"))
    for idx in range(1, 6):
        assert (audio_dir / f"call_{idx}.wav").is_file(), f"Missing {audio_dir / f'call_{idx}.wav'}"

    with tempfile.TemporaryDirectory() as tmpdir:
        db_path = Path(tmpdir) / "nida_bench.sqlite3"
        os.environ["IMDAD_DB_PATH"] = str(db_path)
        os.environ["IMDAD_PASSCODE"] = "bench-pass"
        os.environ["IMDAD_LLM_PROVIDER"] = "auto"
        os.environ["IMDAD_ASR_PROVIDER"] = "auto"
        os.environ["IMDAD_OSRM_BASE"] = os.getenv("IMDAD_OSRM_BASE", "https://router.project-osrm.org")
        os.environ["IMDAD_ANALYSIS_DISABLED"] = "0"

        print("Warming up CUDA Whisper and Local Qwen LLM...")
        t_warm = time.perf_counter()
        asr_warmed = warmup_asr()
        llm_warmed = warmup_llm()
        print(f"Warmup complete in {time.perf_counter()-t_warm:.2f}s (asr={asr_warmed}, llm={llm_warmed})")

        port = free_port()
        server = uvicorn.Server(uvicorn.Config(create_app(live=True), host="127.0.0.1", port=port, log_level="error"))
        thread = threading.Thread(target=server.run, daemon=True)
        thread.start()
        base = f"http://127.0.0.1:{port}"
        ws_base = f"ws://127.0.0.1:{port}/api/v1/voice"

        deadline = time.monotonic() + 10.0
        while time.monotonic() < deadline:
            try:
                if http_json(base, "/api/v1/health").get("ready"):
                    break
            except Exception:
                time.sleep(0.1)

        try:
            rwp_tok = http_json(base, "/api/v1/session", "POST", body={"role": "dispatcher", "id": "rawalpindi", "passcode": "bench-pass"})["token"]
            isb_tok = http_json(base, "/api/v1/session", "POST", body={"role": "dispatcher", "id": "islamabad", "passcode": "bench-pass"})["token"]

            scenarios = [
                ("call_1.wav", "rawalpindi", [73.08694, 33.66444], rwp_tok, "Faizabad crash + injury", None),
                ("call_2.wav", "rawalpindi", [73.08694, 33.66444], rwp_tok, "Later fire escalation (same case)", "SAME_AS_1"),
                ("call_3.wav", "rawalpindi", [73.08694, 33.66444], rwp_tok, "Crash with negated fire", None),
                ("call_4.wav", "rawalpindi", None, rwp_tok, "Office hours non-emergency", None),
                ("call_5.wav", "islamabad", [73.07830, 33.71070], isb_tok, "Islamabad Blue Area unconscious", None),
            ]

            results = []
            case1_id = None
            osrm_checks = {}

            for idx, (wav_name, desk, pin, d_tok, label, reuse) in enumerate(scenarios, 1):
                pcm = _load_pcm_16k(audio_dir / wav_name)
                if reuse == "SAME_AS_1":
                    case_id = case1_id
                    # Create a fresh caller token? We reuse caller_1 token stored below
                    c_tok = case1_caller_tok
                else:
                    created = http_json(base, "/api/v1/cases", "POST", body={"desk": desk, "pin": pin, "witness_pin": None, "text": None})
                    case_id = created["case_id"]
                    c_tok = created["caller_token"]
                    if idx == 1:
                        case1_id = case_id
                        case1_caller_tok = c_tok

                with connect(ws_base) as c_ws, connect(ws_base) as d_ws:
                    c_ws.send(json.dumps({"type": "join", "case_id": case_id, "token": c_tok}))
                    assert json.loads(c_ws.recv(timeout=5)) == {"type": "ready"}
                    d_ws.send(json.dumps({"type": "join", "case_id": case_id, "token": d_tok}))
                    assert json.loads(d_ws.recv(timeout=5)) == {"type": "ready"}

                    t_speech_start = time.perf_counter()
                    first_partial_s = None
                    c_ws.send(json.dumps({"type": "turn_start"}))

                    chunk_bytes = 3200  # 100ms of 16 kHz mono 16-bit PCM
                    for off in range(0, len(pcm), chunk_bytes):
                        c_ws.send(pcm[off : off + chunk_bytes])
                        time.sleep(0.05)

                    t_turn_end = time.perf_counter()
                    c_ws.send(json.dumps({"type": "turn_end"}))

                    final_turn = None
                    end_wait = time.monotonic() + 20.0
                    while time.monotonic() < end_wait:
                        msg = d_ws.recv(timeout=15)
                        if isinstance(msg, bytes):
                            continue
                        ev = json.loads(msg)
                        if ev.get("type") == "partial" and first_partial_s is None:
                            first_partial_s = time.perf_counter() - t_speech_start
                        elif ev.get("type") == "final":
                            final_turn = ev["turn"]
                            break

                    assert final_turn is not None, f"Missing final turn on {label}"
                    t_final = time.perf_counter()

                    if reuse == "SAME_AS_1":
                        t_assess_start = time.perf_counter()
                        view = http_json(base, f"/api/v1/cases/{case_id}/actions", "POST", token=d_tok, body={"action": "review_new_info", "action_id": str(uuid4())})
                        proposal_s = time.perf_counter() - t_assess_start
                    else:
                        view = http_json(base, f"/api/v1/cases/{case_id}", token=d_tok)
                        proposal_s = time.perf_counter() - t_turn_end

                    assess = view["assessment"]
                    assert assess is not None
                    print(f"[{idx}/5] {label}: partial={first_partial_s:.2f}s, proposal={proposal_s:.2f}s | text={final_turn['text']} | action={assess['action']} | resources={assess['resources']} | hazards={assess['hazards']}")
                    results.append({
                        "call": idx,
                        "label": label,
                        "partial_s": round(first_partial_s, 3),
                        "proposal_s": round(proposal_s, 3),
                        "transcript": final_turn["text"],
                        "action": assess["action"],
                        "resources": assess["resources"],
                        "hazards": assess["hazards"],
                    })

                if pin is not None and desk not in osrm_checks:
                    conf = http_json(base, f"/api/v1/cases/{case_id}/actions", "POST", token=d_tok, body={"action": "confirm_pin", "action_id": str(uuid4())})
                    top = conf["candidates"][0]
                    osrm_checks[desk] = top
                    if desk == "rawalpindi":
                        app = http_json(base, f"/api/v1/cases/{case_id}/actions", "POST", token=d_tok, body={
                            "action": "approve",
                            "action_id": str(uuid4()),
                            "unit_id": top["unit_id"],
                            "capability": top["capability"],
                            "revision": assess["revision"],
                            "reason": None,
                        })
                        crew_tok = http_json(base, "/api/v1/session", "POST", body={"role": "crew", "id": top["unit_id"], "passcode": "bench-pass"})["token"]
                        aid = app["assignments"][0]["assignment_id"]
                        http_json(base, f"/api/v1/crew/assignments/{aid}/actions", "POST", token=crew_tok, body={"action": "acknowledge", "action_id": str(uuid4())})
                        t_dep = time.perf_counter()
                        http_json(base, f"/api/v1/crew/assignments/{aid}/actions", "POST", token=crew_tok, body={"action": "depart", "action_id": str(uuid4())})
                        caller_status = http_json(base, f"/api/v1/cases/{case_id}", token=c_tok)
                        status_lag_ms = round((time.perf_counter() - t_dep) * 1000, 1)
                        assert caller_status["status"] == "en_route"
                        assert app["assignments"][0]["route"] and app["assignments"][0]["route"]["type"] == "LineString"
                        osrm_checks["rwp_route_source"] = app["assignments"][0]["source"]
                        osrm_checks["rwp_route_pts"] = len(app["assignments"][0]["route"]["coordinates"])
                        osrm_checks["status_lag_ms"] = status_lag_ms

            # Assert SRS targets: >=4/5 partial <= 3s, >=4/5 proposal <= 5s
            partial_pass = sum(1 for r in results if r["partial_s"] <= 3.0)
            proposal_pass = sum(1 for r in results if r["proposal_s"] <= 5.0)
            assert partial_pass >= 4, f"Partial target missed: {results}"
            assert proposal_pass >= 4, f"Proposal target missed: {results}"
            # Verify key semantic checks across the 5 real audio runs
            assert "ambulance" in results[0]["resources"]
            assert "fire" in results[1]["resources"] and "ambulance" in results[1]["resources"]
            assert results[2]["hazards"]["fire"] == "denied" and "fire" not in results[2]["resources"]
            assert results[3]["action"] == "review_non_emergency"
            assert "ambulance" in results[4]["resources"]

            report_lines = [
                "# Live Backend Model & OSRM Benchmark Results",
                "",
                "- **ASR**: `faster-whisper` (`small`, CUDA `float16`)",
                "- **LLM**: `Qwen/Qwen2.5-Coder-1.5B-Instruct` (CUDA `bfloat16`, quote-validated)",
                "- **Test Audio**: 5 synthesized Pakistani Urdu (`ur_PK-fasih-medium`) 16 kHz mono PCM calls streamed over `/api/v1/voice`",
                "",
                "| Call | Scenario | First Partial (target <= 3.0s) | Proposal Latency (target <= 5.0s) | Transcript | Action / Resources |",
                "| --- | --- | --- | --- | --- | --- |",
            ]
            for r in results:
                report_lines.append(
                    f"| {r['call']} | {r['label']} | {r['partial_s']}s | {r['proposal_s']}s | {r['transcript']} | `{r['action']}` / `{r['resources']}` |"
                )
            report_lines.extend([
                "",
                "## OSRM & Status Delivery Checks",
                f"- **Rawalpindi top candidate**: `{osrm_checks['rawalpindi']}` (route source `{osrm_checks.get('rwp_route_source')}`, `{osrm_checks.get('rwp_route_pts')}` geometry points)",
                f"- **Islamabad top candidate**: `{osrm_checks['islamabad']}`",
                f"- **Crew `depart` -> Caller `en_route` lag**: `{osrm_checks.get('status_lag_ms')} ms` (target <= 2000 ms)",
                f"- **SRS Latency Targets Passed**: partials `{partial_pass}/5`, proposals `{proposal_pass}/5`",
            ])
            (ROOT / "backend" / "BENCHMARK_RESULTS.md").write_text("\n".join(report_lines) + "\n", encoding="utf-8")
            print("LIVE 5-CALL MODEL + OSRM BENCHMARK PASSED")
        finally:
            server.should_exit = True
            thread.join(timeout=5)


if __name__ == "__main__":
    main()

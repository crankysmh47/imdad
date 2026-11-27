"""Two-way voice WebSocket relay and pluggable Urdu ASR adapters."""

from __future__ import annotations

import asyncio
import io
import json
import os
import time
import wave
from urllib.request import Request, urlopen

from fastapi import HTTPException, WebSocket, WebSocketDisconnect

from backend.assess import assess_turns
from backend.db import add_turn_tx, db_conn, identity_from_token, pick_case_row

PEERS: dict[tuple[str, str], WebSocket] = {}

STUB_CRASH = "فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔"
STUB_FIRE = "اب گاڑی میں آگ لگ گئی ہے۔"
_WHISPER_MODEL = None


def _pcm16_to_wav_bytes(pcm_bytes: bytes, sample_rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)
    return buf.getvalue()


def _multipart_form_data(fields: dict[str, str], file_field: str, filename: str, file_bytes: bytes, content_type: str) -> tuple[bytes, str]:
    boundary = "----NidaGridBoundary7MA4YWxkTrZu0gW"
    parts: list[bytes] = []
    for k, v in fields.items():
        parts.append(f"--{boundary}\r\nContent-Disposition: form-data; name=\"{k}\"\r\n\r\n{v}\r\n".encode("utf-8"))
    parts.append(
        f"--{boundary}\r\nContent-Disposition: form-data; name=\"{file_field}\"; filename=\"{filename}\"\r\nContent-Type: {content_type}\r\n\r\n".encode("utf-8")
    )
    parts.append(file_bytes)
    parts.append(f"\r\n--{boundary}--\r\n".encode("utf-8"))
    return b"".join(parts), f"multipart/form-data; boundary={boundary}"


def transcribe_pcm_16k(pcm_bytes: bytes, prior_turn_count: int = 0) -> str:
    """Transcribe 16 kHz 16-bit LE mono PCM using the configured Urdu ASR provider."""
    provider = os.getenv("NIDA_ASR_PROVIDER", "stub").strip().lower()
    if not pcm_bytes:
        return ""

    if provider == "openai_compat":
        api_key = (os.getenv("NIDA_ASR_API_KEY") or os.getenv("NIDA_LLM_API_KEY") or "").strip()
        if api_key:
            base_url = os.getenv("NIDA_ASR_BASE_URL", "https://api.openai.com/v1").rstrip("/")
            model = os.getenv("NIDA_ASR_MODEL", "whisper-1")
            wav_bytes = _pcm16_to_wav_bytes(pcm_bytes)
            body, ctype = _multipart_form_data(
                {"model": model, "language": "ur"},
                "file",
                "caller.wav",
                wav_bytes,
                "audio/wav",
            )
            req = Request(
                f"{base_url}/audio/transcriptions",
                data=body,
                headers={"Authorization": f"Bearer {api_key}", "Content-Type": ctype},
                method="POST",
            )
            with urlopen(req, timeout=8.0) as resp:
                return json.loads(resp.read().decode("utf-8")).get("text", "").strip()

    if provider == "google":
        import base64

        api_key = os.getenv("NIDA_GOOGLE_SPEECH_KEY", "").strip()
        if api_key:
            url = f"https://speech.googleapis.com/v1/speech:recognize?key={api_key}"
            req_body = json.dumps({
                "config": {
                    "encoding": "LINEAR16",
                    "sampleRateHertz": 16000,
                    "languageCode": "ur-PK",
                    "model": os.getenv("NIDA_GOOGLE_SPEECH_MODEL", "latest_short"),
                },
                "audio": {"content": base64.b64encode(pcm_bytes).decode("ascii")},
            }).encode("utf-8")
            req = Request(url, data=req_body, headers={"Content-Type": "application/json"}, method="POST")
            with urlopen(req, timeout=8.0) as resp:
                results = json.loads(resp.read().decode("utf-8")).get("results") or []
            return " ".join(
                alt.get("transcript", "").strip()
                for res in results
                for alt in res.get("alternatives", [])[:1]
            ).strip()

    if provider == "faster_whisper":
        global _WHISPER_MODEL
        import tempfile

        from faster_whisper import WhisperModel

        if _WHISPER_MODEL is None:
            model_name = os.getenv("NIDA_WHISPER_MODEL", "small")
            _WHISPER_MODEL = WhisperModel(model_name, device=os.getenv("NIDA_WHISPER_DEVICE", "cpu"))
        wav_bytes = _pcm16_to_wav_bytes(pcm_bytes)
        with tempfile.NamedTemporaryFile(suffix=".wav", delete=True) as tmp:
            tmp.write(wav_bytes)
            tmp.flush()
            segments, _ = _WHISPER_MODEL.transcribe(tmp.name, language="ur")
            return " ".join(seg.text.strip() for seg in segments).strip()

    # Stub mode: emit scripted phrase only when explicitly enabled or on real-length speech (> 3200 bytes)
    if os.getenv("NIDA_ASR_STUB_SCRIPTED") == "1" or len(pcm_bytes) > 3200:
        return STUB_CRASH if prior_turn_count == 0 else STUB_FIRE
    return ""


async def handle_voice(ws: WebSocket) -> None:
    await ws.accept()
    connection: tuple[str, str] | None = None
    try:
        join = await ws.receive_json()
        if not isinstance(join, dict) or join.get("type") != "join":
            raise HTTPException(422, "Join the case before speaking.")
        token = join.get("token")
        case_id = join.get("case_id")
        if not isinstance(token, str) or not isinstance(case_id, str):
            raise HTTPException(422, "Case ID and token are required.")

        with db_conn() as conn:
            actor = identity_from_token(conn, token, "caller", "dispatcher")
            case = pick_case_row(conn, case_id, actor)
            role = actor["role"]
            connection = (case["case_id"], role)
            if connection in PEERS:
                raise HTTPException(409, "This voice role is connected in another tab.")
            PEERS[connection] = ws
            if role == "caller":
                conn.execute("UPDATE cases SET reconnect_requested = 0 WHERE case_id = ?", (case["case_id"],))

        await ws.send_json({"type": "ready"})
        other = "dispatcher" if role == "caller" else "caller"
        call_start_ms = int(time.monotonic() * 1000)
        active = False
        turn_start_ms = 0
        pcm_buffer = bytearray()

        while True:
            message = await ws.receive()
            if message["type"] == "websocket.disconnect":
                break
            peer = PEERS.get((case_id, other))

            chunk = message.get("bytes")
            if chunk is not None:
                if active and len(chunk) % 2 == 0:
                    if len(pcm_buffer) + len(chunk) <= 1_920_000:
                        pcm_buffer.extend(chunk)
                    if peer is not None:
                        await peer.send_bytes(chunk)
                continue

            raw_text = message.get("text")
            if raw_text is None:
                continue
            cmd = json.loads(raw_text).get("type")
            if cmd == "turn_start":
                active = True
                pcm_buffer.clear()
                turn_start_ms = max(0, int(time.monotonic() * 1000) - call_start_ms)
            elif cmd == "turn_end" and active:
                active = False
                turn_end_ms = max(turn_start_ms, int(time.monotonic() * 1000) - call_start_ms)
                if role == "caller":
                    with db_conn() as conn:
                        prior_count = int(
                            conn.execute(
                                "SELECT COUNT(*) FROM turns WHERE case_id = ?",
                                (case_id,),
                            ).fetchone()[0]
                        )
                    transcript = await asyncio.to_thread(transcribe_pcm_16k, bytes(pcm_buffer), prior_count)
                    if transcript:
                        if peer is not None:
                            await peer.send_json({"type": "partial", "text": transcript[:24]})
                        with db_conn() as conn:
                            turn = add_turn_tx(
                                conn,
                                case_id,
                                "caller",
                                "voice",
                                transcript,
                                start_ms=turn_start_ms,
                                end_ms=turn_end_ms,
                                assess_fn=assess_turns,
                            )
                        if peer is not None:
                            await peer.send_json({"type": "final", "turn": turn})
                pcm_buffer.clear()
    except (WebSocketDisconnect, RuntimeError):
        pass
    except (HTTPException, TypeError, ValueError, AttributeError) as error:
        await ws.send_json({"type": "error", "detail": getattr(error, "detail", "Invalid voice message.")})
        await ws.close(code=1008)
    finally:
        if connection is not None and PEERS.get(connection) is ws:
            PEERS.pop(connection, None)

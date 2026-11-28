"""Two-way voice WebSocket relay, streaming partials, and pluggable Urdu ASR."""

from __future__ import annotations

import asyncio
import io
import json
import os
import threading
import time
import wave
from hashlib import sha256
from urllib.request import Request, urlopen

from fastapi import HTTPException, WebSocket, WebSocketDisconnect

from backend.assess import assess_turns
from backend.groq_io import open_inference
from backend.config import PROVIDER_USER_AGENT, resolve_asr_mode
from backend.db import append_event, add_turn_tx, db_conn, identity_from_token, immediate_tx, pick_case_row
from backend.media import MAX_VOICE_BYTES

TALKING_DISPATCHERS: set[str] = set()
PEERS: dict[tuple[str, str], WebSocket] = {}


async def relay_voice(peer: WebSocket | None, data: bytes | dict):
    if peer is None:
        return
    try:
        if isinstance(data, bytes):
            await peer.send_bytes(data)
        else:
            await peer.send_json(data)
    except (OSError, RuntimeError, WebSocketDisconnect):
        # The other tab may navigate away between reading the peer and sending.
        pass


def store_voice_note(case_id: str, recording_id: str | None, pcm: bytes) -> tuple[str, bool]:
    if not pcm:
        raise ValueError("The recording is empty. Record again or write a report.")
    key = "clip-" + sha256(recording_id.encode() if recording_id else pcm).hexdigest()[:32]
    with db_conn() as conn, immediate_tx(conn):
        case = conn.execute("SELECT status FROM cases WHERE case_id = ?", (case_id,)).fetchone()
        if not case or case["status"] in ("closed", "referred"):
            raise ValueError("This report is closed.")
        if conn.execute("SELECT 1 FROM case_media WHERE case_id = ? AND kind = 'voice' AND media_id = ?",
                        (case_id, key)).fetchone():
            return key, False
        count = conn.execute("SELECT COUNT(*) FROM case_media WHERE case_id = ? AND kind = 'voice'",
                             (case_id,)).fetchone()[0]
        if count >= 8:
            raise ValueError("The case already has eight recordings. Send a written update.")
        conn.execute("INSERT INTO case_media VALUES (?, 'voice', ?, ?)", (case_id, key, _pcm16_to_wav_bytes(pcm)))
        append_event(conn, case_id, "voice_recorded", "caller", {"recording_id": key})
    return key, True


def transcribe_voice_note(case_id: str, recording_id: str, pcm: bytes) -> None:
    with db_conn() as conn:
        prior_count = conn.execute("SELECT COUNT(*) FROM turns WHERE case_id = ?", (case_id,)).fetchone()[0]
    try:
        transcript = transcribe_pcm_16k(pcm, prior_count, False)
    except (OSError, ValueError):
        return
    if transcript:
        with db_conn() as conn:
            add_turn_tx(conn, case_id, "caller", "voice", transcript, start_ms=0, end_ms=len(pcm) // 32,
                        assess_fn=assess_turns, recorded_note=True, recording_id=recording_id)


STUB_CRASH = "فیض آباد پل کے قریب گاڑی اور موٹر سائیکل ٹکرائی ہیں۔ ایک شخص زخمی ہے۔"
STUB_FIRE = "اب گاڑی میں آگ لگ گئی ہے۔"
URDU_INITIAL_PROMPT = (
    "فیض آباد پل، راولپنڈی، اسلام آباد، بلیو ایریا، گاڑی اور موٹر سائیکل ٹکرائی ہیں، "
    "ایک شخص زخمی ہے، آگ لگ گئی ہے، آگ نہیں لگی، کوئی زخمی نہیں، بے ہوش ہے، "
    "پھنسا ہوا ہے، دفتر کے اوقات کیا ہیں۔"
)
_WHISPER_LOCK = threading.Lock()
_WHISPER_MODELS: dict[str, object] = {}


def _pcm16_to_wav_bytes(pcm_bytes: bytes, sample_rate: int = 16000) -> bytes:
    buf = io.BytesIO()
    with wave.open(buf, "wb") as wf:
        wf.setnchannels(1)
        wf.setsampwidth(2)
        wf.setframerate(sample_rate)
        wf.writeframes(pcm_bytes)
    return buf.getvalue()


def _multipart_form_data(
    fields: dict[str, str],
    file_field: str,
    filename: str,
    file_bytes: bytes,
    content_type: str,
) -> tuple[bytes, str]:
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


def _load_whisper(model_name: str):
    if model_name in _WHISPER_MODELS:
        return _WHISPER_MODELS[model_name]
    import ctranslate2
    from faster_whisper import WhisperModel

    dev = "cuda" if ctranslate2.get_cuda_device_count() > 0 else "cpu"
    ctype = "float16" if dev == "cuda" else "int8"
    try:
        model = WhisperModel(model_name, device=dev, compute_type=ctype)
    except Exception:
        model = WhisperModel("base", device=dev, compute_type=ctype)
    _WHISPER_MODELS[model_name] = model
    return model


def warmup_asr() -> bool:
    """Warm up local CUDA/CPU faster-whisper model if active."""
    provider, _, model_name, _ = resolve_asr_mode()
    if provider != "faster_whisper":
        return False
    with _WHISPER_LOCK:
        try:
            import numpy as np

            model = _load_whisper(model_name)
            list(model.transcribe(np.zeros(16000, dtype=np.float32), language="ur", beam_size=1)[0])
            return True
        except Exception:
            return False


def transcribe_pcm_16k(pcm_bytes: bytes, prior_turn_count: int = 0, fast_partial: bool = False) -> str:
    """Transcribe 16 kHz 16-bit LE mono PCM using the configured Urdu ASR provider."""
    if not pcm_bytes or (os.getenv("IMDAD_ASR_STUB_SCRIPTED") != "1" and not any(pcm_bytes)):
        return ""
    provider, base_url, model_name, api_key = resolve_asr_mode()

    if provider == "openai_compat" and api_key:
        wav_bytes = _pcm16_to_wav_bytes(pcm_bytes)
        body, ctype = _multipart_form_data(
            {"model": model_name, "language": "ur", "prompt": URDU_INITIAL_PROMPT},
            "file",
            "caller.wav",
            wav_bytes,
            "audio/wav",
        )
        req = Request(
            f"{base_url}/audio/transcriptions",
            data=body,
            headers={
                "Authorization": f"Bearer {api_key}",
                "Content-Type": ctype,
                "User-Agent": PROVIDER_USER_AGENT,
            },
            method="POST",
        )
        with open_inference(req, timeout=8.0, model=model_name, speech=True, partial=fast_partial) as resp:
            return json.loads(resp.read().decode("utf-8")).get("text", "").strip()

    if provider == "google" and api_key:
        import base64

        url = f"https://speech.googleapis.com/v1/speech:recognize?key={api_key}"
        req_body = json.dumps({
            "config": {
                "encoding": "LINEAR16",
                "sampleRateHertz": 16000,
                "languageCode": "ur-PK",
                "model": model_name,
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
        if len(pcm_bytes) < 3200:
            return ""
        import numpy as np

        audio = np.frombuffer(pcm_bytes, dtype=np.int16).astype(np.float32) / 32768.0
        with _WHISPER_LOCK:
            model = _load_whisper(model_name)
            segs, _ = model.transcribe(
                audio,
                language="ur",
                beam_size=1 if fast_partial else 5,
                initial_prompt=URDU_INITIAL_PROMPT,
                vad_filter=False,
            )
            return " ".join(s.text.strip() for s in segs).strip()

    if os.getenv("IMDAD_ASR_STUB_SCRIPTED") == "1":
        return STUB_CRASH if prior_turn_count == 0 else STUB_FIRE
    return ""


async def handle_voice(ws: WebSocket) -> None:
    origin = ws.headers.get("origin")
    origins = getattr(ws.app.state, "frontend_origins", ())
    if origin and origins:
        scheme = "https" if ws.url.scheme == "wss" else "http"
        if origin != f"{scheme}://{ws.url.netloc}" and origin not in origins:
            await ws.close(code=1008)
            return
    await ws.accept()
    connection: tuple[str, str] | None = None
    partial_task: asyncio.Task | None = None
    try:
        join = await asyncio.wait_for(ws.receive_json(), timeout=12)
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
            previous = PEERS.get(connection)
            if previous is not None and previous.state.voice_token != token:
                raise HTTPException(409, "This voice role is connected in another tab.")
            ws.state.voice_token = token
            PEERS[connection] = ws
            if role == "caller":
                conn.execute("UPDATE cases SET reconnect_requested = 0 WHERE case_id = ?", (case["case_id"],))

        if previous is not None:
            if role == "dispatcher":
                TALKING_DISPATCHERS.discard(case_id)
            try:
                await previous.close(code=1008)
            except (OSError, RuntimeError, WebSocketDisconnect):
                pass
        await ws.send_json({"type": "ready"})
        other = "dispatcher" if role == "caller" else "caller"
        call_start_ms = int(time.monotonic() * 1000)
        active = False
        turn_start_ms = 0
        pcm_buffer = bytearray()
        last_partial_bytes = 0
        last_partial_text = ""

        async def _emit_partial(snapshot: bytes) -> None:
            nonlocal last_partial_text
            try:
                text = await asyncio.to_thread(transcribe_pcm_16k, snapshot, 0, True)
            except (OSError, ValueError):
                return
            peer_sock = PEERS.get((case_id, other))
            if active and text and text != last_partial_text and peer_sock is not None:
                last_partial_text = text
                await relay_voice(peer_sock, {"type": "partial", "text": text})

        while True:
            message = await ws.receive()
            if message["type"] == "websocket.disconnect" or PEERS.get(connection) is not ws:
                break
            peer = PEERS.get((case_id, other))

            chunk = message.get("bytes")
            if chunk is not None:
                if active and len(chunk) % 2 == 0:
                    if len(pcm_buffer) + len(chunk) <= MAX_VOICE_BYTES:
                        pcm_buffer.extend(chunk)
                    await relay_voice(peer, chunk)
                    if (
                        role == "caller"
                        and len(pcm_buffer) - last_partial_bytes >= 56000
                        and (partial_task is None or partial_task.done())
                    ):
                        provider, _, _, _ = resolve_asr_mode()
                        if provider != "stub":
                            last_partial_bytes = len(pcm_buffer)
                            partial_task = asyncio.create_task(_emit_partial(bytes(pcm_buffer)))
                continue

            raw_text = message.get("text")
            if raw_text is None:
                continue
            control = json.loads(raw_text)
            cmd = control.get("type")
            if role == "dispatcher" and cmd in ("join_conversation", "leave_conversation"):
                joined = cmd == "join_conversation"
                if joined:
                    if case_id not in TALKING_DISPATCHERS:
                        with db_conn() as conn:
                            append_event(conn, case_id, "call_answered", "dispatcher")
                        TALKING_DISPATCHERS.add(case_id)
                else:
                    TALKING_DISPATCHERS.discard(case_id)
                    active = False
                    pcm_buffer.clear()
                await ws.send_json({"type": "conversation", "joined": joined})
            elif cmd == "turn_start":
                if role == "dispatcher" and case_id not in TALKING_DISPATCHERS:
                    continue
                active = True
                pcm_buffer.clear()
                last_partial_bytes = 0
                last_partial_text = ""
                turn_start_ms = max(0, int(time.monotonic() * 1000) - call_start_ms)
            elif cmd == "turn_end" and active:
                active = False
                if partial_task is not None and not partial_task.done():
                    try:
                        await partial_task
                    except Exception:
                        pass
                partial_task = None
                turn_end_ms = max(turn_start_ms, int(time.monotonic() * 1000) - call_start_ms)
                if role == "caller":
                    receipt = control.get("receipt") is True
                    recording_id = control.get("recording_id")
                    if not isinstance(recording_id, str) or len(recording_id) > 64:
                        recording_id = None
                    audio = bytes(pcm_buffer)
                    if receipt:
                        try:
                            recording_id, new_clip = await asyncio.to_thread(store_voice_note, case_id, recording_id, audio)
                        except ValueError as error:
                            pcm_buffer.clear()
                            await ws.send_json({"type": "error", "detail": str(error)})
                            continue
                        if not new_clip:
                            pcm_buffer.clear()
                            await ws.send_json({"type": "turn_saved"})
                            continue
                        await ws.send_json({"type": "turn_received"})
                    with db_conn() as conn:
                        prior_count = int(
                            conn.execute(
                                "SELECT COUNT(*) FROM turns WHERE case_id = ?",
                                (case_id,),
                            ).fetchone()[0]
                        )
                    try:
                        transcript = await asyncio.to_thread(
                            transcribe_pcm_16k, audio, prior_count, False
                        )
                    except (OSError, ValueError):
                        pcm_buffer.clear()
                        if receipt:
                            await ws.send_json({"type": "turn_saved"})
                        else:
                            await ws.send_json({
                                "type": "error",
                                "detail": "Transcription is unavailable. Rejoin voice to retry or send a typed report.",
                            })
                        continue
                    if transcript:
                        def persist():
                            with db_conn() as conn:
                                return add_turn_tx(conn, case_id, "caller", "voice", transcript,
                                    start_ms=turn_start_ms, end_ms=turn_end_ms, assess_fn=assess_turns,
                                    recorded_note=receipt, recording_id=recording_id)
                        turn = await asyncio.to_thread(persist)
                        peer = PEERS.get((case_id, other))
                        if receipt:
                            await ws.send_json({"type": "turn_saved"})
                        if not last_partial_text:
                            await relay_voice(peer, {"type": "partial", "text": transcript[:24]})
                        await relay_voice(peer, {"type": "final", "turn": turn})
                    elif receipt:
                        await ws.send_json({"type": "turn_saved"})
                pcm_buffer.clear()
    except (OSError, TimeoutError, WebSocketDisconnect, RuntimeError):
        pass
    except (HTTPException, TypeError, ValueError, AttributeError) as error:
        await ws.send_json({"type": "error", "detail": getattr(error, "detail", "Invalid voice message.")})
        await ws.close(code=1008)
    finally:
        if partial_task is not None and not partial_task.done():
            partial_task.cancel()
        if connection is not None and PEERS.get(connection) is ws:
            PEERS.pop(connection, None)
            if connection[1] == "dispatcher":
                TALKING_DISPATCHERS.discard(connection[0])

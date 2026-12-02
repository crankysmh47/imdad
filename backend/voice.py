"""Two-way voice WebSocket relay, streaming partials, and pluggable Urdu ASR."""

from __future__ import annotations

import asyncio
try:
    import audioop
except ImportError:
    audioop = None
import io
import json
import os
import sqlite3
import threading
import time
import wave
from hashlib import sha256
from urllib.request import Request, urlopen

from fastapi import HTTPException, WebSocket, WebSocketDisconnect

from backend.assess import assess_turns
from backend.groq_io import open_inference
from backend.config import GROQ_BASE, PROVIDER_USER_AGENT, resolve_asr_mode, resolve_groq_partial_asr_model
from backend.db import (
    add_turn_tx,
    append_event,
    db_conn,
    get_latest_assessment,
    get_turns,
    identity_from_token,
    immediate_tx,
    pick_case_row,
    save_assessment,
)
from backend.media import MAX_VOICE_BYTES

TALKING_DISPATCHERS: set[str] = set()
PEERS: dict[tuple[str, str], WebSocket] = {}


def _pcm16_rms(chunk: bytes) -> float:
    n = len(chunk) // 2
    if n == 0:
        return 0.0
    if audioop is not None:
        return float(audioop.rms(chunk[: n * 2], 2))
    samples = memoryview(chunk)[: n * 2].cast("h")
    return (sum(s * s for s in samples) / n) ** 0.5


def enqueue_peer_audio(peer: WebSocket | None, chunk: bytes) -> None:
    """Queue live PCM audio for the peer without stalling the sender's receive loop."""
    if peer is None:
        return
    q = getattr(peer.state, "audio_out_queue", None)
    if q is None:
        return
    if q.full():
        try:
            q.get_nowait()
        except asyncio.QueueEmpty:
            pass
    try:
        q.put_nowait(chunk)
    except asyncio.QueueFull:
        pass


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
    "ریسکیو 1122، راولپنڈی، اسلام آباد، فیض آباد پل، مری روڈ، آئی جے پی روڈ، زیرو پوائنٹ، "
    "پمز ہسپتال، بلیو ایریا، صدر، راجہ بازار، کمیٹی چوک، چاندنی چوک، کشمیر ہائی وے، "
    "سیکٹر ایف ٹین، جی نائن مرکز، کھنہ پل، کورال چوک، گاڑی اور موٹر سائیکل کا حادثہ، "
    "ایمبولینس، فائر بریگیڈ، ایک شخص زخمی ہے، آگ لگ گئی ہے، آگ نہیں لگی، کوئی زخمی نہیں، "
    "بے ہوش ہے، پھنسا ہوا ہے۔"
)
_SILENCE_HALLUCINATIONS = {"شکریہ", "شکریہ۔", "سبسکرائب کریں", "Thank you.", "Thanks for watching."}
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


def transcribe_pcm_16k(
    pcm_bytes: bytes,
    prior_turn_count: int = 0,
    fast_partial: bool = False,
    prior_context: str = "",
) -> str:
    """Transcribe 16 kHz 16-bit LE mono PCM using the configured Urdu ASR provider."""
    if not pcm_bytes or (os.getenv("IMDAD_ASR_STUB_SCRIPTED") != "1" and not any(pcm_bytes)):
        return ""
    provider, base_url, model_name, api_key = resolve_asr_mode()
    prompt_tail = prior_context[-160:].strip() if prior_context else ""
    prompt_text = f"{URDU_INITIAL_PROMPT} {prompt_tail}".strip()

    if provider == "openai_compat" and api_key:
        rms = _pcm16_rms(pcm_bytes)
        if base_url == GROQ_BASE and os.getenv("IMDAD_ASR_STUB_SCRIPTED") != "1" and (len(pcm_bytes) < 3200 or rms < 60.0):
            return ""
        wav_bytes = _pcm16_to_wav_bytes(pcm_bytes)

        def _call_openai_compat_asr(target_model: str, is_partial: bool) -> str:
            body, ctype = _multipart_form_data(
                {"model": target_model, "language": "ur", "temperature": "0", "prompt": prompt_text},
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
            with open_inference(req, timeout=8.0, model=target_model, speech=True, partial=is_partial) as resp:
                return json.loads(resp.read().decode("utf-8")).get("text", "").strip()

        if base_url == GROQ_BASE:
            partial_model = resolve_groq_partial_asr_model(model_name)
            if fast_partial:
                text = _call_openai_compat_asr(partial_model, True)
            else:
                try:
                    text = _call_openai_compat_asr(model_name, False)
                except OSError:
                    if partial_model != model_name:
                        text = _call_openai_compat_asr(partial_model, False)
                    else:
                        raise
        else:
            text = _call_openai_compat_asr(model_name, fast_partial)

        if rms < 180.0 and text in _SILENCE_HALLUCINATIONS:
            return ""
        return text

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
                initial_prompt=prompt_text,
                vad_filter=False,
            )
            return " ".join(s.text.strip() for s in segs).strip()

    if os.getenv("IMDAD_ASR_STUB_SCRIPTED") == "1":
        return STUB_CRASH if prior_turn_count == 0 else STUB_FIRE
    return ""


def _is_allowed_ws_origin(ws: WebSocket) -> bool:
    origin = (ws.headers.get("origin") or "").strip().rstrip("/")
    origins = [
        o.strip().rstrip("/")
        for o in getattr(ws.app.state, "frontend_origins", ())
        if o and o.strip()
    ]
    if not origin or not origins:
        return True
    if origin in origins:
        return True
    hosts = {
        h.strip()
        for h in (ws.url.netloc, ws.headers.get("x-forwarded-host", ""), ws.headers.get("host", ""))
        if h and h.strip()
    }
    for host in hosts:
        for single_host in host.split(","):
            sh = single_host.strip()
            if sh and origin in (f"https://{sh}", f"http://{sh}"):
                return True
    if origin.startswith("https://") and origin.endswith(".vercel.app"):
        origin_sub = origin.removeprefix("https://").removesuffix(".vercel.app")
        for allowed in origins:
            if allowed.startswith("https://") and allowed.endswith(".vercel.app"):
                base_sub = allowed.removeprefix("https://").removesuffix(".vercel.app")
                if base_sub and origin_sub.startswith(f"{base_sub}-"):
                    return True
    return False


async def handle_voice(ws: WebSocket) -> None:
    if not _is_allowed_ws_origin(ws):
        await ws.accept()
        await ws.send_json({"type": "error", "detail": "Origin is not permitted for voice WebSocket."})
        await ws.close(code=1008)
        return
    await ws.accept()
    connection: tuple[str, str] | None = None
    partial_task: asyncio.Task | None = None
    worker_task: asyncio.Task | None = None
    sender_task: asyncio.Task | None = None
    audio_out_queue: asyncio.Queue[bytes | None] = asyncio.Queue(maxsize=10)
    utterance_queue: asyncio.Queue[tuple[bytes, int, int, bool, str | None] | None] = asyncio.Queue()
    try:
        join = await asyncio.wait_for(ws.receive_json(), timeout=12)
        if not isinstance(join, dict) or join.get("type") != "join":
            raise HTTPException(422, "Join the case before speaking.")
        token = join.get("token")
        case_id = join.get("case_id")
        if not isinstance(token, str) or not isinstance(case_id, str):
            raise HTTPException(422, "Case ID and token are required.")

        def _auth_join() -> tuple[str, str]:
            with db_conn() as conn:
                actor = identity_from_token(conn, token, "caller", "dispatcher")
                case = pick_case_row(conn, case_id, actor)
                resolved_id = case["case_id"]
                resolved_role = actor["role"]
                if resolved_role == "caller":
                    try:
                        conn.execute("UPDATE cases SET reconnect_requested = 0 WHERE case_id = ?", (resolved_id,))
                    except sqlite3.OperationalError:
                        pass
                return resolved_id, resolved_role

        case_id, role = await asyncio.to_thread(_auth_join)
        connection = (case_id, role)
        previous = PEERS.get(connection)
        if previous is not None and getattr(previous.state, "voice_token", None) != token:
            raise HTTPException(409, "This voice role is connected in another tab.")
        ws.state.voice_token = token
        ws.state.audio_out_queue = audio_out_queue
        PEERS[connection] = ws

        if previous is not None:
            if role == "dispatcher":
                TALKING_DISPATCHERS.discard(case_id)
            try:
                await previous.close(code=1008)
            except (OSError, RuntimeError, WebSocketDisconnect):
                pass
        await ws.send_json({"type": "ready"})
        if role == "caller" and case_id in TALKING_DISPATCHERS:
            await ws.send_json({"type": "conversation", "joined": True})

        async def _audio_sender() -> None:
            while True:
                pkt = await audio_out_queue.get()
                if pkt is None:
                    break
                try:
                    await ws.send_bytes(pkt)
                except (OSError, RuntimeError, WebSocketDisconnect):
                    break

        sender_task = asyncio.create_task(_audio_sender())
        other = "dispatcher" if role == "caller" else "caller"
        asr_provider, _, _, _ = resolve_asr_mode()
        partial_step = 96000 if asr_provider == "openai_compat" else 40000
        call_start_ms = int(time.monotonic() * 1000)
        active = False
        turn_start_ms = 0
        pcm_buffer = bytearray()
        speech_buf = bytearray()
        preroll = bytearray()
        in_speech = False
        speech_bytes = 0
        silence_bytes = 0
        seg_start_ms = 0
        flushed_live_segments = False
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

        async def _utterance_worker() -> None:
            nonlocal last_partial_text
            while True:
                item = await utterance_queue.get()
                if item is None:
                    break
                audio, s_ms, e_ms, receipt, recording_id = item
                try:
                    if receipt:
                        try:
                            recording_id, new_clip = await asyncio.to_thread(store_voice_note, case_id, recording_id, audio)
                        except ValueError as error:
                            await ws.send_json({"type": "error", "detail": str(error)})
                            continue
                        if not new_clip:
                            await ws.send_json({"type": "turn_saved"})
                            continue
                        await ws.send_json({"type": "turn_received"})

                    with db_conn() as conn:
                        rows = conn.execute("SELECT role, text FROM turns WHERE case_id = ? ORDER BY seq", (case_id,)).fetchall()
                        prior_count = len(rows)
                        prior_context = next((r["text"] for r in reversed(rows) if r["role"] == "caller" and r["text"]), "")

                    try:
                        transcript = await asyncio.to_thread(transcribe_pcm_16k, audio, prior_count, False, prior_context)
                    except (OSError, ValueError):
                        if receipt:
                            await ws.send_json({"type": "turn_saved"})
                        else:
                            await relay_voice(ws, {
                                "type": "error",
                                "detail": "Transcription is unavailable. Rejoin voice to retry or send a typed report.",
                            })
                        continue

                    if transcript:
                        saved_recording_id = recording_id
                        if not receipt and len(audio) >= 6400:
                            try:
                                saved_recording_id, _ = await asyncio.to_thread(store_voice_note, case_id, None, audio)
                            except ValueError:
                                pass

                        def persist_turn():
                            with db_conn() as conn:
                                return add_turn_tx(
                                    conn, case_id, "caller", "voice", transcript,
                                    start_ms=s_ms, end_ms=e_ms, assess_fn=None,
                                    recorded_note=receipt or bool(saved_recording_id), recording_id=saved_recording_id,
                                )

                        turn = await asyncio.to_thread(persist_turn)
                        peer_sock = PEERS.get((case_id, other))
                        if receipt:
                            await ws.send_json({"type": "turn_saved"})
                        if not last_partial_text:
                            await relay_voice(peer_sock, {"type": "partial", "text": transcript[:24]})
                        last_partial_text = ""
                        await relay_voice(peer_sock, {"type": "final", "turn": turn})

                        def reassess_live():
                            with db_conn() as conn:
                                turns = get_turns(conn, case_id)
                                latest = get_latest_assessment(conn, case_id)
                                next_rev = 1 + (latest["revision"] if latest else 0)
                            result = assess_turns(turns, next_rev)
                            if result is None:
                                return None
                            with db_conn() as conn, immediate_tx(conn):
                                cur = get_latest_assessment(conn, case_id)
                                rev = 1 + (cur["revision"] if cur else 0)
                                result["revision"] = rev
                                save_assessment(conn, case_id, result)
                            return rev

                        if utterance_queue.empty():
                            rev = await asyncio.to_thread(reassess_live)
                            if rev is not None:
                                await relay_voice(PEERS.get((case_id, other)), {"type": "case_updated", "revision": rev})
                        elif saved_recording_id:
                            await relay_voice(peer_sock, {"type": "case_updated", "revision": 0})
                    elif receipt:
                        await ws.send_json({"type": "turn_saved"})
                except (OSError, RuntimeError, WebSocketDisconnect):
                    pass

        if role == "caller":
            worker_task = asyncio.create_task(_utterance_worker())

        while True:
            message = await ws.receive()
            if message["type"] == "websocket.disconnect" or PEERS.get(connection) is not ws:
                break
            peer = PEERS.get((case_id, other))

            chunk = message.get("bytes")
            if chunk is not None:
                if active and len(chunk) % 2 == 0:
                    enqueue_peer_audio(peer, chunk)
                    if role == "caller":
                        if len(pcm_buffer) + len(chunk) <= MAX_VOICE_BYTES:
                            pcm_buffer.extend(chunk)
                        now_ms = max(0, int(time.monotonic() * 1000) - call_start_ms)
                        rms = _pcm16_rms(chunk)
                        if rms >= 220.0:
                            if not in_speech:
                                in_speech = True
                                speech_buf = bytearray(preroll)
                                speech_bytes = 0
                                silence_bytes = 0
                                seg_start_ms = now_ms
                                last_partial_bytes = 0
                            speech_buf.extend(chunk)
                            speech_bytes += len(chunk)
                            silence_bytes = 0
                        else:
                            preroll.extend(chunk)
                            if len(preroll) > 3200:
                                del preroll[: len(preroll) - 3200]
                            if in_speech:
                                speech_buf.extend(chunk)
                                silence_bytes += len(chunk)

                        if in_speech:
                            if (
                                asr_provider != "stub"
                                and len(speech_buf) - last_partial_bytes >= partial_step
                                and (partial_task is None or partial_task.done())
                            ):
                                last_partial_bytes = len(speech_buf)
                                partial_task = asyncio.create_task(_emit_partial(bytes(speech_buf)))

                            if (silence_bytes >= 22400 and speech_bytes >= 11200) or len(speech_buf) >= 224000:
                                utterance_queue.put_nowait((bytes(speech_buf), seg_start_ms, now_ms, False, None))
                                speech_buf.clear()
                                in_speech = False
                                speech_bytes = 0
                                silence_bytes = 0
                                last_partial_bytes = 0
                                flushed_live_segments = True
                                pcm_buffer.clear()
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
                        TALKING_DISPATCHERS.add(case_id)
                        def _mark_call_answered() -> None:
                            try:
                                with db_conn() as conn:
                                    append_event(conn, case_id, "call_answered", "dispatcher")
                            except sqlite3.OperationalError:
                                pass
                        await asyncio.to_thread(_mark_call_answered)
                else:
                    TALKING_DISPATCHERS.discard(case_id)
                    active = False
                    pcm_buffer.clear()
                await ws.send_json({"type": "conversation", "joined": joined})
                await relay_voice(peer, {"type": "conversation", "joined": joined})
            elif cmd == "turn_start":
                if role == "dispatcher" and case_id not in TALKING_DISPATCHERS:
                    continue
                active = True
                pcm_buffer.clear()
                speech_buf.clear()
                preroll.clear()
                in_speech = False
                speech_bytes = 0
                silence_bytes = 0
                flushed_live_segments = False
                last_partial_bytes = 0
                last_partial_text = ""
                turn_start_ms = max(0, int(time.monotonic() * 1000) - call_start_ms)
            elif cmd == "turn_end" and active:
                active = False
                if partial_task is not None and not partial_task.done():
                    partial_task.cancel()
                partial_task = None
                turn_end_ms = max(turn_start_ms, int(time.monotonic() * 1000) - call_start_ms)
                if role == "caller":
                    receipt = control.get("receipt") is True
                    recording_id = control.get("recording_id")
                    if not isinstance(recording_id, str) or len(recording_id) > 64:
                        recording_id = None
                    if receipt:
                        audio = bytes(pcm_buffer)
                    elif in_speech and speech_bytes >= 6400:
                        audio = bytes(speech_buf)
                    elif not flushed_live_segments and len(pcm_buffer) > 0:
                        audio = bytes(pcm_buffer)
                    else:
                        audio = b""
                    s_ms = seg_start_ms if in_speech else turn_start_ms
                    if receipt or audio:
                        utterance_queue.put_nowait((audio, s_ms, turn_end_ms, receipt, recording_id))
                pcm_buffer.clear()
                speech_buf.clear()
                preroll.clear()
                in_speech = False
                speech_bytes = 0
                silence_bytes = 0
                flushed_live_segments = False
    except (OSError, TimeoutError, WebSocketDisconnect, RuntimeError):
        pass
    except (HTTPException, TypeError, ValueError, AttributeError, sqlite3.Error) as error:
        await relay_voice(ws, {"type": "error", "detail": getattr(error, "detail", "Invalid voice message.")})
        try:
            await ws.close(code=1008)
        except (OSError, RuntimeError, WebSocketDisconnect):
            pass
    finally:
        if partial_task is not None and not partial_task.done():
            partial_task.cancel()
        if sender_task is not None:
            try:
                audio_out_queue.put_nowait(None)
            except asyncio.QueueFull:
                sender_task.cancel()
            else:
                try:
                    await asyncio.wait_for(sender_task, timeout=0.5)
                except Exception:
                    sender_task.cancel()
        if worker_task is not None:
            utterance_queue.put_nowait(None)
            try:
                await asyncio.wait_for(worker_task, timeout=1.5)
            except Exception:
                worker_task.cancel()
        if connection is not None and PEERS.get(connection) is ws:
            PEERS.pop(connection, None)
            if connection[1] == "dispatcher":
                TALKING_DISPATCHERS.discard(connection[0])

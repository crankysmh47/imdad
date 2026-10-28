# Imdad System Architecture

Imdad is a real-time, AI-assisted emergency dispatch and incident coordination platform designed to integrate into emergency response centers (such as Rescue 1122 desks in Rawalpindi and Islamabad).

## High-Level Topology

```mermaid
flowchart LR
    subgraph Clients["Browser Clients (Vercel Static ESM)"]
        Caller["Caller Portal (#caller)\nVoice / Text / GPS / Tracker"]
        Dispatcher["Dispatcher Desk (#dispatcher)\nQueue / AI Evidence / 3D & 2D Map"]
        Crew["Field Crew (#crew)\nMobile Assignment & Status"]
    end

    subgraph Backend["FastAPI Backend (HF Docker Space)"]
        API["REST API (/api/v1/*)\nAuth, Cases, Actions, Routing"]
        WS["Voice WebSocket (/api/v1/voice)\n16kHz PCM Relay & Receipts"]
        Assess["AI Triage & Rules Engine\n(backend/assess.py)"]
        DB[("SQLite Store\nCases, Turns, Events, Units")]
    end

    subgraph External["AI & Geo Services"]
        ASR["Groq Whisper Large V3\n(Urdu / English ASR)"]
        LLM["Groq Qwen 3.8 27B / GPT-OSS 120B\n(Structured Assessment)"]
        TTS["Piper Urdu TTS\n(ur_PK-fasih-medium)"]
        OSRM["OSRM Routing\n(Driving ETAs & Geometry)"]
    end

    Caller <-->|"HTTPS + WSS"| API
    Caller <-->|"16kHz PCM"| WS
    Dispatcher <-->|"HTTPS + WSS"| API
    Dispatcher <-->|"Live Audio"| WS
    Crew <-->|"HTTPS"| API

    API --> DB
    WS --> ASR
    WS --> TTS
    ASR --> Assess
    Assess --> LLM
    API --> OSRM
```

## Core Components

| Layer | Path | Responsibility |
| --- | --- | --- |
| **Frontend Shell & Views** | `web/js/views/` | Role-based views (`landing-view.js`, `caller-view.js`, `crew-view.js`, `legal-views.js`, `shell.js`) with zero build step. |
| **Dispatcher Workbench** | `web/js/dispatcher/` | Queue table (`queue-pane.js`), AI evidence & unit panel (`analysis-pane.js`), voice monitor (`voice-strip.js`, `waveform.js`), locating choreography (`locating-sequence.js`, `gazetteer.json`). |
| **Mapping & Offline Atlas** | `web/js/core/brand-map-2d.js`, `web/maps/` | Leaflet + MapLibre GL JS vector/raster maps with a bundled Twin Cities fallback atlas (`twincities-low.webp`). |
| **Audio Transport** | `web/js/audio/` | `AudioWorklet` / `ScriptProcessor` 16 kHz mono signed 16-bit LE PCM capture, gapless playback, and WAV voice-note recording. |
| **API & Auth** | `backend/api.py`, `backend/db.py` | Scoped bearer tokens, HMAC-signed 24h staff sessions, idempotent `action_id` writes, atomic unit reservation, and SQLite persistence. |
| **AI Pipeline** | `backend/voice.py`, `backend/groq_io.py`, `backend/assess.py` | Full-duplex voice relay, Groq multi-key rotation, Urdu ASR (`whisper-large-v3` / `whisper-large-v3-turbo`), structured LLM triage (`qwen/qwen3.8-27b` with `openai/gpt-oss-120b` fallback), and quote validation. |
| **Routing & TTS** | `backend/routing.py`, `backend/readback.py` | OSRM driving ETA & GeoJSON route geometry, plus local Piper Urdu/English speech synthesis for readback. |
| **Fixture & Contract** | `mock/api.py`, `contracts/v1.md` | In-memory fixture server implementing the exact `/api/v1` contract for local evaluation and automated smoke tests. |

## Voice & AI Triage Pipeline

1. **Audio Capture:** The caller's browser streams 16 kHz mono PCM over `WS /api/v1/voice` (or uploads a WAV note via `POST /cases/{case_id}/voice-notes/{recording_id}`).
2. **Speech-to-Text:** `backend/voice.py` forwards audio chunks to Groq `whisper-large-v3-turbo` for fast provisional partials and `whisper-large-v3` on turn end for final Urdu/English transcripts.
3. **Structured Assessment:** Final caller turns trigger `backend/assess.py`, which prompts the LLM (`qwen/qwen3.8-27b`, falling back to `openai/gpt-oss-120b` or deterministic rules if unavailable) to produce:
   - `tags` (`crash`, `medical`, `fire`, `other`)
   - `hazards` (`injury`, `fire`, `trapped` ∈ `{reported, denied, unknown}`)
   - `place_text`, `affected` count, `urgency`, and `resources`
   - `evidence`: verbatim quotes tied to exact turn `seq` numbers.
4. **Dispatcher Verification:** The dispatcher desk highlights location phrases against `web/data/gazetteer.json`, confirms the caller's pin (`confirm_pin`), and approves a ranked unit (`approve`), which atomically reserves the unit in SQLite.

## Security, Scoping, and Privacy

- **Desk Isolation:** Dispatchers authenticate to a specific geographic desk (`rawalpindi` or `islamabad`) and can only view or manage cases and units within their desk.
- **Role-Scoped Payloads:** Tracking links (`/?track=<token>&case=<id>#caller`) receive public status and route progress only—witness coordinates, raw caller turns, internal assessments, and audit events are redacted.
- **Idempotent Writes:** Mutating case/crew actions require a client-generated UUID (`action_id`) so network retries never duplicate dispatches or state transitions.

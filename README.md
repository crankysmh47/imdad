# Imdad

**AI-assisted emergency dispatch and incident coordination system** designed for integration into emergency response desks (such as Rescue 1122 operations across Rawalpindi and Islamabad).

Imdad combines bilingual Urdu/English voice and text intake, AI-powered speech recognition and incident triage, map-first pin verification, OSRM route estimation, and real-time multi-role coordination across callers, dispatchers, and field crews.

## Live Deployment

- **Web Application (Vercel):** https://imdad-dispatch.vercel.app
- **Backend API & WebSocket (Hugging Face Space):** https://hank47-imdad.hf.space
- **Backend Health Check:** https://hank47-imdad.hf.space/api/v1/health

> [!NOTE]
> The public deployment runs with seeded demonstration rosters (`rawalpindi` and `islamabad` desks, crew IDs such as `RWP-A1` / `RWP-A2` / `ISB-A2`) and simulated WhatsApp/agency notifications so evaluators can test the full workflow safely without triggering live emergency lines. Shared demo passcode: `imdad`.

## How AI & Dispatch Work Together

1. **Multimodal Caller Intake (Urdu & English):** Callers report an incident by voice (live full-duplex WebSocket stream or recorded voice note), text, or scene photos, and place an incident pin on the map (or share live GPS).
2. **Real-Time Urdu ASR (`Whisper Large V3`):** Spoken caller turns are streamed as 16 kHz mono PCM over `/api/v1/voice` and transcribed in real time using Groq `whisper-large-v3-turbo` (partials) and `whisper-large-v3` (final turns).
3. **AI Incident Assessment (`Qwen 3.8 27B` / `GPT-OSS 120B`):** Final caller turns are analyzed by Groq (`qwen/qwen3.8-27b` primary, `openai/gpt-oss-120b` fallback) to extract structured incident tags, affected counts, hazard states (`injury`, `fire`, `trapped` as `reported`, `denied`, or `unknown`), landmark text, urgency, and **verbatim evidence quotes** linked to source turns.
4. **Human-in-the-Loop Dispatch:** AI never dispatches autonomously. Dispatchers review the transcript, linked evidence quotes, and ranked unit candidates (via OSRM driving ETAs), confirm the scene pin, and approve or override unit assignments with an audit trail.
5. **Field Crew & Citizen Live Tracking:** Assigned crews receive mobile turn-by-turn dispatch cards and update status (`acknowledge` → `depart` → `arrive` → `clear`). Callers track unit progress on a live map and receive a scoped tracking link / simulated WhatsApp update.

## Screenshots

### Overview & Role Portal
![Imdad Landing Overview](docs/screenshots/01_landing_overview.png)

### Civilian Incident Intake (Map-First + Voice & Text)
![Civilian Incident Intake](docs/screenshots/03_civilian_intake_desktop.png)

### Dispatcher Workstation (AI Evidence, Urdu Transcript & Map)
![Dispatcher AI Evidence and Map](docs/screenshots/05_dispatcher_ai_evidence_en.png)

### Citizen Live Incident Tracker
![Citizen Live Incident Tracker](docs/screenshots/10_citizen_live_tracker_desktop.png)

## Documentation

- [System Architecture](docs/ARCHITECTURE.md) — End-to-end architecture, voice/AI pipeline, data model, and deployment topology.
- [Architecture Decisions](docs/DECISIONS.md) — Key engineering and safety design choices.
- [Integration Contract (`v1`)](contracts/v1.md) — Shared HTTP `/api/v1` and WebSocket `/api/v1/voice` specification.
- [Walkthrough Guide](web/DEMO.md) — Step-by-step multi-role verification scenario.
- [Benchmarks](backend/BENCHMARK_RESULTS.md) — Urdu ASR, LLM assessment, and OSRM latency measurements.
- [Software Requirements](docs/Imdad%20SRS.docx) & [Project Guide](docs/Imdad%20Project%20Guide.docx) — Original specification and background.

## Run Locally

Use Python 3.11 or newer. From the repository root on Windows:

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python run.py
```

On macOS or Linux, use `.venv/bin/python`. Open `http://127.0.0.1:8000` and select **Run the 60-second demo** (passcode: `imdad`). This starts the three role views backed by the in-memory fixture API.

For the live SQLite + AI backend, copy `.env.example` to `.env`, set `IMDAD_PASSCODE` and `GROQ_API_KEY` (or `GROQ_API_KEYS` for key rotation), and run:

```powershell
.\.venv\Scripts\python run.py --live --port 8001
```

Open `http://127.0.0.1:8001` in separate browser sessions for the caller, dispatcher (`rawalpindi` or `islamabad`), and crew (`RWP-A2`, `ISB-A2`, etc.).

## Verify the App

```powershell
.\.venv\Scripts\python checks/smoke.py
.\.venv\Scripts\python backend/verify.py
uv run --with httpx --with-requirements requirements.txt python checks/location.py
node --test web/tests/run_tests.mjs
```

## Deploy Separately

- **Backend (Hugging Face Docker Space):** Upload `Dockerfile`, `requirements.txt`, `run.py`, `location_support.py`, `backend/`, `mock/`, and `web/data/gazetteer.json` using [the Space card](deploy/space/README.md) as `README.md`. Configure `IMDAD_PASSCODE` and `GROQ_API_KEY` / `GROQ_API_KEYS` as Space secrets, and set `IMDAD_API_ONLY=1` and `IMDAD_FRONTEND_ORIGINS` to your Vercel origin.
- **Frontend (Vercel):** Stage and deploy the zero-build static frontend from the repository root:

```powershell
$stage = node deploy/vercel.mjs https://hank47-imdad.hf.space
vercel link --cwd $stage --project imdad-dispatch --yes
vercel deploy --cwd $stage --prebuilt --prod --yes
```

## External Libraries and Services

- **Backend & AI:** FastAPI, Uvicorn, SQLite, Groq (`whisper-large-v3`, `whisper-large-v3-turbo`, `qwen/qwen3.8-27b`, `openai/gpt-oss-120b`), Piper TTS (`ur_PK-fasih-medium` for Urdu readback), and OSRM for road routing.
- **Frontend & Mapping:** Vanilla ES Modules (zero build step), Leaflet, MapLibre GL JS, OpenStreetMap data, OpenFreeMap/OpenMapTiles vector tiles, and a bundled Twin Cities offline atlas. See [frontend attributions](web/ATTRIBUTIONS.md).

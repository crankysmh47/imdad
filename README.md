# Imdad

[Open the hosted training demo](https://imdad-dispatch.vercel.app). The caller opens without a sign-in. Use `rawalpindi` or `islamabad` at a dispatcher desk. Crew members use their assigned unit ID. The shared demo passcode is `imdad`.

Imdad is a training prototype for dispatch desks in Rawalpindi and Islamabad. A caller describes a fictional incident in Urdu and places a scene pin. The dispatcher reviews the report and approves a proposed response. The caller follows the test crew's status on a map and can open a simulated WhatsApp update.

## Start here

- [Software requirements](docs/Imdad%20SRS.docx) covers the scope and acceptance scenarios.
- [Project guide](docs/Imdad%20Project%20Guide.docx) covers data sources, decisions and the pitch.
- [Parallel build plan](docs/BUILD.md) sets the current owners and milestones. It supersedes the ownership and integration seam on pages 6–7 of the Word project guide.
- [Integration contract](contracts/v1.md) defines the shared HTTP and audio interface.

## Run locally

Use Python 3.11 or newer. From the repo root on Windows:

```powershell
python -m venv .venv
.\.venv\Scripts\python -m pip install -r requirements.txt
.\.venv\Scripts\python run.py
```

On macOS or Linux use `.venv/bin/python` in place of the Windows executable. Open http://127.0.0.1:8000 and choose **Run the 60-second demo**. Enter the fixture passcode `imdad`. The app serves the three role views and a demo API that uses scripted Urdu transcripts and an in-memory store.

For the live SQLite backend, copy `.env.example` to `.env` if needed and set `IMDAD_PASSCODE` and `GROQ_API_KEY`. Keep the key in the backend environment. Start the backend and frontend together with:

```powershell
.\.venv\Scripts\python run.py --live --port 8001
```

Open http://127.0.0.1:8001. Use separate browser sessions for the caller, dispatcher and crew. Dispatcher IDs are `rawalpindi` and `islamabad`. Sign in as crew with the assigned unit ID. Follow the [Faizabad walkthrough](web/DEMO.md) for the spoken crash and fire escalation.

## Verify the app

```powershell
.\.venv\Scripts\python checks/smoke.py
.\.venv\Scripts\python backend/verify.py
uv run --with httpx --with-requirements requirements.txt python checks/location.py
node --test web/tests/run_tests.mjs
```

Use the [walkthrough](web/DEMO.md) for the browser checks. Agency integrations and WhatsApp are simulated in both modes.

## Deploy separately

Upload `Dockerfile`, `requirements.txt`, `run.py`, `location_support.py`, `backend/`, `mock/` and `web/data/gazetteer.json` to the Imdad Docker Space. Use [the Space card](deploy/space/README.md) as its root `README.md`. Set `IMDAD_PASSCODE` and the Groq credentials as Space secrets. Set `IMDAD_API_ONLY=1` and `IMDAD_FRONTEND_ORIGINS` to the allowed Vercel origins. Use `/api/v1/health` to check readiness. The default Docker filesystem is ephemeral on Spaces.

Build and deploy the static frontend from the repository root with the Vercel CLI:

```powershell
$stage = node deploy/vercel.mjs https://your-space.hf.space
vercel link --cwd $stage --project imdad-dispatch --yes
vercel deploy --cwd $stage --prebuilt --prod --yes
```

The browser connects to the configured backend for both HTTPS requests and voice WebSockets. The public frontend package contains the backend URL and static assets. For multiple Groq credentials, set the backend-only `GROQ_API_KEYS` secret to a comma-separated list. Credential rollover can recover from a rejected key. Rate-limit cooldowns apply across keys for the same Groq organization. The Docker image includes the Piper Pakistani Urdu Fasih model for readback. For native local synthesis, install `piper-tts==1.4.1` and set `IMDAD_URDU_VOICE` to the pinned model path with its matching JSON configuration alongside it.

## External libraries and services

The app uses FastAPI and Uvicorn, Python's SQLite bindings, Groq for Whisper Large V3 and GPT-OSS 120B, and OSRM for driving estimates. The frontend uses Leaflet and MapLibre with OpenStreetMap data, OpenFreeMap and OpenMapTiles vector tiles, and a bundled Twin Cities atlas. See [frontend attributions](web/ATTRIBUTIONS.md) for licenses and service details.

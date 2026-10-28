# Architecture & Design Decisions

This document records the key engineering decisions made in building Imdad for emergency dispatch integration.

## 1. Human-in-the-Loop AI Dispatch (No Autonomous Reservation)

- **Decision:** AI models (`whisper-large-v3`, `qwen/qwen3.8-27b`, `openai/gpt-oss-120b`) propose structured incident assessments, hazard states, and resource needs with verbatim evidence quotes, but **never** reserve or dispatch a unit automatically.
- **Rationale:** Emergency dispatch is safety-critical; ASR misrecognitions (especially in noisy environments or code-switched Urdu/English) and ambiguous negations require human verification.
- **Consequence:** Every dispatch requires explicit `confirm_pin` and `approve` actions from an authenticated dispatcher, with atomic SQLite reservation (`409 Conflict` on concurrent booking) and full audit logging (`events`).

## 2. Shared `/api/v1` Contract Across Fixture and Live Modes

- **Decision:** Both the in-memory mock (`mock/api.py`) and the production SQLite + Groq + OSRM backend (`backend/api.py`) implement the exact same [v1 contract](../contracts/v1.md).
- **Rationale:** Enables zero-cost local development, deterministic 60-second walkthroughs, and automated contract verification (`checks/smoke.py`) without requiring live Groq API keys or OSRM access.

## 3. Zero-Build Static Frontend + Split Deployment

- **Decision:** The frontend (`web/`) uses native ES Modules with vendored dependencies (`Leaflet`, `MapLibre GL JS`, local `.woff2` fonts) and no bundler/transpiler, deployed to Vercel while the stateful Python backend runs on a Hugging Face Docker Space.
- **Rationale:** Eliminates build-toolchain drift, keeps deployment fast (`deploy/vercel.mjs` injects `web/api-origin.js` at stage time), and allows the backend to maintain persistent WebSocket connections and SQLite state independently of static edge hosting.

## 4. Bilingual Urdu/English & Offline Atlas Fallback

- **Decision:** The UI supports instant `EN` / `اردو` (RTL with `Noto Nastaliq Urdu` and `<bdi>` isolation) and bundles a local Twin Cities gazetteer (`web/data/gazetteer.json`) plus a fallback raster atlas (`web/maps/twincities-low.webp`).
- **Rationale:** Dispatchers and callers in Rawalpindi/Islamabad frequently mix Urdu and English landmarks, and external map tile providers may throttle or fail during network degradation.

## 5. Multi-Key Groq Rotation & Local Piper TTS

- **Decision:** `backend/config.py` and `backend/groq_io.py` support comma-separated `GROQ_API_KEYS` with rate-limit cooldown tracking, paired with local Piper (`ur_PK-fasih-medium`) inside the Docker image for Urdu readback.
- **Rationale:** Separates credential rollover from organization-level rate limits on Groq and ensures Urdu readback synthesis works locally without external TTS latency.

# Nida-Grid Frontend Contract Notes

Notes for the backend owner regarding gaps or clarifications between `contracts/v1.md` and UI requirements. Frontend never invents endpoints, fields, or WebSocket message types; each item below documents the contract-compliant client-side behavior used in `web/`.

1. **Incident type on case creation (`POST /api/v1/cases`)**
   - `contracts/v1.md` accepts `{desk, pin, witness_pin, text}` with no dedicated `incident_type` field.
   - **Client handling:** Caller selects an incident tile (Crash, Fire, Medical, Other) which helps pre-structure or tag the submitted `text` (preserving Urdu/English description without altering server parsing) while sending only the documented four fields.

2. **Queue metadata in `GET /api/v1/cases`**
   - `GET /api/v1/cases` returns `{cases: [{case_id, desk, status, created_at}]}` without `urgency`, `tags`, `pin`, or `place_text`.
   - **Client handling:** The dispatcher workstation fetches `GET /api/v1/cases/{case_id}` (cached and throttled per poll cycle) to sort the queue by urgency/status and display type pictograms and landmarks. Adding optional summary fields (`urgency`, `tags`, `place_text`, `pin_confirmed`, `updated_at`) to `GET /api/v1/cases` would reduce polling requests at scale.

3. **AI confidence & location candidates in `assessment`**
   - `assessment` provides `{revision, through_seq, tags, place_text, affected, hazards, action, urgency, resources, rules, evidence}` without numeric confidence scores or candidate coordinate arrays. Also, `mock/api.py` sets `place_text: null`.
   - **Client handling:** No synthetic confidence is shown for API fields. When the API provides `pin` (and `place_text` if non-null), those take priority. For voice/text location resolution and locating-animation candidates, the client matches against a locally vendored Twin Cities gazetteer (`web/data/gazetteer.json`) explicitly labeled **"Training gazetteer"**.

4. **Route geometry & distance on `candidates` vs `assignments`**
   - `Candidate` objects provide `{unit_id, capability, start, eta_seconds, source}` without road geometry, road distance, or alternate routes. `Assignment` objects provide `route` (GeoJSON LineString, 2-point straight line in fixture mode or road geometry in live OSRM mode).
   - **Client handling:** For unassigned selected candidates (and 2-point fixture routes), the map renders a curved preview path clearly labeled **"Simulated route (training demo)"**. Alternate route comparisons are omitted unless supplied by the API. Straight-line Haversine distance is only displayed if clearly labeled as air-line/approximate or omitted when road distance is unavailable.

5. **Busy / ineligible roster units in `candidates`**
   - `GET /api/v1/cases/{case_id}` filters `candidates` to available units only after `pin_confirmed` is true, omitting busy units (`RWP-A3`, `ISB-A3`) from the payload.
   - **Client handling:** In `fixture` mode (reported by `GET /api/v1/health`), the dispatcher panel displays known busy fixture units (`RWP-A3` / `ISB-A3`) and any declined units in a clearly separated non-assignable **"Unavailable (training roster)"** section so operators see why closer busy units were excluded. In `live` mode, only API-returned candidates and case assignments are rendered.

6. **Dispatcher pin override (`confirm_pin` vs `set_pin`)**
   - `contracts/v1.md` states `set_pin` is caller-only and `confirm_pin` accepts no coordinates.
   - **Client handling:** Dispatchers confirm the caller's pin via `confirm_pin`. For accessibility and unresolved-location workflows, the dispatcher can place a local review pin (via map click or coordinate form fields), explicitly labeled **"Local reference marker (caller pin unchanged per contract)"**, and prompt the caller to update their pin.

7. **Voice channel role behavior (`WS /api/v1/voice`)**
   - Per `contracts/v1.md`, only caller turns produce ASR `partial`/`final` events; dispatcher speech is relayed to the caller and never sent to ASR.
   - **Client handling:** The dispatcher voice strip connects as `dispatcher` over `/api/v1/voice`, streams 16 kHz mono signed 16-bit LE PCM on push-to-talk, and plays incoming caller PCM while rendering `partial`/`final` transcripts. In `fixture` mode only, an optional **"Training demo: trigger scripted caller turn"** action (also used by the 60-second demo walkthrough) drives a genuine `/api/v1/voice` caller peer socket using the demo case's caller token so judges can experience the full voice-to-map locating sequence on a single screen without altering the protocol.

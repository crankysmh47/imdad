# Nida-Grid Frontend Contract Notes

These notes describe client behavior and the additive voice receipt and location interfaces.

## Voice receipts and live GPS

- A caller can request a recording receipt by adding `receipt: true` to the WebSocket `turn_end` message. `turn_received` acknowledges the upload and `turn_saved` confirms the final transcript is stored. A retry for the same recording ticket returns the existing receipt. Ordinary call clients can omit the flag.
- A final voice turn containing one recognized Twin Cities landmark can supply the initial unconfirmed scene pin. The case view labels it with `spoken_scene`. A caller pin takes precedence. The dispatcher must confirm the scene before assigning a unit.
- The caller posts to `/cases/{case_id}/location`. Crew can post to `/crew/assignments/{assignment_id}/location` during their own acknowledged, en route or arrived assignment. Both require the corresponding bearer token and accept `{point:[longitude,latitude]}` or `{point:null}` to stop. The latest fix expires after 30 seconds without updates and is held in memory by the app process. Use one worker or a shared ephemeral store.
- Authorized views expose live fixes as `caller_gps` and `assignments[].crew_gps`. Each has `point` and `at` fields. Scoped tracking links show response status and estimated routes without device GPS.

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
   - **Client handling:** Fixture previews are labeled **"Simulated route (training demo)"**. Live maps draw assignment geometry from the API and omit the line when geometry is unavailable. Straight-line distance is labeled as approximate air distance.

5. **Busy / ineligible roster units in `candidates`**
   - `GET /api/v1/cases/{case_id}` filters `candidates` to available units only after `pin_confirmed` is true, omitting busy units (`RWP-A3`, `ISB-A3`) from the payload.
   - **Client handling:** In `fixture` mode (reported by `GET /api/v1/health`), the dispatcher panel displays known busy fixture units (`RWP-A3` / `ISB-A3`) and any declined units in a clearly separated non-assignable **"Unavailable (training roster)"** section so operators see why closer busy units were excluded. In `live` mode, only API-returned candidates and case assignments are rendered.

6. **Dispatcher pin override (`confirm_pin` vs `set_pin`)**
   - `contracts/v1.md` states `set_pin` is caller-only and `confirm_pin` accepts no coordinates.
   - **Client handling:** Dispatchers confirm the caller's pin via `confirm_pin`. For accessibility and unresolved-location workflows, the dispatcher can place a local review pin (via map click or coordinate form fields), explicitly labeled **"Local reference marker (caller pin unchanged per contract)"**, and prompt the caller to update their pin.

7. **Voice channel role behavior (`WS /api/v1/voice`)**
   - Per `contracts/v1.md`, only caller turns produce ASR `partial`/`final` events; dispatcher speech is relayed to the caller and never sent to ASR.
   - **Client handling:** The dispatcher connects as a passive listener over `/api/v1/voice`, plays incoming 16 kHz PCM and displays provisional and final transcripts. The fixture walkthrough can drive the socket with the demo caller's token.

The live dispatcher also supports the existing `GET /handover` endpoint and `link_case` action when the server offers related cases.

# Nida-Grid Frontend Progress Ledger (`track/frontend`)

Last verified: 2026-11-28 (Baseline audit before implementation)

## Resume Audit Findings
- Branch: `track/frontend` was at starter commit `946ec15` ("Initialize Nida-Grid contract, fixture API, console, and parallel build plan") with zero prior frontend commits, clean working tree, no stashes.
- Baseline health: `.venv` created, `requirements.txt` installed, `python checks/smoke.py` **PASSED** (all 7 fixture checks green).
- Existing `web/`: starter contract console only (`index.html`, `styles.css`, `app.js`). No role-based hash routing, no maps, no audio capture/PCM encoder, no i18n, no vendored libraries.

---

## Section C — Baseline Frontend Scope

### Milestone 1: Design System, Shared Components & Caller Intake
- [x] **DONE** Design tokens (deep green, amber, warm off-white, rust-red marker, sharp corners, condensed grotesque display face, mono for IDs/times/coords/numbers, tonal steps, hairline borders, 120/200/320ms motion) (`web/styles/tokens.css`, `web/styles/base.css`)
- [x] **DONE** Vendored libraries & fonts under `web/vendor/` (Leaflet 1.9.4, MapLibre GL JS 4.7.1, Barlow Condensed, IBM Plex Sans, IBM Plex Mono, Noto Nastaliq Urdu + licenses & `web/ATTRIBUTIONS.md`)
- [x] **DONE** Core architecture modules (`api.js`, `store.js`, `router.js`, `i18n.js`, `icons.js`, `utils.js`)
- [ ] **TODO** Custom incident tiles with inline SVG pictograms and radiogroup semantics
- [ ] **TODO** Caller report form wired to `/api/v1/cases` (incident type, details, desk auto-suggestion from pin + manual override, scene pin, witness pin, Leaflet 2D map, submit, success state with human case number)
- [ ] **TODO** Caller validation, double-submit protection, error mapping, persistent tappable "Life-threatening emergency? Call 1122", Urdu RTL across caller flow

### Milestone 2: Staff Auth, Dispatcher Core & Voice Transport
- [ ] **TODO** Staff login & session handling (`POST /api/v1/session`, 401 expiry recovery, desk/crew role guards)
- [ ] **TODO** Dispatcher queue with elapsed timers, urgency sort, new-case highlight
- [ ] **TODO** Case detail with evidence quotes, provisional vs final Urdu transcript, ranked units, confirm pin, approve, manual override with reason, close/refer/reopen
- [x] **DONE** Voice push-to-talk (16 kHz mono signed 16-bit LE PCM over `/api/v1/voice`, AudioWorklet + ScriptProcessor fallback, gapless 16 kHz playback, reconnect) (`web/js/audio/*`)
- [ ] **TODO** Keyboard shortcuts (`A`, `Up`/`Down`, `Cmd/Ctrl+K` command palette, `?` shortcut sheet, `Space` PTT)

### Milestone 3: Crew Mobile View, Caller Tracker & Conflicts
- [ ] **TODO** Mobile crew view (`#crew`): login by crew ID, assignment card, Leaflet route map, hazards, accept/decline, status progression (`acknowledge -> depart -> arrive -> clear`), busy-unit state
- [ ] **TODO** Caller live tracker (`/?track=...&case=...#caller`): timeline, ETA, Leaflet map, clearly labeled simulated WhatsApp preview, refresh persistence, reconnect prompt
- [ ] **TODO** Conflict states (declined, unit busy, simultaneous action / 409, stale revision, expired 401) with clear inline recovery actions

### Milestone 4: Demo, Legal, Credits & Polish
- [ ] **TODO** Repeatable 60-second / 2-minute demo walkthrough for Faizabad crash -> ambulance -> fire -> fire unit scenario
- [ ] **TODO** Credits & `web/ATTRIBUTIONS.md`, Privacy page (`#privacy`), Demo Terms page (`#terms`), Credits page (`#credits`)
- [ ] **TODO** Responsive pass (360, 390, 768, 1024, 1440, 2560), keyboard-only, English & Urdu RTL, reduced motion

---

## Section E — Dispatcher Page Rebuild (Priority Order D.3a–D.3h)
- [ ] **TODO** **E.3a** Page layout & resizable panes (top bar, voice strip slot, drag-resizable 3-pane desktop with persisted widths, tablet drawer/split, phone tabs, dark ops green token theme)
- [x] **DONE** **E.3b** Themed voice strip (`voice-strip.js`, `waveform.js`, `audio-capture.js`, `audio-playback.js`, state machine idle/listening/processing/speaking/error, hairline DPR canvas waveform, concentric mic rings, Urdu RTL Nastaliq transcript with provisional caret, word-by-word final reveal, amber underlined location words linked to map)
- [x] **DONE** **E.3c** 2D Leaflet fallback map integrated with coordinate rulers, registration corners, scale bar, custom incident/witness/unit SVG markers, callout, route & unit animation (`map-rulers.js`, `map-fallback-2d.js`)
- [x] **DONE** **E.3d** 3D MapLibre GL JS map (lazy-loaded, local OpenFreeMap-derived dark ops style JSON, 3D fill-extrusion buildings with deterministic heights, Terrarium raster-dem + hillshade with graceful flat fallback, Twin Cities maxBounds & eased flyTo, custom control cluster, coordinate rulers, WebGL context-lost / weak-device auto-fallback) (`map-3d.js`, `map-style-ops.json`)
- [x] **DONE** **E.3e** Locating animation (`locating-sequence.js` + verified local `web/data/gazetteer.json`, 3.2–3.8s skippable single-timeline choreography, scan line, candidate corner reticles, rolling coordinates, convergence & lock, 3-ring ripple, callout slide-in, reduced-motion crossfade, "Replay locating" action, unresolved fallback)
- [ ] **TODO** **E.3f** Incident analysis & dispatch panel (human case number, severity/hazards/affected, linked evidence quotes, derived resource summary, ranked units + busy fixture units clearly labeled, primary amber Dispatch CTA, manual override with reason, close/refer/reopen, conflict states, undo toast)
- [ ] **TODO** **E.3g** Accessibility, reduced motion (OS + persistent in-page toggle), full English/Urdu i18n with logical CSS properties and `<bdi>` isolation, manual pin text/keyboard entry
- [ ] **TODO** **E.3h** Credits & attributions update, automated unit tests (PCM resampler/encoder, gazetteer matcher, locating timeline, API client), smoke test + headless browser verification (console, edge cases, FPS/memory, Lighthouse/a11y, origin grep)

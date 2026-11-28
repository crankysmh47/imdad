# Nida-Grid Frontend Progress Ledger (`track/frontend`)

Last verified: 2026-11-28 (Design restoration in progress)

## Design Restoration Progress (`web/DESIGN_RESTORE.md`)
- [x] **DONE** Step 0: Safety backup branch `backup/before-design-restore` + `web/DESIGN_RESTORE.md` audit table
- [x] **DONE** Step (a): Exact `web/styles/tokens.css`, vendored `Barlow` + `Barlow Condensed` + `Courier Prime` + `Noto Nastaliq Urdu`, `@maplibre/maplibre-gl-leaflet`, `map-style-brand-2d.json`, `map-style-brand-3d.json`, `brand-map-2d.js`
- [x] **DONE** Step (b): Global shell (topbar, breadcrumb/PKT clock row, footer) + restrained `icons.js` + `base.css` + `router.js` + `i18n.js`
- [x] **DONE** Step (c): Landing page (`Nida-Grid`) split layout restoration (`landing-view.js`, `views.css`)
- [x] **DONE** Step (d): Civilian page (`Report an incident` + Voice message / Talk to rescue + 5 chips + tracker) (`caller-view.js`)
- [x] **DONE** Step (e): Dispatcher page head + `Incoming reports` queue table + light login (`queue-pane.js`, `dispatcher-view.js`)
- [x] **DONE** Step (f): Crew mobile, Legal, and Credits pages inside restored shell (`crew-view.js`, `legal-views.js`)
- [x] **DONE** Step (g): Light-theme Dispatcher workbench (deep-green voice strip, brand 3D/2D maps, locating animation, thick-ruled analysis panel) (`waveform.js`, `voice-strip.js`, `map-3d.js`, `map-fallback-2d.js`, `map-rulers.js`, `analysis-pane.js`)
- [x] **DONE** Step (h): Dead-code cleanup, unit tests (`web/tests/run_tests.mjs` 6/6), `checks/smoke.py`, static audit, and browser screenshot fidelity loop (0 console errors)

---

## Section C — Baseline Frontend Scope

### Milestone 1: Design System, Shared Components & Caller Intake
- [x] **DONE** Design tokens (`web/styles/tokens.css`, `web/styles/base.css`) — deep green, amber, warm off-white, rust-red marker, sharp corners, Barlow Condensed / IBM Plex Sans / IBM Plex Mono / Noto Nastaliq Urdu, 120/200/320ms motion, 5+ dark ops tonal steps
- [x] **DONE** Vendored libraries & fonts under `web/vendor/` (Leaflet 1.9.4, MapLibre GL JS 4.7.1, 30 local woff2 font subsets + licenses & `web/ATTRIBUTIONS.md`)
- [x] **DONE** Core architecture modules (`api.js`, `store.js`, `router.js`, `i18n.js`, `icons.js`, `utils.js`)
- [x] **DONE** Custom incident tiles with original inline SVG pictograms and `radiogroup` semantics (`caller-view.js`)
- [x] **DONE** Caller report form wired to `/api/v1/cases` (incident type, details, desk auto-suggestion from pin + manual override, scene pin, witness pin, Leaflet 2D map, submit, success state with human case number, clean form reset)
- [x] **DONE** Caller validation, double-submit protection, error mapping, persistent tappable "Life-threatening emergency? Call 1122", Urdu RTL across caller flow

### Milestone 2: Staff Auth, Dispatcher Core & Voice Transport
- [x] **DONE** Staff login & session handling (`POST /api/v1/session`, 401 expiry recovery, desk/crew role guards)
- [x] **DONE** Dispatcher queue with live elapsed timers, urgency sort, new-case highlight (`queue-pane.js`)
- [x] **DONE** Case detail with linked evidence quotes, provisional vs final Urdu transcript, ranked units, confirm pin, approve, manual override with reason, close/refer/reopen (`analysis-pane.js`)
- [x] **DONE** Voice push-to-talk (16 kHz mono signed 16-bit LE PCM over `/api/v1/voice`, AudioWorklet + ScriptProcessor fallback, gapless 16 kHz playback, backoff reconnect) (`web/js/audio/*`)
- [x] **DONE** Keyboard shortcuts (`A`, `Up`/`Down`, `Cmd/Ctrl+K` command palette, `?` shortcut sheet, `Space` PTT, `Escape` skip/close)

### Milestone 3: Crew Mobile View, Caller Tracker & Conflicts
- [x] **DONE** Mobile crew view (`#crew`): login by crew ID, assignment card, Leaflet route map, hazards, accept/decline, status progression (`acknowledge -> depart -> arrive -> clear`), busy-unit state (`crew-view.js`)
- [x] **DONE** Caller live tracker (`/?track=...&case=...#caller`): 5-stage timeline, ETA, Leaflet map, clearly labeled simulated WhatsApp preview, refresh persistence, reconnect prompt (`caller-view.js`)
- [x] **DONE** Conflict states (declined, unit busy, simultaneous action / 409, stale revision, expired 401) with inline explanations and recovery actions

### Milestone 4: Demo, Legal, Credits & Polish
- [x] **DONE** Repeatable 60-second / 2-minute demo walkthrough for Faizabad crash -> ambulance -> fire -> fire unit scenario (`web/js/demo/walkthrough.js`)
- [x] **DONE** Credits & `web/ATTRIBUTIONS.md`, Privacy page (`#privacy`), Demo Terms page (`#terms`), Credits page (`#credits`) (`legal-views.js`)
- [x] **DONE** Responsive & RTL browser verification (1440x900 desktop, 390x844 & 360x780 mobile with zero horizontal overflow, English & Urdu RTL, reduced motion toggle, 0 console errors)

---

## Section E — Dispatcher Page Rebuild (Priority Order D.3a–D.3h)
- [x] **DONE** **E.3a** Map-first layout & drag-resizable panes (`dispatcher-view.js`, `dispatcher.css`, `queue-pane.js`) — clean 3-column `Incoming reports` queue (`310px` default), expanded full-bleed `Incident map` when no case is selected, collapsible/closable `Incident analysis` right panel (`×`), generous desktop/mobile/RTL breathing room
- [x] **DONE** **E.3b** Passive Caller Audio & Voice Message Monitor bar (`voice-strip.js`, `waveform.js`, `audio-playback.js`) — removed dispatcher PTT/mic controls; delicate 1.5px vertical hairline acoustic waveform animates smoothly during voice message playback (`Replay`/`Pause`) and live `/api/v1/voice` caller turns (`Caller on line`), paired with Urdu Nastaliq / LTR transcript and amber-underlined location phrases
- [x] **DONE** **E.3c** 2D Leaflet fallback map integrated with clean metric scale bar, coordinate readout, custom SVG markers, callout, route & unit animation (`map-rulers.js`, `map-fallback-2d.js`)
- [x] **DONE** **E.3d** 3D MapLibre GL JS map (`map-3d.js`, `map-style-brand-3d.json`) — active 3D OpenFreeMap vector tiles + 3D buildings + AWS/Mapzen Terrarium DEM relief & compact attribution with zero overlap
- [x] **DONE** **E.3e** Locating animation (`locating-sequence.js`, `gazetteer.js`, `web/data/gazetteer.json`) — verified OSM coordinates, 3.6s skippable single-rAF choreography, reduced-motion mode, Replay locating
- [x] **DONE** **E.3f** Incident analysis & dispatch panel (`analysis-pane.js`) — clean empty state (hidden until case selected), `×` close button, collapsible `Case disposition`, evidence quotes, hazards, ranked units, busy fixture unit `RWP-A3` disabled, dispatch & undo toast
- [x] **DONE** **E.3g** Accessibility, reduced motion (OS + persistent in-page toggle), full English/Urdu i18n with logical CSS properties and `<bdi>` isolation, manual pin coordinate form
- [x] **DONE** **E.3h** Credits & attributions updated, automated unit test suite (`web/tests/run_tests.mjs` — 6/6 passing), `python checks/smoke.py` passing, live browser verification complete, `web/PR_DESCRIPTION.md` written

## Remaining Manual Human Verification
- Run Lighthouse accessibility audit in Chrome DevTools (`>= 90` target) and record exact FPS via Chrome Performance panel on target presentation hardware (browser sandbox did not expose `page.evaluate()` or Lighthouse CLI).
- Re-test against `python run.py --live` once live backend credentials/OSRM are configured on the target machine (see live re-test checklist in `web/PR_DESCRIPTION.md`).

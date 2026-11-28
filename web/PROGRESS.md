# Nida-Grid Frontend Progress Ledger (`track/frontend`)

Last verified: 2026-11-28

## Resume Audit Findings
- Branch: `track/frontend` started at commit `946ec15` with zero prior frontend commits, clean working tree, no stashes.
- Baseline health: `.venv` created, `requirements.txt` installed, `python checks/smoke.py` **PASSED** before and after implementation.

---

## Section C — Baseline Frontend Scope

### Milestone 1: Design System, Shared Components & Caller Intake
- [x] **DONE** Design tokens (`web/styles/tokens.css`, `web/styles/base.css`)
- [x] **DONE** Vendored libraries & fonts under `web/vendor/` (Leaflet 1.9.4, MapLibre GL JS 4.7.1, Barlow Condensed, IBM Plex Sans, IBM Plex Mono, Noto Nastaliq Urdu + licenses & `web/ATTRIBUTIONS.md`)
- [x] **DONE** Core architecture modules (`api.js`, `store.js`, `router.js`, `i18n.js`, `icons.js`, `utils.js`)
- [x] **DONE** Custom incident tiles with inline SVG pictograms and radiogroup semantics (`caller-view.js`)
- [x] **DONE** Caller report form wired to `/api/v1/cases` (incident type, details, desk auto-suggestion from pin + manual override, scene pin, witness pin, Leaflet 2D map, submit, success state with human case number)
- [x] **DONE** Caller validation, double-submit protection, error mapping, persistent tappable "Life-threatening emergency? Call 1122", Urdu RTL across caller flow

### Milestone 2: Staff Auth, Dispatcher Core & Voice Transport
- [x] **DONE** Staff login & session handling (`POST /api/v1/session`, 401 expiry recovery, desk/crew role guards)
- [x] **DONE** Dispatcher queue with elapsed timers, urgency sort, new-case highlight (`queue-pane.js`)
- [x] **DONE** Case detail with evidence quotes, provisional vs final Urdu transcript, ranked units, confirm pin, approve, manual override with reason, close/refer/reopen (`analysis-pane.js`)
- [x] **DONE** Voice push-to-talk (16 kHz mono signed 16-bit LE PCM over `/api/v1/voice`, AudioWorklet + ScriptProcessor fallback, gapless 16 kHz playback, reconnect) (`web/js/audio/*`)
- [x] **DONE** Keyboard shortcuts (`A`, `Up`/`Down`, `Cmd/Ctrl+K` command palette, `?` shortcut sheet, `Space` PTT)

### Milestone 3: Crew Mobile View, Caller Tracker & Conflicts
- [x] **DONE** Mobile crew view (`#crew`): login by crew ID, assignment card, Leaflet route map, hazards, accept/decline, status progression (`acknowledge -> depart -> arrive -> clear`), busy-unit state (`crew-view.js`)
- [x] **DONE** Caller live tracker (`/?track=...&case=...#caller`): timeline, ETA, Leaflet map, clearly labeled simulated WhatsApp preview, refresh persistence, reconnect prompt (`caller-view.js`)
- [x] **DONE** Conflict states (declined, unit busy, simultaneous action / 409, stale revision, expired 401) with clear inline recovery actions

### Milestone 4: Demo, Legal, Credits & Polish
- [x] **DONE** Repeatable 60-second / 2-minute demo walkthrough for Faizabad crash -> ambulance -> fire -> fire unit scenario (`web/js/demo/walkthrough.js`)
- [x] **DONE** Credits & `web/ATTRIBUTIONS.md`, Privacy page (`#privacy`), Demo Terms page (`#terms`), Credits page (`#credits`) (`legal-views.js`)
- [ ] **PARTIAL** Responsive pass (360, 390, 768, 1024, 1440, 2560), keyboard-only, English & Urdu RTL, reduced motion — implemented in CSS/JS, live browser verification next

---

## Section E — Dispatcher Page Rebuild (Priority Order D.3a–D.3h)
- [x] **DONE** **E.3a** Page layout & resizable panes (`dispatcher-view.js`, `dispatcher.css`)
- [x] **DONE** **E.3b** Themed voice strip (`voice-strip.js`, `waveform.js`, `audio-capture.js`, `audio-playback.js`)
- [x] **DONE** **E.3c** 2D Leaflet fallback map integrated with rulers & markers (`map-rulers.js`, `map-fallback-2d.js`)
- [x] **DONE** **E.3d** 3D MapLibre GL JS map (`map-3d.js`, `map-style-ops.json`)
- [x] **DONE** **E.3e** Locating animation (`locating-sequence.js`, `gazetteer.js`, `web/data/gazetteer.json`)
- [x] **DONE** **E.3f** Incident analysis & dispatch panel (`analysis-pane.js`)
- [x] **DONE** **E.3g** Accessibility, reduced motion (OS + persistent in-page toggle), full English/Urdu i18n with logical CSS properties and `<bdi>` isolation, manual pin text/keyboard entry
- [ ] **PARTIAL** **E.3h** Credits & attributions done; automated unit tests, live browser verification (demo flow, edge cases, viewports, FPS/memory, accessibility), and `web/PR_DESCRIPTION.md` next

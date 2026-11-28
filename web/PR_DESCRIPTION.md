# PR: Nida-Grid Multi-Role Frontend & Dark Ops 3D Dispatcher Workbench (`track/frontend`)

## Summary

Implements the complete, contract-compliant Nida-Grid frontend under `web/` on branch `track/frontend` with zero changes to `backend/`, `contracts/v1.md`, `mock/`, `checks/`, or `run.py`, and zero build step required (`python run.py` and `python run.py --live` serve `web/` directly via ES modules).

### Key Highlights
- **Design System & Local Vendoring**: Warm off-white / deep green / amber / rust-red light theme for Caller, Crew, Landing, and Legal views; 5-step deep-green Dark Ops theme for the Dispatcher workbench. Hairline borders, sharp corners, original inline SVG pictograms (`web/js/core/icons.js`), and locally vendored Leaflet 1.9.4, MapLibre GL JS 4.7.1, Barlow Condensed, IBM Plex Sans, IBM Plex Mono, and Noto Nastaliq Urdu under `web/vendor/` with licenses.
- **Caller Intake & Live Tracker (`#caller`, `/?track=...&case=...#caller`)**: Accessible incident-type radiogroup tiles, desk auto-suggestion from scene pin with manual override, Leaflet 2D map for scene & witness pins, Urdu RTL support, persistent tappable 1122 emergency callout, 5-stage live progress tracker, caller push-to-talk over `/api/v1/voice`, and clearly labeled simulated WhatsApp preview.
- **Dispatcher Dark Ops Workbench (`#dispatcher`)**:
  - Slim top bar with desk switcher (`Rawalpindi` / `Islamabad`), mono clock, connection & latency pill, Urdu/English toggle, persisted Reduce Motion toggle, 60-second Faizabad demo button, Command Palette (`Ctrl/Cmd+K`), and Shortcut Sheet (`?`).
  - **Themed Voice Strip**: State machine (`idle` / `listening` / `processing` / `speaking` / `error`), crafted DPR Canvas 2D hairline waveform (zero per-frame allocations), concentric hairline mic rings, 16 kHz mono signed 16-bit LE PCM AudioWorklet capture + gapless playback over `/api/v1/voice`, and Urdu Nastaliq RTL transcript with amber-underlined location phrases linked to the map.
  - **Lazy-Loaded 3D Twin Cities Map**: MapLibre GL JS with local OpenFreeMap-derived dark ops style JSON (`web/data/map-style-ops.json`), 3D extruded buildings, AWS Open Data / Mapzen Terrarium DEM + hillshade (graceful flat fallback), coordinate edge rulers, registration corners, custom control cluster, route & animated unit movement, and automatic 2D Leaflet fallback when WebGL is missing, context is lost, or tiles fail.
  - **Choreographed Locating Sequence**: Single-rAF skippable 3.6s locating sequence backed by API coordinates and an OSM-verified local Twin Cities gazetteer (`web/data/gazetteer.json`, labeled "Training gazetteer"), with reduced-motion crossfade and Replay action.
  - **Incident Analysis & Dispatch Panel**: Linked evidence quotes, hazards, derived/API resources, ranked units (`RWP-A3`/`ISB-A3` clearly shown as busy/non-assignable in fixture mode), one primary amber Dispatch CTA (`A`), manual override/close/refer/reopen with required reasons, inline 409/conflict recovery, and undo toast.
- **Crew Mobile View (`#crew`)**: Crew unit sign-in, busy-unit notice, assignment card with Leaflet route map and reported hazards, full status progression (`acknowledge -> depart -> arrive -> clear` + `decline`).
- **Credits, Legal & Automated Tests**: `#credits`, `#privacy`, `#terms`, `web/ATTRIBUTIONS.md`, `web/CONTRACT_NOTES.md`, and `web/tests/run_tests.mjs` (6/6 passing with zero external dependencies).

## Verification Performed
- `python checks/smoke.py`: **PASSED** (before and after all changes).
- `node --test web/tests/run_tests.mjs`: **6/6 PASSED** (PCM resampler/encoder, gazetteer matcher, locating timeline + reduced motion, API client retry/401/409, utils).
- Static audit: zero hardcoded `127.0.0.1` / `localhost` / `:8000` origins, zero `innerHTML` usage with user/server text, zero em dashes in UI copy.
- Live browser verification at `http://127.0.0.1:8000`: verified Landing, Caller intake/tracker + form reset, Dispatcher 3D MapLibre + OpenFreeMap + Terrarium DEM + 60s Faizabad crash-to-fire demo + dispatch + Urdu RTL + 390px/360px mobile tabs with zero horizontal overflow, Crew acknowledge/depart/arrive, Credits, and 5x mount/unmount stability with **0 console errors**.

## Commands to Push & Open PR

```powershell
git status
git push -u origin track/frontend
gh pr create --base main --head track/frontend --title "Frontend: Nida-Grid multi-role app and 3D dark ops dispatcher workbench" --body-file web/PR_DESCRIPTION.md
```

## Live-Backend Re-Test Checklist (`python run.py --live`)
- [ ] Start `.\.venv\Scripts\python run.py --live` and confirm `GET /api/v1/health` reports `mode: "live", ready: true`.
- [ ] Run `.\.venv\Scripts\python checks/smoke.py --base http://127.0.0.1:8000` with live demo credentials.
- [ ] Verify real microphone Urdu speech from Caller tab streams to Dispatcher tab, producing live ASR partials, finals, quote-validated assessment, and locating sequence lock.
- [ ] Verify real OSRM road route geometry and driving ETAs render on Dispatcher 3D map, Crew map, and Caller tracker without "Simulated route" label.
- [ ] Verify fixture-only busy roster list and "Demo caller phrase" button stay hidden in `mode === "live"`.
- [ ] Verify cross-desk isolation (Rawalpindi vs Islamabad), 409 conflict on competing reservation, crew decline, close/reopen, and scoped tracking link privacy.
- [ ] Run Chrome DevTools Lighthouse Accessibility audit (`>= 90`) on `#caller`, `#dispatcher`, and `#crew`, and verify >=30–60fps during locating animation on presentation hardware.

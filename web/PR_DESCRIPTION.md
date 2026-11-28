# PR: Nida-Grid Multi-Role Frontend & Restored Editorial Design (`track/frontend`)

## Summary

Implements the complete, contract-compliant Nida-Grid frontend under `web/` on branch `track/frontend` in the exact original visual design (`#F4F3EA` warm off-white, `#163632` deep green bars, `#E9B748` soft amber actions, `#9E3E26` incident marker, `Barlow Condensed` sentence-case headings, `Barlow` UI body, `Courier Prime` mono, `Noto Nastaliq Urdu` RTL) with zero edits to `backend/`, `contracts/v1.md`, `mock/`, `checks/`, or `run.py`, and zero build step (`python run.py` and `python run.py --live` both serve `web/` directly).

### Key Highlights
- **Global Shell & Original Design Tokens (`web/styles/tokens.css`, `web/js/views/shell.js`)**: Deep-green topbar (`#163632`, `2px solid #E9B748` bottom edge) with original square cross/node emblem, `NIDA GRID` wordmark, `Civilian` / `Rescue Team` tabs, and outlined `TRAINING DEMO` badge; breadcrumb + `HH:MM PKT` mono clock + quiet language toggle (`اردو` / `EN`) subbar; shared footer with `Privacy`, `Demo terms`, `Credits`, `Reduce motion` toggle, and training-demo disclaimer.
- **Landing (`#`)**: Split showcase with stacked `Rescue Team` (`#21463E`) and `Civilian` (`#163631`) blocks, muted Twin Cities map, and soft-amber `Run the 60-second demo` button.
- **Civilian Portal & Live Tracker (`#caller`, `/?track=...&case=...#caller`)**: Two-column layout (`Incident map` with deep-green header, muted vector/fallback tiles, `500 m` scale bar, legend strip, helper text, and Faizabad scenario disclosure on the left; `2px`-ruled column on the right with `Choose incident | Voice message | Talk to rescue` mode bar, 5 custom-ring radio chips, details textarea, `Rawalpindi | Islamabad` auto-suggested desk selector, `Share my location` witness link, soft-amber `Send report`, and quiet `Call 1122` link). Post-submit live tracker includes 5-stage timeline, assigned units, clearly labeled `WhatsApp preview · Simulated`, and live two-way voice PTT.
- **Rescue Team: Dispatcher & Crew (`#dispatcher`, `#crew`)**: Switched via in-page `Dispatcher | Crew` segmented control. Light-theme Dispatcher desk features a decluttered sentence-case header (`Rawalpindi dispatch desk` / `Islamabad dispatch desk`), a passive deep-green **Caller Audio & Voice Message Monitor** bar (fine `1.5px` hairline acoustic waveform animating during `Voice message` playback or live `/api/v1/voice` caller turns alongside Urdu Nastaliq / LTR transcripts with amber-underlined location phrases, zero dispatcher mic/PTT controls), a spacious map-first workspace (`310px` 3-column `Incoming reports` queue table with quiet `Load sample report` when empty, full-bleed edge-to-edge 3D MapLibre `Incident map` expanding cleanly when no case is open plus Terrarium DEM relief & 2D Leaflet fallback, skippable 3.6s locating choreography backed by API data + OSM-verified `web/data/gazetteer.json`, and closable `Incident analysis` panel with collapsible `Case disposition`).
- **Credits, Legal & Tests**: `#credits`, `#privacy`, `#terms`, `web/DESIGN_RESTORE.md`, `web/CONTRACT_NOTES.md`, `web/ATTRIBUTIONS.md`, and `web/tests/run_tests.mjs` (6/6 passing).

## Verification Performed
- `.\.venv\Scripts\python checks/smoke.py`: **PASSED** (all 7 contract checks green).
- `node --test web/tests/run_tests.mjs`: **6/6 PASSED**.
- Static audit: 0 hardcoded origins (`127.0.0.1` / `localhost` / `:8000`), 0 `innerHTML` uses with untrusted data, 0 uppercase headings, 0 dark theme leftovers, 0 red emergency banners.
- Live browser verification at `http://127.0.0.1:8000`: verified Landing (`1536x864`), Civilian intake + Voice message/Talk to rescue tabs + tracker (`1536x864` & `390x844`), Dispatcher 60s Faizabad demo + 3D MapLibre + `Incoming reports` table + `Incident analysis` + Urdu RTL (`1536x864` & `390x844`), Crew `Acknowledge` -> `Depart` (`390x844`), `#privacy`/`#terms`/`#credits`, rapid route transitions, and zero horizontal overflow with **0 console errors**.

## Commands to Push & Open PR

```powershell
git status
git push -u origin track/frontend
gh pr create --base main --head track/frontend --title "Frontend: Restore original Nida-Grid visual design with full dispatcher, voice, 3D map, crew, and caller features" --body-file web/PR_DESCRIPTION.md
```

## Live-Backend Re-Test Checklist (`python run.py --live`)
- [ ] Start `.\.venv\Scripts\python run.py --live` and confirm `GET /api/v1/health` reports `mode: "live", ready: true`.
- [ ] Run `.\.venv\Scripts\python checks/smoke.py --base http://127.0.0.1:8000` with live credentials.
- [ ] Speak Urdu from `#caller` (`Talk to rescue` or `Voice message`) and confirm live ASR partials, final turn, quote-validated assessment, and locating lock on `#dispatcher`.
- [ ] Confirm OSRM road route geometry & driving ETAs render on Dispatcher 3D map, Crew map, and Caller tracker without `"Simulated route"` labels.
- [ ] Confirm fixture-only controls (`Demo caller phrase`, fixture busy roster) stay hidden in `mode === "live"`.
- [ ] Run Chrome DevTools Lighthouse Accessibility audit (`>= 90`) and verify 60fps locating animation on presentation hardware.

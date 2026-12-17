# Provenance, Reuse & Contribution Log

## 1. Inherited Baseline vs. New SE314 Work
- **Inherited Baseline (`6cc848c913cef36017c2db85f04410fd93ba9022`):**
  - Python FastAPI backend (`backend/api.py`, `backend/db.py`, `backend/routing.py`, `backend/config.py`, `backend/groq_io.py`, `backend/voice.py`, `backend/readback.py`, `backend/media.py`, `backend/simulations.py`, `backend/verify.py`, `location_support.py`, `run.py`), `mock/api.py`, `checks/*`, and `web/*` vanilla JS frontend + offline `gazetteer.json` + local `.woff2` fonts.
  - **Only 2 existing files modified:**
    1. `backend/assess.py`: extracted `_normalize_facts` prefix (Rule 5a) and fixed boolean-as-int bugs B01 & B02 (Rule 5b).
    2. `web/js/views/shell.js`: added a single non-invasive `IDRL Simulation` footer link (Rule 5c).
- **Historical Assignment 2 Reference (`assignment2.idrl`):**
  - Copied verbatim from Appendix B into `semester/src/test/resources/assignment2.idrl` as a regression fixture. Its header wording ("Rescue 1122 Rawalpindi & Islamabad") is inherited historical text; all rules, thresholds, zones, and ETAs in this repository are **educational simulation fixtures only**.
- **New SE314 Implementation (`semester/`):**
  - Java 21 ANTLR4 IDRL compiler, AST, evaluator, and runtime `ExecutionGate`.
  - Mutable ADTs (`ZoneGraph`, `DispatchState`, `PolicyCatalog`, `EventJournal`), recursive connected-component router (`RecursiveRouter`), 4 agent roles, single-writer `SimulationCoordinator`, embedded HTTP server (`/sim/v1/*`), offline Python bridge (`semester/bridge/`), additive Simulation UI (`semester/src/main/resources/public/`), PlantUML diagrams, scripts, and verification evidence.

## 2. Human & Team Items Pending External Action
- **Dated Idea & Brainstorming Evidence (10% rubric weight):** Requires real dated student topic submission, alternatives, and course receipt from the team; **PENDING human attachment** under `semester/evidence/reviews/`.
- **Peer Reviews & Merged Team PRs:** Branch `semester/integration` preserves atomic test-first commits ready for review, but genuine peer reviews require human teammates and cannot be generated automatically. **PENDING human review.**
- **Final Course Submission & Live Viva:** **PENDING human team presentation.**

# Imdad SE314 Upgrade Plan

**Baseline Commit:** `6cc848c913cef36017c2db85f04410fd93ba9022`  
**Integration Branch:** `semester/integration`  
**Date:** 2026-12-13  

This plan implements the SE314 closed-loop IDRL emergency dispatch simulation additively on top of the existing Imdad system without rebuilding or altering existing public APIs, database schemas, or visual design.

---

## (a) Existing Assets Staying Untouched

| Path / Asset | Role in Inherited System | Disposition |
|---|---|---|
| `backend/api.py` | FastAPI `/api/v1` endpoints, eligibility, approval, voice WebSocket | Untouched |
| `backend/db.py` | SQLite schema, transactions, case/assignment persistence | Untouched |
| `backend/routing.py` | OSRM driving-time ranking & dated demo route cache | Untouched |
| `backend/config.py` | Env loading and Groq/Gemini/local LLM/ASR resolution | Untouched |
| `backend/groq_io.py`, `backend/voice.py`, `backend/readback.py`, `backend/media.py` | Key failover, ASR/TTS, readback, scene media | Untouched |
| `backend/simulations.py`, `backend/verify.py`, `backend/benchmark_live.py` | Existing simulation catalog and live verification | Untouched |
| `location_support.py`, `web/data/gazetteer.json` | Offline Twin Cities landmark matcher and gazetteer | Untouched (imported read-only by bridge) |
| `mock/api.py`, `run.py` | In-memory fixture API and ASGI app entrypoint | Untouched |
| `checks/smoke.py`, `checks/location.py`, `checks/next_release.py` | Existing regression & contract smoke checks | Untouched |
| `web/index.html`, `web/js/main.js`, `web/js/core/*`, `web/js/dispatcher/*`, `web/js/views/landing-view.js`, `web/js/views/caller-view.js`, `web/js/views/crew-view.js`, `web/js/views/legal-views.js`, `web/styles/*`, `web/tests/*`, `web/vendor/*` | Existing vanilla JS frontend, tokens, stylesheets, offline fonts, Leaflet/MapLibre assets, and Node tests | Untouched (styles/fonts copied into `semester/` for standalone JAR serving) |
| `.gitignore`, `.gitattributes`, `requirements.txt`, `Dockerfile`, `deploy/*`, `contracts/v1.md`, `docs/*` | Root repo config, deployment, and inherited docs | Untouched |

---

## (b) Existing Files Modified (Strictly Limited per Rule 5)

| Existing File | Exact Modification | Reason |
|---|---|---|
| `backend/assess.py` | (1) Extract quote-validation and fact-normalization prefix of `_validate_and_map` into `_normalize_facts(raw, caller_turns)` while keeping `_validate_and_map` output keys, tag order, and behavior unchanged.<br>(2) Fix Bug B01 (`affected` rejects `bool` via `type(affected) is int`) and Bug B02 (`evidence[].seq` rejects `bool` via `type(seq) is int`), each committed test-first in its own atomic commit. | Handoff Part 4.1 (shared normalization helper for the Python facts bridge) and Part 5.3 (reproduced boolean/integer bug fixes). |
| `web/js/views/shell.js` | Add a single non-invasive footer link (`IDRL Simulation` pointing to `http://127.0.0.1:8314/` with `target="_blank" rel="noopener"`). | Rule 2 & Rule 5c: minimal navigation link to the additive simulation UI without altering existing routes, topbar, or behavior. |

---

## (c) New Files and Modules (`semester/`)

| Module / Path | Purpose |
|---|---|
| `semester/.gitignore`, `semester/pom.xml`, `semester/mvnw`, `semester/mvnw.cmd`, `semester/.mvn/wrapper/*` | Self-contained Maven 3.9.9 build targeting Java 21 (`--release 21`), ANTLR 4.13.2, JUnit 5.11.4, Surefire 3.5.2 (`-ea`), Jackson 2.18.3, Shade, Javadoc (`doclint=all`), JaCoCo |
| `semester/contracts/event.schema.json`, `snapshot.schema.json`, `examples/*.json` | JSON Schema Draft 2020-12 wire contracts and verified example payloads |
| `semester/src/main/antlr4/Idrl.g4` | Verbatim IDRL ANTLR4 grammar from Appendix A |
| `semester/src/main/java/pk/edu/imdad/model/**` | Immutable shared DTOs, enums, strict JSON parser, canonical SHA-256 hashing, and port interfaces |
| `semester/src/main/java/pk/edu/imdad/idrl/**` | IDRL AST, custom `IdrlBaseVisitor`, compiler/semantic checker, evaluator, and independent execution gate |
| `semester/src/main/java/pk/edu/imdad/sim/**` | `ZoneGraph` ADT, `RecursiveRouter` (full connected component DFS), `WorldFixtures` (`demo`, `stress`) |
| `semester/src/main/java/pk/edu/imdad/state/**` | Mutable/encapsulated ADTs (`DispatchState`, `PolicyCatalog`, `EventJournal`) with `checkRep()` invariants and defensive copying |
| `semester/src/main/java/pk/edu/imdad/agent/**` | Four named agent responsibilities (`TriageAgent`, `AllocationAgent`, `MonitorAgent`, `EscalationAgent`) and single-writer `SimulationCoordinator` with bounded queue & 4-worker pool |
| `semester/src/main/java/pk/edu/imdad/api/**` | JDK `HttpServer` on `127.0.0.1:8314` (`/sim/v1/*`), static resource allowlist, origin/header guards, CLI `Main` |
| `semester/src/main/resources/policies/default.idrl` & `public/*` | IDRL 1.1 runtime policy (Appendix C), bundled offline fonts, and additive Imdad-styled Simulation UI |
| `semester/src/test/java/pk/edu/imdad/**` & `semester/src/test/resources/**` | Contract, IDRL compiler/semantics/golden trace (1.0 & 1.1), ADT/rep-exposure, routing, coordinator, HTTP integration, contention, replay, and E2E tests |
| `semester/bridge/produce.py`, `test_produce.py`, `test_bug_sprint.py`, `requirements.txt`, `fixtures/*.jsonl` | Offline Python facts bridge reading synthetic JSONL turns, normalizing via `backend/assess.py`, and posting to `/sim/v1` |
| `semester/scripts/{verify,start,stress,replay}.{ps1,sh}` | One-command verification (online/cached & offline), launcher, stress runner, and headless journal replay |
| `semester/docs/**` & `semester/README.md` | Architecture/ADRs, contracts, IDRL reference, testing, concurrency proof, provenance, bug reports (`B01.md`, `B02.md`), PlantUML sources & SVGs, rubric crosswalk, demo guide, and release manifest |
| `semester/evidence/**` | Baseline outputs, test-first failure/pass transcripts, stress summaries, demo journal, and screenshots |

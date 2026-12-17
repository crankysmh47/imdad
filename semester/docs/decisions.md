# Engineering Decisions & Conflict Resolutions

## ADR-01: Baseline & Git Remote / Push Reconciliation
- **Observation:** The working directory `d:\Extra Stuff\GIT\Git\imdad` already had `HEAD` at `6cc848c913cef36017c2db85f04410fd93ba9022` (matching the pinned baseline commit in the handoff) and `origin` set to `https://github.com/AbdullahRana11/imdad` (no `.github/` workflows present).
- **Conflict:** Handoff Part 0 warns against pushing to the upstream `baseline` remote, while the user explicitly requested pushing meaningful commits to their already-initialized GitHub `origin`.
- **Resolution:** Initially created branch `semester/integration` directly from `6cc848c913cef36017c2db85f04410fd93ba9022` without adding upstream remotes; later per explicit user instruction synced `main` directly with `semester/integration` (including `66b7cec`) so `origin/main` reflects all SE314 updates while preserving baseline commit `6cc848c9` in git history.

## ADR-02: Java 21 Compilation & Local Maven / JDK Tooling
- **Observation:** System `PATH` defaulted to Microsoft OpenJDK 17 (`17.0.21`), while Oracle JDK 27 was installed at `D:\Extra Stuff\Java\jdk` and Maven was not installed globally.
- **Decision:** Keep all build tooling local inside `semester/` (excluded from Git via `semester/.gitignore`, without touching the root `.gitignore`). Bootstrap Apache Maven 3.9.9 locally and commit the Maven Wrapper (`mvnw`, `mvnw.cmd`, `.mvn/wrapper/`) targeting `<release>21</release>`. Because JaCoCo 0.8.14 rejects JDK 27 classfile major version 71 at test runtime, stage a portable Eclipse Temurin JDK 21 inside `semester/.tools/jdk-21` without modifying machine-wide settings.

## ADR-03: Separate Java Simulation Engine vs. Inherited Python/SQLite Stack
- **Context:** Inherited `backend/api.py`, `backend/db.py`, and `backend/routing.py` manage live/fixture cases in SQLite with OSRM driving estimates.
- **Decision:** Run the SE314 IDRL simulator as an isolated Java 21 process on `127.0.0.1:8314` (`/sim/v1/*`) owning its own in-memory fleet, logical simulation clock, active policy catalog, and event journal.
- **Alternatives Considered:** Embedding the IDRL interpreter inside FastAPI or writing Java holds back to SQLite. Rejected because dual-writing SQLite would risk corrupting existing workflows and complicate single-writer concurrency invariants.
- **Consequences:** Zero double writes, zero live OSRM dependency, and full preservation of existing `/api/v1` endpoints. The Python bridge (`semester/bridge/produce.py`) communicates strictly over loopback HTTP with explicit `X-Imdad-Simulation: 1` headers.

## ADR-04: Single-Writer Coordinator & Bounded Worker Pool
- **Context:** Multiple cases must be evaluated concurrently across triage and routing while preserving strict unit exclusivity and deterministic priority resolution.
- **Decision:** Use a single coordinator thread owning all mutable ADTs (`DispatchState`, `PolicyCatalog`, `EventJournal`, `ZoneGraph`) fed by a bounded `ArrayBlockingQueue<>(512)`. Per cycle, the coordinator snapshots immutable state, dispatches per-case triage + routing jobs to a fixed pool (default 4 workers, bounded queue 200, 5s barrier timeout), and serially reduces results in deterministic priority order before atomically publishing an immutable `WorldView` via `AtomicReference`.
- **Alternatives Considered:** Fine-grained locking across cases/units or `synchronized` maps. Rejected due to deadlock risk and difficulty proving linearizability of multi-unit allocations and policy swaps.
- **Consequences:** Linearizable snapshots, deterministic replay independent of worker completion order, and explicit 503 backpressure on queue saturation or barrier timeout.

## ADR-05: IDRL 1.0 Preservation vs. IDRL 1.1 Runtime Semantics
- **Context:** Assignment 2 (`assignment2.idrl`, IDRL 1.0) had subtle interactions: removing the `"fire"` tag on denial prevented rule 65 (`fire_denied_safety_guard`) from matching; rule 60 omitted `HAZARD injury IS "reported"` and `HAZARD trapped IS "reported"`; rules 40/35 did not exclude reported hazards.
- **Decision:** Keep `assignment2.idrl` verbatim as a regression test fixture and use `default.idrl` (IDRL 1.1) at runtime. Additionally enforce an independent Java `ExecutionGate` so notes can never suppress dispatches, missing confirmed pins block holds, denied fire blocks fire requests, and review/clarify actions cannot co-exist with requested resources (`POLICY_CONFLICT`).

## ADR-06: Deterministic Synthetic Routing & Logical Simulation Clock
- **Decision:** Replace wall-clock `NOW` calls and straight-line/OSRM routing inside the simulator with an integer logical clock (elapsed seconds) and recursive DFS (`RecursiveRouter`) over the full connected component of the synthetic 6-zone Rawalpindi/Islamabad graph. Missing ETAs return no candidate rather than fabricating distances.

## ADR-07: Legacy Behavior Wins on Conflicts (Existing `backend/assess.py` & `web/`)
- **Resolution:** In `backend/assess.py`, `_validate_and_map` keeps its exact output dictionary shape and tag ordering. Stricter SE314 requirements (such as `place_text` <= 256 chars, `affected` <= 1,000,000, `fire_tag_suppressed` flag, and conflict diagnostics when both `explicit_referral` and `explicit_non_emergency` are true) are applied in `semester/bridge/produce.py` rather than altering legacy `/api/v1` behavior, except for the two documented bug fixes (B01 and B02 rejecting `bool` as `int`) and extracting `_normalize_facts`.

## ADR-08: Appendix C (`default.idrl`) Rule 10 vs. Part 2.3 Row 10 Summary
- **Observation:** Part 2.3 Row 10 ("Weak fire tag: fire tag only, unknown fire, place present") summarizes expected matches as `10 in 1.1 and no match in 1.0`. However, Appendix C (`default.idrl`) Rule 10 (`insufficient_detail`, priority 10) copied verbatim still includes `TAG "fire"` inside `WHEN NOT (TAG "crash" OR TAG "medical" OR TAG "fire" ...)`, identical to Appendix B (`assignment2.idrl`).
- **Resolution:** Keep Appendix C (`default.idrl`) verbatim as mandated by Part 2.1 ("Copy Appendix A to Idrl.g4, B to test resources only, C to default.idrl"). Under verbatim Appendix C, a `fire` tag with unknown `fire` hazard produces no rule matches (`[]`) and defaults independently to `clarify` / `unknown` with empty resources, matching the summary's action/urgency/resources while accurately reflecting the verbatim policy text.

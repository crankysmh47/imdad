# Concurrency Architecture, Proof Obligation & Stress Evidence

## 1. Concurrency Design
- **Single Writer (`imdad-coordinator`):** Exclusively owns `ZoneGraph`, `DispatchState`, `PolicyCatalog`, and `EventJournal`. No HTTP or worker thread ever mutates domain ADTs.
- **Bounded Command Queue:** `ArrayBlockingQueue<>(512)` transfers immutable `Command` records with `CompletableFuture` completion handles. Queue saturation returns `503 CAPACITY_EXCEEDED` with `Retry-After: 1` immediately without blocking.
- **Bounded Evaluator Pool:** Fixed pool (default 4 threads `imdad-eval-worker-N`, bounded 200-job queue) evaluates open cases concurrently over immutable snapshots (`WorldView`, `ZoneGraphView`, `CompiledPolicy`) under a 5-second cycle barrier timeout.
- **Atomic Publication:** Candidate state (`DispatchState`, `PolicyCatalog`, `EventJournal` copies) is mutated only on the coordinator thread, validated via `checkRep()`, and published as one immutable `WorldView` via `AtomicReference.set(...)` before completing the command future.

## 2. Linearizability & Exclusivity Proof Obligation
1. **Base case:** Initial `DispatchState` has `bindings = ∅`, satisfying unit and `(case, capability)` uniqueness.
2. **Isolation of workers:** Worker jobs receive only immutable `CaseSnapshot`, `CompiledPolicy`, `ZoneGraphView`, and `WorldView`. Workers cannot mutate `DispatchState`, cannot see candidate mutations from other workers, and cannot publish bindings.
3. **Inductive step (serial reduction):** All binding insertions execute serially inside `SimulationCoordinator.runPlanningCycle` in deterministic order (`Urgency` -> highest resource-producing rule priority -> `openedSeq` -> `caseId`). Before inserting any hold, `DispatchState.tryCreateHold` rechecks unit serviceability, unit exclusivity, `(caseId, capability)` exclusivity, confirmed pin, and current decision. Deletions (`UNIT_LOST`, expiry, close, facts/pin/policy release) preserve uniqueness trivially.
4. **Failure atomicity & visibility:** Any worker exception or 5s barrier timeout cancels remaining tasks and discards candidate copies; the prior `AtomicReference<WorldView>` remains intact. Successful cycles publish `WorldView` atomically before completing the caller future (`happens-before` via `AtomicReference` and `CompletableFuture`).
5. **Scope limitation:** This guarantees safety, exclusivity, and linearizability under bounded work, not starvation-freedom under sustained external overload beyond queue capacity 512.

## 3. Measured Contention & Worker Overlap Results (`stress-summary.md`)
Executed via `java -jar target/imdad-sim.jar --stress --workers 4 --seed 314 --reps 20` (100-case/200-event batch against 10 units + 20-client latch race per config, with `CyclicBarrier(workers)` overlap verification):

| Workers | Repetitions | Duration (ms) | Max Parallel Workers | Distinct Worker Threads | Invariant Failures |
|---:|---:|---:|---:|---:|---:|
| 1 | 20 | 1315 | 1 | 1 | 0 |
| 2 | 20 | 469 | 2 | 2 | 0 |
| 4 | 20 | 381 | 4 | 4 | 0 |
| 8 | 20 | 410 | 8 | 8 | 0 |

Additionally, `ContentionAndReplayTest` verifies a 100-client `CountDownLatch` race against 1 serviceable unit (`A01`): 1 winner (`HELD`), 99 `WAITING`, 0 duplicate claims, and >= 2 overlapping `imdad-eval-worker-*` threads confirmed via `CyclicBarrier(4)`.

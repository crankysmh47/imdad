# System Architecture & ADT Register

## 1. Overview
Imdad SE314 extends the existing FastAPI + vanilla-JS Imdad prototype with an isolated, offline-capable Java 21 simulation engine (`pk.edu.imdad`) connected via an offline Python facts bridge (`semester/bridge/produce.py`).

- **UML Diagrams:**
  - [01-domain.svg](uml/01-domain.svg) ([source](uml/01-domain.puml))
  - [02-agent.svg](uml/02-agent.svg) ([source](uml/02-agent.puml))
  - [03-language.svg](uml/03-language.svg) ([source](uml/03-language.puml))
  - [04-sequence.svg](uml/04-sequence.svg) ([source](uml/04-sequence.puml))
  - [05-state.svg](uml/05-state.svg) ([source](uml/05-state.puml))

## 2. Architectural Decisions
Full decision records with alternatives and consequences are maintained in [decisions.md](decisions.md) (`ADR-01` through `ADR-08`):
- Separate Java 21 simulator (`127.0.0.1:8314`, `/sim/v1/*`) with zero writes to SQLite or `/api/v1` approval endpoints.
- Single-writer coordinator (`SimulationCoordinator`) with bounded 512-command queue, 4-worker evaluation pool (5s barrier timeout), and atomic `AtomicReference<WorldView>` snapshot publication.
- ANTLR 4.13.2 visitor + immutable sealed AST + runtime `ExecutionGate` independent of policy text.
- Deterministic logical clock (seconds) and recursive DFS over the entire connected component of the synthetic 6-zone graph.

## 3. ADT Abstraction Functions & Representation Invariants

| ADT | Class | Abstraction Function (AF) | Representation Invariant (`checkRep()`) |
|---|---|---|---|
| `ZoneGraph` | `pk.edu.imdad.sim.ZoneGraph` | `zones`, symmetric `adjacency`, and `etaMatrix` represent reachable service zones and travel estimates. | 1..64 valid zone IDs, `adjacency.keySet().equals(zones)`, no self-edges, symmetric edges, all ETAs `>= 0` referencing known zones and valid unit IDs. |
| `DispatchState` | `pk.edu.imdad.state.DispatchState` | Maps of `cases`, `units`, `bindings`, and logical counters `now`/`seq`/`cycleId` represent open/closed cases and exclusive unit claims. | Keys match IDs; positive revision/generation; every binding references an open case and serviceable unit of matching capability; at most 1 binding per `unitId` and per `(caseId, capability)`; every `HELD` binding has confirmed pin, matching `policyHash` & `factsRevision`, `SUGGEST_DISPATCH` decision, and `expiresAt > now`. |
| `PolicyCatalog` | `pk.edu.imdad.state.PolicyCatalog` | `policiesByHash` + `activeHash` represent the selected active policy and historical policy archive. | `activeHash` exists in `policiesByHash`; every entry hash matches LF-normalized SHA-256; 1..128 rules sorted stably by descending priority then `sourceIndex`; unique lowercase rule names. |
| `EventJournal` | `pk.edu.imdad.state.EventJournal` | Receipt index, accepted command log, and trace stream represent committed run history. | `receipts.size() == payloadHashes.size() <= 20,000`; monotone `seq` across traces; every trace references a registered policy hash. |

All four ADTs check `assert checkRep();` on entry and in `finally` on every public exit, validate constructor inputs before `assert checkRep();`, enforce deep defensive copying at all boundaries, and restrict `DispatchState` mutations to its owning coordinator thread (`requireOwner()`).

## 4. API & Package Inventory
- `pk.edu.imdad.model`: Immutable records (`Facts`, `Decision`, `Pin`, `CaseSnapshot`, `UnitSnapshot`, `Binding`, `Alert`, `Trace`, `Candidate`, `PolicyRuleMeta`, `PolicySummary`, `WorldView`, `Receipt`, `EventEnvelope`, `EventPayload`, `CompiledPolicy`, `Compilation`, `ZoneGraphView`, `Diagnostic`), enums (`Tag`, `Hazard`, `HazardStatus`, `Flag`, `Capability`, `Action`, `Urgency`, `CasePhase`, `BindingStage`, `UnitStatus`, `CloseReason`, `EventType`, `ErrorCode`), `StrictJson`, `CanonicalHash`, `ModelPreconditions`, `DomainException`.
- `pk.edu.imdad.model.ports`: `PolicyCompiler`, `Evaluator`, `Router`, `Coordinator`.
- `pk.edu.imdad.idrl`: `SourceSpan`, `IdrlNode`, `PolicyNode`, `RuleNode`, `RelOp`, `Expr`, `Effect`, `IdrlCompiler`, `IdrlEvaluator`, `ExecutionGate`.
- `pk.edu.imdad.sim`: `ZoneGraph`, `RecursiveRouter`, `WorldFixtures`.
- `pk.edu.imdad.state`: `DispatchState`, `PolicyCatalog`, `EventJournal`.
- `pk.edu.imdad.agent`: `TriageAgent`, `AllocationAgent`, `MonitorAgent`, `EscalationAgent`, `SimulationCoordinator`.
- `pk.edu.imdad.api`: `SimulationServer`, `ReplayRunner`, `StressRunner`, `Main`.

## 5. Threat Model & Educational Limitations
- **Educational Simulation Only:** Zones (`RWP`, `SAD`, `SAT`, `CHK`, `ISB`, `ISO`), coordinates, ETAs, and IDRL rules are synthetic educational fixtures. No Rescue 1122 protocol approval, clinical validity, or real dispatch capability is claimed.
- **Local Loopback Trust Boundary:** The Java HTTP server binds strictly to `127.0.0.1`, checks `Host` and `Origin`, requires `X-Imdad-Simulation: 1` on `POST` mutations, caps bodies (128 KiB / 2 MiB), renders UI strings strictly via `textContent`, and returns no stack traces.
- **Quantity Limitation:** Because `Decision.resources` is a deduplicated ordered capability list, IDRL cannot express unit multiplicity (e.g. two ambulances for one case); max one unit per capability per case is enforced.
- **State Persistence:** Simulation state is intentionally in-memory per run (`POST /reset` starts a clean run; `GET /journal` exports JSONL for offline replay).

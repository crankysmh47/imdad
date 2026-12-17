# Testing Strategy, Partition Matrix & Measured Coverage

## 1. Test-First Verification Suites
Every feature part and bug fix was committed with failing behavioral tests first (`semester/evidence/tests/part*-failing.txt`, `b01-before.txt`, `b02-before.txt`) before the corresponding implementation commit (`part*-passing.txt`, `b01-after.txt`, `b02-after.txt`).

| Suite | File | Scope & Partitions Verified |
|---|---|---|
| Contract & Strict JSON | `ContractModelTest.java` | Part 1 sample envelope, key-order-insensitive canonical payload hash, invalid counts (`-1`, `1000001`, `true`, `"1"`, `1.5`), duplicate JSON keys, unknown fields, invalid IDs, cross-field `Facts` consistency, all 7 example event files |
| IDRL Compiler | `IdrlCompilerTest.java` | Both 1.0 & 1.1 policies, mixed keywords, `#` inside quotes, escapes, CRLF/LF hashing, empty/NUL/>64 KiB/>8192 tokens, paren depth 32 vs 33, NOT run 32 vs 33, combined rule complexity 64 vs 65, underflow, duplicate rule names, priorities/counts/notes bounds, duplicate effects, unreachable bad literals |
| IDRL Evaluator & Gate | `IdrlEvaluatorTest.java` | `NOT > AND > OR` precedence, equal-priority source order, `affected == null` makes all 6 comparisons false & `NOT (AFFECTED != 1)` true, independent first `ACTION`/`URGENCY` defaults, `ExecutionGate` blocks (`UNCONFIRMED_PIN`, `STALE_FACTS`, `POLICY_CONFLICT`) |
| Golden Traces | `IdrlGoldenTracesTest.java` | All 10 golden rows against `assignment2.idrl` and `default.idrl`, Case 2 without hazard evidence, minimal true + near-miss false per rule for all 12 rules |
| Assertions Profile | `AssertionsEnabledTest.java` | Verifies `-ea` is active in the main Surefire verification profile |
| Routing & Graph | `ZoneGraphAndRouterTest.java` | Full connected component recursive DFS, cycles, disconnected `ISO`, remote unit beating local, lexical tie-break, off-duty exclusion, empty roster |
| ADTs & Rep Exposure | `AdtInvariantsAndRepExposureTest.java` | Constructor/accessor mutation safety across `ZoneGraph`, `DispatchState`, `PolicyCatalog`, `EventJournal`, plus reflection whitebox `checkRep()` failure checks on all 4 ADTs |
| Coordinator & Agents | `CoordinatorBehaviorTest.java` | Failover on `UNIT_LOST`, 409 stale generation/duplicate approval, 120s hold expiry + `PAUSED` + `RETRY`, 60s shortage escalation once, chronological tick tie order, worker failure rollback (503), policy swap freezing `MANUAL_REVIEW` while preserving `ASSIGNED` unit |
| HTTP API & Static | `HttpApiIntegrationTest.java` | All 10 `/sim/v1/*` routes, static allowlist, 400/403/404/409/413/415/422 statuses, no stack traces |
| Contention & Replay | `ContentionAndReplayTest.java` | 100-case/200-event batch + `C001` close reallocating `C011->A01`, 100-thread latch race against 1 unit, 4-worker `CyclicBarrier` overlap proof, cycle-by-cycle replay digest + mutation detection, 512-queue saturation 503 |
| End-to-End Offline | `EndToEndOfflineTest.java` | Real subprocess `python -m semester.bridge.produce --scenario urdu` -> Java server -> pin confirm -> unit loss failover -> approval -> threshold live policy reload -> journal replay |
| Python Bridge & Bugs | `semester/bridge/test_produce.py`, `test_bug_sprint.py` | Characterization of `_validate_and_map`, offline socket guard, multi-turn Urdu negation & raw fire suppression, retry bounds, B01 (`affected=True`), B02 (`seq=True`) |

## 2. Assertions-On vs. Assertions-Off Execution
- **With `-ea` (default `mvnw clean verify`):** 37 tests run, 37 passed, 0 failed, 0 skipped (`semester/evidence/tests/part5-verify.txt`).
- **Without `-ea` (`mvnw test -DeaFlag= -Dtest=!AssertionsEnabledTest`):** 36 domain/integration tests run, 36 passed, 0 failed, 0 skipped (`semester/evidence/tests/part5-no-ea.txt`).

## 3. Measured JaCoCo Coverage (`semester/evidence/tests/jacoco-summary.txt`)
Measured via JaCoCo 0.8.14 on `mvn clean verify` (excluding generated ANTLR lexer/parser):
- **Overall:** Instructions `14,301 / 17,913` (**79.84%**), Branches `1,268 / 1,976` (**64.17%**), Lines `2,744 / 3,308` (**82.95%**), Methods `329 / 356` (**92.42%**)
- `pk.edu.imdad.idrl`: **90.8%** instructions, **75.5%** branches, **94.0%** lines
- `pk.edu.imdad.sim`: **90.1%** instructions, **67.2%** branches, **91.8%** lines
- `pk.edu.imdad.agent`: **85.7%** instructions, **75.7%** branches, **86.4%** lines
- `pk.edu.imdad.model`: **84.6%** instructions, **68.0%** branches, **87.7%** lines
- `pk.edu.imdad.state`: **81.1%** instructions, **60.4%** branches, **89.4%** lines
- `pk.edu.imdad.api`: **49.5%** instructions, **37.5%** branches, **51.9%** lines *(uncovered branches primarily in `Main` CLI argument parsing and `StressRunner`, which are exercised directly in standalone JVM invocations via `scripts/stress.ps1` and `scripts/start.ps1` rather than inside unit tests).*

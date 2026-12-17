# Six-Minute Demonstration Walkthrough & Viva Guide

## 1. Offline Launch (Clean Checkout)
From `semester/`:
```powershell
.\scripts\verify.ps1 -Offline
.\scripts\start.ps1 -Port 8314
```
Open `http://127.0.0.1:8314/` in a browser. Keep **Play** paused during deterministic walkthrough steps.

## 2. Timed Walkthrough (6 Minutes)

| Time | Action | Expected Visible Evidence |
|---|---|---|
| `0:00–0:40` | Open `http://127.0.0.1:8314/`, then run `.\.venv\Scripts\python -m semester.bridge.produce --scenario urdu --base http://127.0.0.1:8314` from repo root | Case `C1` appears with `crash`, `injury=reported`, `affected=1`, Urdu `مری روڈ` (`dir="auto"`), rule `crash_with_injury` (80), `ambulance` requested, phase `NEEDS_PIN`, 0 holds. |
| `0:40–1:30` | Click **Confirm Simulated Pin** (`RWP`), then click **Set Offline** on `RWP-A1` | `RWP-A1` (240s) is held first; toggling `RWP-A1` offline logs `UNIT_LOST:RWP-A1` and automatically holds `SAD-A2` (360s). |
| `1:30–2:00` | Click **Approve Unit** on `SAD-A2`, then click **Close Case** | Phase transitions `HELD` -> `ASSIGNED` -> `CLOSED`; `SAD-A2` returns to `available`. |
| `2:00–3:10` | Click **Load Threshold** (`affected=2`, confirmed `RWP` pin). Switch to **Policy Editor**, change `>= 3` to `>= 2` in rule 100, click **Validate** then **Activate Policy** | Initially `ambulance` only (`crash_with_injury`); after live activation without restart, new hash activates and `rescue` (`CHK-R1`) is also held. |
| `3:10–3:40` | Delete `THEN` from a rule and click **Validate**; then click **Revert to Active** and close `C1` | Located `parser SYNTAX_ERROR` with line/column; active hash and bindings remain completely untouched. |
| `3:40–4:30` | Click **Load Compound** (no pin), inspect decision, then click **Confirm Simulated Pin** | Three capabilities (`ambulance`, `fire`, `rescue`) requested with `UNCONFIRMED_PIN`, 0 premature holds; pin confirmation holds `RWP-A1`, `SAT-F1`, `CHK-R1`. |
| `4:30–5:35` | Click **Export Journal** (`run.jsonl`), click **Reset…** choosing `stress` fixture (`run-stress`), then click **Load Contention** | 100 cases (`C001`–`C100`), 10 distinct holds (`A01`–`A10`), 90 `WAITING`, zero duplicate claims. |
| `5:35–6:00` | Run `.\scripts\replay.ps1 -Journal .\evidence\demo\run.jsonl` and show `docs/bugs/B01.md` & `B02.md` | Cycle-by-cycle canonical SHA-256 digest matches; show measured stress & JaCoCo results. |

## 3. Viva Defense Quick Answers
- **Why can a fire tag disappear?** On `"آگ نہیں لگی"` (`hazards.fire=denied`), normalization removes `"fire"` from `tags` so fire-tag rules cannot trigger, while `fire_tag_suppressed` preserves the audit trail for IDRL 1.1 rule 65.
- **Why can a note never suppress a dispatch?** Notes only append informational strings to `Decision.notes`. Capabilities come from `DISPATCH` effects and are gated independently by `ExecutionGate`.
- **Why does no pin block allocation?** `ExecutionGate.check` requires `pin != null && pin.confirmed()` before permitting any hold (`NEEDS_PIN` phase).
- **Why do stale approvals fail?** `DispatchState.applyApprove` checks `expectedGeneration`, `HELD` stage, `now < expiresAt`, `policyHash`, and `factsRevision`, returning HTTP 409 without mutation on any mismatch.
- **How does recursive routing terminate?** `RecursiveRouter.visit` passes a shared `seen` set per request, immediately returning on visited zones; with finite zones `V <= 64`, recursion depth is at most `V + 1` in `O(V + E + U)`.
- **Where does state become visible?** Only after the single coordinator thread finishes serial reduction, validates `checkRep()` on all ADTs, and swaps the immutable `WorldView` via `AtomicReference.set`.
- **Why can invalid syntax never partially activate?** `IdrlCompiler` runs lexing, pre-parse bounds, full parse through `EOF`, and semantic checks before returning `Compilation.Success`. Any error discards the whole candidate and leaves `PolicyCatalog` untouched.

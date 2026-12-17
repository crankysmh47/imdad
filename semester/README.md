# Imdad SE314 — IDRL Closed-Loop Simulation Module

Educational closed-loop emergency triage & routing simulation built additively atop the inherited Imdad system (`6cc848c913cef36017c2db85f04410fd93ba9022`).

> **Disclaimer:** All zones (`RWP`, `SAD`, `SAT`, `CHK`, `ISB`, `ISO`), coordinates, travel ETAs, and IDRL rules are synthetic educational fixtures. No Rescue 1122 protocol approval, clinical validity, or real emergency dispatch capability is claimed.

## Quick Start (From `semester/`)

```powershell
# 1. Run full verification (builds shaded JAR, runs Java + Python + inherited checks)
.\scripts\verify.ps1

# 2. Run fully offline using cached dependencies
.\scripts\verify.ps1 -Offline

# 3. Start the standalone simulation server + UI (http://127.0.0.1:8314/)
.\scripts\start.ps1 -Port 8314

# 4. Stream an offline Urdu incident from the repository root (separate terminal)
..\.venv\Scripts\python -m semester.bridge.produce --scenario urdu --base http://127.0.0.1:8314

# 5. Run contention benchmark & headless journal replay (from semester/)
.\scripts\stress.ps1 -Workers 4 -Seed 314
.\scripts\replay.ps1 -Journal .\evidence\demo\run.jsonl
```

## Key Documentation
- [Upgrade Plan](docs/upgrade-plan.md) & [Engineering Decisions (ADRs)](docs/decisions.md)
- [Architecture, ADT AF/RI Register & Threat Note](docs/architecture.md)
- [Wire Contracts & HTTP API](docs/contracts.md) & [IDRL 1.0 vs. 1.1 Reference](docs/idrl.md)
- [Testing Matrix & JaCoCo Coverage](docs/testing.md) & [Concurrency Proof & Stress Evidence](docs/concurrency.md)
- [Bug Reports B01](docs/bugs/B01.md) & [B02](docs/bugs/B02.md)
- [6-Minute Demo Walkthrough & Viva Guide](docs/demo.md)
- [Rubric Evidence Index](docs/rubric.md) & [Release Manifest](docs/submission.md)

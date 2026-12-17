#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SEMESTER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
WORKERS="${1:-4}"
SEED="${2:-314}"
exec java -ea -jar "$SEMESTER_DIR/target/imdad-sim.jar" --stress --workers "$WORKERS" --seed "$SEED" --reps 20 \
  --out-json "$SEMESTER_DIR/evidence/tests/stress-summary.json" \
  --out-md "$SEMESTER_DIR/evidence/tests/stress-summary.md"

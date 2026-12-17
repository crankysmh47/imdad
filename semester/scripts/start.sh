#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SEMESTER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
PORT="${1:-8314}"
exec java -ea -jar "$SEMESTER_DIR/target/imdad-sim.jar" --port "$PORT"

#!/usr/bin/env bash
set -euo pipefail
SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SEMESTER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
JOURNAL="${1:?Usage: replay.sh <journal.jsonl>}"
exec java -ea -jar "$SEMESTER_DIR/target/imdad-sim.jar" --replay "$JOURNAL"

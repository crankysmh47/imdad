#!/usr/bin/env bash
set -euo pipefail

SCRIPT_DIR="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
SEMESTER_DIR="$(cd "$SCRIPT_DIR/.." && pwd)"
REPO_ROOT="$(cd "$SEMESTER_DIR/.." && pwd)"

OFFLINE_FLAG=""
if [[ "${1:-}" == "--offline" ]]; then
  OFFLINE_FLAG="-o"
fi

if [[ -x "$SEMESTER_DIR/.tools/jdk-21/bin/java" ]]; then
  export JAVA_HOME="$SEMESTER_DIR/.tools/jdk-21"
fi

VENV_PY="$REPO_ROOT/.venv/bin/python"
if [[ ! -x "$VENV_PY" ]]; then
  VENV_PY="python3"
fi

(cd "$SEMESTER_DIR" && ./mvnw $OFFLINE_FLAG clean verify && ./mvnw $OFFLINE_FLAG javadoc:javadoc)
(cd "$REPO_ROOT" && "$VENV_PY" -m pytest semester/bridge && "$VENV_PY" checks/smoke.py && "$VENV_PY" checks/location.py && "$VENV_PY" checks/next_release.py && "$VENV_PY" backend/verify.py && node --test web/tests/run_tests.mjs)

echo "ALL VERIFICATIONS PASSED"

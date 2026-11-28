#!/usr/bin/env bash
set -euo pipefail
cd "$(dirname "$0")/.."

echo "Stopping anything on port 8001..."
if command -v lsof >/dev/null 2>&1; then
  PIDS="$(lsof -tiTCP:8001 -sTCP:LISTEN || true)"
  if [[ -n "${PIDS}" ]]; then
    # shellcheck disable=SC2086
    kill -9 ${PIDS} || true
  fi
fi
pkill -f "uvicorn main:app" 2>/dev/null || true
sleep 1

echo "Starting face service..."
exec ./scripts/start-face-service.sh

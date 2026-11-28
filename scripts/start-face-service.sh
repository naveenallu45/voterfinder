#!/usr/bin/env bash
set -euo pipefail

ROOT="$(cd "$(dirname "$0")/.." && pwd)"
SERVICE_DIR="$ROOT/python-services/face-service"
cd "$SERVICE_DIR"

PYTHON_BIN="${PYTHON_BIN:-}"
if [[ -z "$PYTHON_BIN" ]]; then
  # Prefer 3.11/3.12 for DeepFace; 3.13 works with TF 2.20+
  for candidate in python3.12 python3.11 python3.13 python3; do
    if command -v "$candidate" >/dev/null 2>&1; then
      PYTHON_BIN="$(command -v "$candidate")"
      break
    fi
  done
fi

if [[ -z "${PYTHON_BIN}" ]]; then
  echo "No Python found. Install Python 3.11–3.13."
  exit 1
fi

echo "Using $PYTHON_BIN ($("$PYTHON_BIN" -V 2>&1))"

VENV_DIR="$SERVICE_DIR/.venv"
ALT_VENV_DIR="${HOME}/.cache/voterfinder-face-venv"

ensure_venv() {
  local target="$1"
  if [[ -x "$target/bin/python" && -f "$target/bin/activate" ]]; then
    echo "Using existing venv: $target"
    return 0
  fi

  echo "Creating virtualenv at $target ..."
  rm -rf "$target"
  if ! "$PYTHON_BIN" -m venv "$target"; then
    echo "Failed to create venv at $target"
    return 1
  fi
  if [[ ! -f "$target/bin/activate" ]]; then
    echo "venv created but activate script missing at $target"
    return 1
  fi
  return 0
}

# Drop a broken/incomplete venv
if [[ -d "$VENV_DIR" && ! -f "$VENV_DIR/bin/activate" ]]; then
  echo "Removing incomplete local .venv"
  rm -rf "$VENV_DIR"
fi

if ! ensure_venv "$VENV_DIR"; then
  echo "Local .venv failed (folder permissions). Trying $ALT_VENV_DIR"
  ensure_venv "$ALT_VENV_DIR"
  VENV_DIR="$ALT_VENV_DIR"
fi

# shellcheck disable=SC1091
source "$VENV_DIR/bin/activate"

echo "Installing core dependencies..."
python -m pip install --upgrade pip
python -m pip install -r requirements-core.txt

echo "Installing DeepFace / TensorFlow (may take several minutes)..."
if ! python -m pip install -r requirements.txt; then
  echo
  echo "WARNING: Full face-recognition install failed."
  echo "PDF import/OCR can still run; face search may be unavailable."
  echo "On Apple Silicon + Python 3.13, TensorFlow 2.20+ is required."
  echo "Optional: brew install python@3.12 && PYTHON_BIN=\$(brew --prefix python@3.12)/bin/python3.12 ./scripts/start-face-service.sh"
  echo
fi

echo "Starting face service on http://127.0.0.1:8001 ..."
exec python -m uvicorn main:app --host 127.0.0.1 --port 8001 --reload

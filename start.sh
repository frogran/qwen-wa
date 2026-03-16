#!/usr/bin/env bash
# -----------------------------------------------------------------------------
# Qwen-WA - single launcher script
# Starts: WhatsApp bridge (Node.js) + FastAPI backend (Python) + Next.js frontend
# -----------------------------------------------------------------------------
set -euo pipefail

ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
ENV_FILE="$ROOT/.env"

# Ensure Homebrew bin is on PATH (needed for node/npm on macOS)
# Append homebrew so it doesn't shadow conda/pyenv Python that has the packages
export PATH="$PATH:/opt/homebrew/bin:/usr/local/bin"

# Find a python3 that has uvicorn; prefer the one already on PATH
PYTHON3=""
for candidate in python3 python3.13 python3.12 python3.11; do
  if command -v "$candidate" &>/dev/null && "$candidate" -c "import uvicorn" &>/dev/null 2>&1; then
    PYTHON3="$(command -v "$candidate")"
    break
  fi
done
if [ -z "$PYTHON3" ]; then
  echo "[qwen-wa] ERROR: No python3 with uvicorn found. Run: pip install uvicorn fastapi aiosqlite" >&2
  exit 1
fi

# Load .env if present (parse manually to avoid set -u conflicts with source)
if [ -f "$ENV_FILE" ]; then
  while IFS='=' read -r key value; do
    # Skip comments and blank lines
    [[ "$key" =~ ^[[:space:]]*# ]] && continue
    [[ -z "$key" ]] && continue
    # Strip inline comments and leading/trailing whitespace from value
    value="${value%%#*}"
    value="${value%"${value##*[![:space:]]}"}"
    export "$key=$value"
  done < "$ENV_FILE"
fi

BRIDGE_PORT="${BRIDGE_PORT:-3001}"
BACKEND_PORT="${BACKEND_PORT:-8000}"
FRONTEND_PORT="${FRONTEND_PORT:-3000}"

LOG_DIR="$ROOT/data/logs"
mkdir -p "$LOG_DIR"

BRIDGE_LOG="$LOG_DIR/bridge.log"
BACKEND_LOG="$LOG_DIR/backend.log"
FRONTEND_LOG="$LOG_DIR/frontend.log"

PID_FILE="$ROOT/data/.pids"

# -- Helpers -------------------------------------------------------------------
info()    { echo -e "\033[0;32m[qwen-wa]\033[0m $*"; }
warning() { echo -e "\033[0;33m[qwen-wa]\033[0m $*"; }
error()   { echo -e "\033[0;31m[qwen-wa]\033[0m $*" >&2; }

check_port_free() {
  local port=$1
  if lsof -Pi :"$port" -sTCP:LISTEN -t >/dev/null 2>&1; then
    error "Port $port is already in use. Stop the existing process and try again."
    exit 1
  fi
}

wait_for_port() {
  local port=$1
  local name=$2
  local max=30
  local i=0
  while ! lsof -Pi :"$port" -sTCP:LISTEN -t >/dev/null 2>&1; do
    sleep 1
    i=$((i+1))
    if [ "$i" -ge "$max" ]; then
      error "$name failed to start on port $port after ${max}s. Check $LOG_DIR."
      return 1
    fi
  done
  info "$name ready on port $port"
}

# -- Pre-flight checks ---------------------------------------------------------
info "Running pre-flight checks..."

# Check Node.js
if ! command -v node &>/dev/null; then
  error "Node.js not found. Install from https://nodejs.org"
  exit 1
fi

# Check Python 3.11+
PY_VER=$("$PYTHON3" -c "import sys; print(f'{sys.version_info.major}.{sys.version_info.minor}')")
if "$PYTHON3" -c "import sys; sys.exit(0 if sys.version_info >= (3,11) else 1)"; then
  info "Python $PY_VER ($(command -v "$PYTHON3"))"
else
  error "Python 3.11+ required (found $PY_VER at $PYTHON3)"
  exit 1
fi

check_port_free "$BRIDGE_PORT"
check_port_free "$BACKEND_PORT"
check_port_free "$FRONTEND_PORT"

# -- Install dependencies ------------------------------------------------------
info "Installing bridge dependencies..."
cd "$ROOT/bridge"
if [ ! -d node_modules ]; then
  npm install --silent
fi

info "Installing backend dependencies..."
cd "$ROOT/backend"
if ! "$PYTHON3" -c "import fastapi" &>/dev/null; then
  "$PYTHON3" -m pip install -q -e . 2>&1 | tail -5
fi

info "Installing frontend dependencies..."
cd "$ROOT/frontend"
if [ ! -d node_modules ]; then
  npm install --silent
fi

# Build Next.js if not built
if [ ! -d .next ]; then
  info "Building frontend (first run)..."
  npm run build 2>&1 | tail -10
fi

# -- Launch processes ----------------------------------------------------------
info "Starting WhatsApp bridge on port $BRIDGE_PORT..."
cd "$ROOT/bridge"
BRIDGE_PORT="$BRIDGE_PORT" BACKEND_URL="http://localhost:$BACKEND_PORT" \
  node index.js > "$BRIDGE_LOG" 2>&1 &
BRIDGE_PID=$!

info "Starting FastAPI backend on port $BACKEND_PORT..."
cd "$ROOT/backend"
BRIDGE_URL="http://localhost:$BRIDGE_PORT" \
  "$PYTHON3" -m uvicorn main:app \
    --host 0.0.0.0 \
    --port "$BACKEND_PORT" \
    --log-level info \
  > "$BACKEND_LOG" 2>&1 &
BACKEND_PID=$!

info "Starting Next.js frontend on port $FRONTEND_PORT..."
cd "$ROOT/frontend"
PORT="$FRONTEND_PORT" \
NEXT_PUBLIC_BACKEND_URL="http://localhost:$BACKEND_PORT" \
NEXT_PUBLIC_WS_URL="ws://localhost:$BACKEND_PORT/ws" \
  npm start > "$FRONTEND_LOG" 2>&1 &
FRONTEND_PID=$!

# Save PIDs
echo "$BRIDGE_PID $BACKEND_PID $FRONTEND_PID" > "$PID_FILE"

# -- Wait for services ---------------------------------------------------------
info "Waiting for services to be ready..."
wait_for_port "$BRIDGE_PORT" "Bridge"
wait_for_port "$BACKEND_PORT" "Backend"
wait_for_port "$FRONTEND_PORT" "Frontend"

echo ""
info "+==============================================+"
info "|         Qwen-WA is running!                  |"
info "-==============================================-"
info "|  Open:  http://localhost:$FRONTEND_PORT             |"
info "|  API:   http://localhost:$BACKEND_PORT              |"
info "|  Bridge: http://localhost:$BRIDGE_PORT             |"
info "-==============================================-"
info "|  Logs:  data/logs/                           |"
info "|  Press Ctrl+C to stop all services           |"
info "+==============================================+"
echo ""

# -- Open browser --------------------------------------------------------------
sleep 1
open "http://localhost:$FRONTEND_PORT" 2>/dev/null || true

# -- Wait and cleanup ----------------------------------------------------------
cleanup() {
  echo ""
  info "Stopping all services..."
  kill "$BRIDGE_PID" "$BACKEND_PID" "$FRONTEND_PID" 2>/dev/null || true
  rm -f "$PID_FILE"
  info "Stopped."
  exit 0
}
trap cleanup SIGINT SIGTERM

# Tail bridge log for QR code display
tail -f "$BRIDGE_LOG" &
TAIL_PID=$!
trap 'cleanup; kill $TAIL_PID 2>/dev/null || true' SIGINT SIGTERM

wait "$BRIDGE_PID" "$BACKEND_PID" "$FRONTEND_PID"

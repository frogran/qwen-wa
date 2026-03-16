#!/usr/bin/env bash
# Stop all Qwen-WA processes
ROOT="$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)"
PID_FILE="$ROOT/data/.pids"

if [ -f "$PID_FILE" ]; then
  read -r PIDS < "$PID_FILE"
  # shellcheck disable=SC2086
  kill $PIDS 2>/dev/null && echo "Stopped processes: $PIDS" || echo "Processes already stopped"
  rm -f "$PID_FILE"
else
  echo "No PID file found at $PID_FILE"
  # Fallback: kill by port
  for PORT in 3001 8000 3000; do
    PID=$(lsof -ti :"$PORT" 2>/dev/null) || true
    if [ -n "$PID" ]; then
      kill "$PID" 2>/dev/null && echo "Killed process on port $PORT (PID $PID)"
    fi
  done
fi

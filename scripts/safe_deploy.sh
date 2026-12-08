#!/usr/bin/env bash
# ==============================================================================
# Safe Zero-Mistake Deploy Script for AWS Stock Project Server
# 1. Takes Last-Known-Good snapshot before touching production
# 2. Validates all Python files (py_compile + AST)
# 3. Smoke-tests FastAPI app on isolated port 8001 (/api/health == 200)
# 4. Only if smoke test passes, restarts stock-backend.service
# 5. Verifies production port 8000 (/api/health == 200); auto-rollbacks on fail
# ==============================================================================
set -euo pipefail

PROJECT_ROOT="/home/ubuntu/stock_project"
BACKEND_DIR="$PROJECT_ROOT/backend"
FRONTEND_DIR="$PROJECT_ROOT/frontend"
VENV_PY="$BACKEND_DIR/venv/bin/python3"
VENV_UVICORN="$BACKEND_DIR/venv/bin/uvicorn"
OPS_DIR="$PROJECT_ROOT/ops"
LKG_BACKEND="$OPS_DIR/last_known_good/backend"
SMOKE_PORT="${SMOKE_PORT:-8011}"
BUILD_FRONTEND="${1:-no}"

mkdir -p "$LKG_BACKEND"

echo "[1/5] Checking current production health & snapshotting Last-Known-Good..."
if curl -sf http://127.0.0.1:8000/api/health >/dev/null 2>&1; then
  "$VENV_PY" "$PROJECT_ROOT/scripts/aws_watchdog.py" || true
  echo "  -> Current production is healthy; LKG snapshot ensured."
else
  echo "  -> Warning: Production is currently not responding; proceeding with staged validation."
fi

echo "[2/5] Running static syntax verification on backend/*.py..."
"$VENV_PY" "$PROJECT_ROOT/scripts/verify_backend.py"

echo "[3/5] Running isolated FastAPI smoke test on port $SMOKE_PORT..."
cd "$BACKEND_DIR"
# Ensure nothing holds port 8001
fuser -k ${SMOKE_PORT}/tcp >/dev/null 2>&1 || true

SMOKE_SKIP_SCHEDULER=1 "$VENV_PY" "$VENV_UVICORN" main:app --host 127.0.0.1 --port "$SMOKE_PORT" >/tmp/stock_smoke.log 2>&1 &
SMOKE_PID=$!

cleanup_smoke() {
  if kill -0 "$SMOKE_PID" >/dev/null 2>&1; then
    kill "$SMOKE_PID" >/dev/null 2>&1 || true
    wait "$SMOKE_PID" >/dev/null 2>&1 || true
  fi
}
trap cleanup_smoke EXIT

SMOKE_OK=0
for i in $(seq 1 20); do
  if curl -sf "http://127.0.0.1:${SMOKE_PORT}/api/health" >/dev/null 2>&1; then
    SMOKE_OK=1
    break
  fi
  if ! kill -0 "$SMOKE_PID" >/dev/null 2>&1; then
    break
  fi
  sleep 1
done

cleanup_smoke
trap - EXIT

if [ "$SMOKE_OK" -ne 1 ]; then
  echo "============================================================"
  echo "  [ABORTED] Smoke test FAILED on port $SMOKE_PORT!"
  echo "  Production service was NOT restarted."
  echo "============================================================"
  tail -n 30 /tmp/stock_smoke.log || true
  exit 1
fi
echo "  -> Smoke test PASSED on port $SMOKE_PORT!"

echo "[4/5] Restarting production stock-backend.service..."
sudo systemctl restart stock-backend.service

PROD_OK=0
for i in $(seq 1 15); do
  if curl -sf http://127.0.0.1:8000/api/health >/dev/null 2>&1; then
    PROD_OK=1
    break
  fi
  sleep 1
done

if [ "$PROD_OK" -ne 1 ]; then
  echo "[CRITICAL] Production failed health check after restart! Triggering automatic rollback..."
  "$VENV_PY" "$PROJECT_ROOT/scripts/aws_watchdog.py"
  exit 1
fi

if [ "$BUILD_FRONTEND" = "with-frontend" ]; then
  echo "[4.5/5] Building & restarting Next.js frontend..."
  cd "$FRONTEND_DIR"
  npm run build
  sudo systemctl restart stock-frontend.service
  sleep 3
  curl -sf http://127.0.0.1:3000/ >/dev/null
fi

echo "[5/5] Updating Last-Known-Good snapshot & final status..."
"$VENV_PY" "$PROJECT_ROOT/scripts/aws_watchdog.py"
curl -s http://127.0.0.1:8000/api/health
echo ""
echo "[SUCCESS] Safe deployment completed with zero errors!"

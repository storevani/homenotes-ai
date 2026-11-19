#!/bin/bash
# Phase C test harness: each phase runs on a fresh server start because
# login/2FA rate limits are in-memory (documented Phase B/C limitation).
# Assumes `npm run build` already passed. Cleans all temp data afterwards.
set -euo pipefail
cd "$(dirname "$0")/.."
PORT="${PORT:-3101}"
BASE="http://127.0.0.1:${PORT}"

start_server() { # $1 = DATA_DIR
  DATA_DIR="$1" PORT="$PORT" HOST=127.0.0.1 node dist-server/src/index.js &
  SRV_PID=$!
  for _ in $(seq 1 50); do
    if curl -sf "$BASE/api/health" >/dev/null 2>&1; then break; fi
    sleep 0.2
  done
  curl -sf "$BASE/api/health" >/dev/null
}
stop_server() { kill "$SRV_PID" 2>/dev/null || true; wait "$SRV_PID" 2>/dev/null || true; }
cleanup() { stop_server 2>/dev/null || true; rm -rf /tmp/hn-c-test /tmp/hn-c-enforce /tmp/hn-c-mig /tmp/hn-smoke; }
trap cleanup EXIT

rm -rf /tmp/hn-c-test /tmp/hn-c-enforce /tmp/hn-smoke
echo "== Phase A: fresh DB flow =="
start_server /tmp/hn-c-test
HN_PHASE=a DATA_DIR=/tmp/hn-c-test BASE="$BASE" node scripts/test-phase-c.mjs
stop_server
echo "== Phase rate: 2FA rate limit (same DB, fresh server) =="
start_server /tmp/hn-c-test
HN_PHASE=rate DATA_DIR=/tmp/hn-c-test BASE="$BASE" node scripts/test-phase-c.mjs
stop_server
echo "== Phase enforce: forced enrollment (fresh DB) =="
start_server /tmp/hn-c-enforce
HN_PHASE=enforce DATA_DIR=/tmp/hn-c-enforce BASE="$BASE" node scripts/test-phase-c.mjs
stop_server
echo "== Phase mig: Phase B DB -> v2 (own server on PORT+1) =="
HN_PHASE=mig BASE="$BASE" node scripts/test-phase-c.mjs
echo "== Regression: Phase B smoke on fresh DB =="
# Smoke now creates a separate temporary database and verified test server.
npm run test:smoke
echo "ALL PHASE-C TESTS PASS"

#!/usr/bin/env bash
# Isolated Phase C harness: no fixed /tmp deletion or pre-existing API target.
set -euo pipefail
cd "$(dirname "$0")/.."

ROOT="$(mktemp -d -t hn-phase-c.XXXXXXXX)"
SRV_PID=""
unset DB_PATH
case "${HOMENOTES_TEST_BACKEND:-node}" in
  node) server=(node dist-server/src/index.js) ;;
  rust) server=(server-rust/target/debug/homenotes-server) ;;
  *) echo "Unknown HOMENOTES_TEST_BACKEND" >&2; exit 2 ;;
esac
export NODE_ENV=test
export HOMENOTES_TEST_NONCE="$(node -e "process.stdout.write(require('node:crypto').randomBytes(24).toString('hex'))")"
export HOMENOTES_TEST_RUN_ROOT="$ROOT"
export HOMENOTES_SERVER_KEY="$(node -e "process.stdout.write(require('node:crypto').randomBytes(32).toString('hex'))")"
export TRUST_PROXY=""
export COOKIE_SECURE=0
export HOMENOTES_PUBLIC_URL=""
export HOST=127.0.0.1

free_port() {
  node -e 'const s=require("node:net").createServer();s.listen(0,"127.0.0.1",()=>{const p=s.address().port;s.close(()=>process.stdout.write(String(p)));});'
}
stop_server() {
  if [[ -z "$SRV_PID" ]]; then return; fi
  kill -TERM "$SRV_PID" 2>/dev/null || true
  for _ in $(seq 1 30); do
    if ! kill -0 "$SRV_PID" 2>/dev/null; then break; fi
    sleep 0.1
  done
  if kill -0 "$SRV_PID" 2>/dev/null; then kill -KILL "$SRV_PID" 2>/dev/null || true; fi
  wait "$SRV_PID" 2>/dev/null || true
  SRV_PID=""
}
cleanup() {
  stop_server
  # Delete only the directory returned by mktemp; never a fixed path.
  rm -rf -- "$ROOT"
}
trap cleanup EXIT
trap 'exit 130' INT
trap 'exit 143' TERM

start_server() {
  local data_dir="$1"
  stop_server
  mkdir -p -- "$data_dir"
  PORT="$(free_port)"
  export PORT
  export BASE="http://127.0.0.1:$PORT"
  DATA_DIR="$data_dir" "${server[@]}" &
  SRV_PID=$!
  local headers=""
  local ready=0
  for _ in $(seq 1 100); do
    if ! kill -0 "$SRV_PID" 2>/dev/null; then break; fi
    headers="$(curl --silent --show-error --max-time 1 -D - -o /dev/null "$BASE/api/health" 2>/dev/null || true)"
    if printf '%s\n' "$headers" | tr -d '\r' | grep -Fqi "x-homenotes-test-instance: $HOMENOTES_TEST_NONCE"; then
      ready=1
      break
    fi
    sleep 0.15
  done
  if [[ "$ready" != 1 ]]; then
    echo "Failed to start an isolated Phase C server" >&2
    exit 1
  fi
  export DATA_DIR="$data_dir"
}

echo "== Phase A: fresh DB, passwords, 2FA and recovery =="
start_server "$ROOT/flow-a"
HN_PHASE=a node scripts/test-phase-c.mjs
stop_server

echo "== Phase rate: same temporary DB, fresh server process =="
start_server "$ROOT/flow-a"
HN_PHASE=rate node scripts/test-phase-c.mjs
stop_server

echo "== Phase enforce: separate fresh DB =="
start_server "$ROOT/enforce"
HN_PHASE=enforce node scripts/test-phase-c.mjs
stop_server

echo "== Phase migration: isolated historical schema upgrade =="
export DATA_DIR="$ROOT/flow-a"
export BASE="http://127.0.0.1:$(free_port)"
MIG_PORT="$(free_port)"
while [[ "$MIG_PORT" == "$(echo "$BASE" | cut -d: -f3)" ]]; do MIG_PORT="$(free_port)"; done
export HOMENOTES_TEST_MIG_PORT="$MIG_PORT"
HN_PHASE=mig node scripts/test-phase-c.mjs

echo "== Phase B smoke: independently isolated server =="
npm run test:smoke
echo "ALL PHASE-C TESTS PASS"

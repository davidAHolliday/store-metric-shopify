#!/usr/bin/env bash
# Dev-machine (non-systemd) restart of the standalone app on :6833.
# Kills whoever holds the port (NOT cloudflared), waits, relaunches with .env.
# Usage: bash scripts/restart_local.sh [--nobuild]
set -u
cd "$(dirname "$0")/.."
[ "${1:-}" = "--nobuild" ] || npm run build >/dev/null 2>&1 || { echo "build failed" >&2; exit 1; }
fuser -k 6833/tcp 2>/dev/null; sleep 2
MM_EMBEDDED=0 NODE_ENV=production nohup node --env-file=.env \
  node_modules/@remix-run/serve/dist/cli.js ./build/server/index.js \
  > /tmp/mm-server.log 2>&1 &
for i in $(seq 1 20); do
  sleep 1
  code="$(curl -s -o /dev/null -w '%{http_code}' http://localhost:6833/ || true)"
  [ "$code" = "200" ] && { echo "UP (rc=$code)"; exit 0; }
done
echo "FAILED to come up; tail of /tmp/mm-server.log:" >&2
tail -20 /tmp/mm-server.log >&2
exit 1

#!/usr/bin/env bash
# UI projects: run before Playwright. The e2e servers must be started fresh by Playwright itself
# (playwright.config.ts has reuseExistingServer: false), on the dedicated ports E2E_API_PORT / E2E_WEB_PORT from
# harness.env. A leftover dev server on those ports would serve old code or the wrong database, so this fails fast
# and names the process instead of letting the suite fail in confusing ways.
#   AUTO-KILL: processes whose command line contains this repo's path are stopped (they are ours: an earlier
#   dev/e2e run). Anything else on the port is reported and left alone.
set -uo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
. ./scripts/harness-env.sh
root="$(pwd)"; rc=0
pids_on() {
  if command -v lsof >/dev/null 2>&1; then lsof -t -nP -iTCP:"$1" -sTCP:LISTEN 2>/dev/null
  elif command -v fuser >/dev/null 2>&1; then fuser -n tcp "$1" 2>/dev/null | tr -s ' ' '\n' | grep -E '^[0-9]+$'
  fi
}
for port in "$E2E_API_PORT" "$E2E_WEB_PORT"; do
  for pid in $(pids_on "$port"); do
    cmd="$(ps -o command= -p "$pid" 2>/dev/null || true)"
    cwd="$( (lsof -a -p "$pid" -d cwd -Fn 2>/dev/null | sed -n 's/^n//p') || readlink "/proc/$pid/cwd" 2>/dev/null || true)"
    case "$cmd $cwd" in
      *"$root"*) echo "stopping leftover server from this repo on port $port (pid $pid: $cmd)"; kill "$pid" 2>/dev/null; sleep 1 ;;
      *) echo "❌ port $port is used by pid $pid ($cmd), not started from this repo. Stop it, or change E2E_API_PORT / E2E_WEB_PORT in harness.env."; rc=1 ;;
    esac
  done
done
exit $rc

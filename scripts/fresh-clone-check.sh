#!/usr/bin/env bash
# Clone the committed repo into a temp dir and start it with ONLY `docker compose up` (base compose file, no dev
# override). Passes if HEALTH_PATH answers exactly (HTTP 200, JSON content type, body HEALTH_BODY) within BOOT_TIMEOUT
# seconds of `docker compose up --build`, build included; and, if web/ exists, the UI and its /api proxy on WEB_PORT.
# Values come from harness.env (env vars override). Uncommitted changes are NOT included — commit first.
# EXCLUDE_BUILD=1 starts the clock after the image build (diagnostics only, not the release gate).
set -euo pipefail

src="$(git rev-parse --show-toplevel)"
. "$src/scripts/harness-env.sh"
TIMEOUT="${TIMEOUT:-$BOOT_TIMEOUT}"
# Through the UI's nginx: /api is stripped before proxying, unless the API's own routes already live under /api.
case "$HEALTH_PATH" in /api/*) web_health="$HEALTH_PATH" ;; *) web_health="/api$HEALTH_PATH" ;; esac
WEB_HEALTH_PATH="${WEB_HEALTH_PATH:-$web_health}"
tmp="$(mktemp -d)"
project="freshclone$$"

if [ -n "$(git -C "$src" status --porcelain)" ]; then
  echo "⚠️  Uncommitted changes exist — they are not part of this check."
fi

cleanup() { (cd "$tmp/repo" && docker compose -p "$project" down -v >/dev/null 2>&1) || true; rm -rf "$tmp"; }
trap cleanup EXIT

# Free the ports if the dev stack is running (with or without the dev override).
(cd "$src" && docker compose down >/dev/null 2>&1) || true
if [ -f "$src/docker-compose.dev.yml" ]; then
  (cd "$src" && docker compose -f docker-compose.yml -f docker-compose.dev.yml down >/dev/null 2>&1) || true
fi

git clone -q "$src" "$tmp/repo"
cd "$tmp/repo"
export COMPOSE_FILE=docker-compose.yml   # what a reviewer runs: the base file only

# Images compose pulls by name (e.g. postgres) are pulled before the clock starts; the Dockerfile's base image is counted.
docker compose -p "$project" pull --quiet --ignore-buildable >/dev/null 2>&1 || true

now() { date +%s; }

# Health contract, checked exactly: HTTP 200, a JSON content type and the body HEALTH_BODY (whitespace ignored).
# Any other 2xx, body or content type is NOT healthy. Leaves the last result in $last_health.
want_body="$(printf '%s' "$HEALTH_BODY" | tr -d ' \t\r\n')"
last_health="no response"
health_ok() {
  local out code ctype body
  : > "$tmp/health.body"
  out=$(curl -sS --max-time 2 -o "$tmp/health.body" -w '%{http_code} %{content_type}' "$1" 2>/dev/null) || {
    last_health="no response"; return 1; }
  code=${out%% *}; ctype=${out#* }
  body=$(tr -d ' \t\r\n' < "$tmp/health.body" | head -c 300)
  last_health="HTTP $code, Content-Type '$ctype', body $body"
  [ "$code" = "200" ] || return 1
  case "$ctype" in application/json*) ;; *) return 1 ;; esac
  [ "$body" = "$want_body" ]
}

url="http://localhost:$APP_PORT$HEALTH_PATH"
echo "▶ docker compose up --build (fresh clone at $(git rev-parse --short HEAD)), deadline ${TIMEOUT}s for $url"
t0=$(now)
docker compose -p "$project" build --quiet
t_build=$(( $(now) - t0 ))
[ "${EXCLUDE_BUILD:-0}" = "1" ] && t0=$(now)
docker compose -p "$project" up -d
echo "  build ${t_build}s"

healthy=0
while [ $(( $(now) - t0 )) -lt "$TIMEOUT" ]; do
  if health_ok "$url"; then healthy=1; break; fi
  sleep 1
done
elapsed=$(( $(now) - t0 ))

if [ "$healthy" != "1" ] || [ "$elapsed" -gt "$TIMEOUT" ]; then
  echo "❌ not healthy within ${TIMEOUT}s of docker compose up (elapsed ${elapsed}s, build ${t_build}s)."
  echo "   Last $HEALTH_PATH result: $last_health (expected HTTP 200, application/json, $want_body). Last logs:"
  docker compose -p "$project" logs --tail 60
  exit 1
fi
echo "✅ API healthy ${elapsed}s after docker compose up (build ${t_build}s, start→healthy $(( elapsed - t_build ))s): $last_health"

if [ -f web/package.json ]; then
  for _ in $(seq 1 60); do
    if curl -fsS --max-time 2 "http://localhost:$WEB_PORT/" >/dev/null 2>&1 && health_ok "http://localhost:$WEB_PORT$WEB_HEALTH_PATH"; then
      echo "✅ UI serves on :$WEB_PORT and proxies /api"; exit 0
    fi
    sleep 1
  done
  echo "❌ UI not reachable on :$WEB_PORT (or /api proxy broken). Last result: $last_health. Last logs:"
  docker compose -p "$project" logs --tail 60 web
  exit 1
fi
exit 0

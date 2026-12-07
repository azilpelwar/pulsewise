#!/usr/bin/env bash
# Post-deploy smoke check, run by the human after they deploy (the agent never deploys).
#   scripts/smoke.sh https://app.example.com
# Checks: HEALTH_PATH returns HEALTH_BODY, http:// redirects to https://, security headers are set, the UI (if
# CAP_UI=yes) loads at /, and the API answers under /api (if CAP_API=yes and the UI proxies it). Exit 1 on a failure.
set -uo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
. ./scripts/harness-env.sh
base="${1:-}"; [ -n "$base" ] || { echo "usage: $0 <base-url>"; exit 1; }
base="${base%/}"; fail=0
ok() { echo "  ✓ $*"; }; bad() { echo "  ✗ $*"; fail=1; }

body="$(curl -fsS --max-time 15 "$base$HEALTH_PATH" 2>/dev/null)" || body=""
[ "$body" = "$HEALTH_BODY" ] && ok "health $HEALTH_PATH = $HEALTH_BODY" || bad "health $HEALTH_PATH returned '${body:-nothing}', expected $HEALTH_BODY"

case "$base" in
  https://*)
    host="${base#https://}"
    code="$(curl -s -o /dev/null -w '%{http_code}' --max-time 15 "http://$host$HEALTH_PATH")"
    case "$code" in 301|302|307|308) ok "http redirects to https ($code)" ;; *) bad "http:// answered $code instead of redirecting to https" ;; esac ;;
  http://localhost*|http://127.0.0.1*) echo "  - localhost: HTTPS checks skipped" ;;
  *) bad "not https: camera, microphone and secure cookies need HTTPS off localhost" ;;
esac

headers="$(curl -sSI --max-time 15 "$base/" 2>/dev/null | tr -d '\r')"
for h in strict-transport-security x-content-type-options content-security-policy; do
  case "$base" in https://*) ;; *) [ "$h" = strict-transport-security ] && continue ;; esac
  printf '%s\n' "$headers" | grep -qi "^$h:" && ok "header $h" || bad "missing header $h"
done

if [ "$CAP_UI" = "yes" ]; then
  curl -fsS --max-time 15 "$base/" | grep -qi '<div id="root"\|<html' && ok "UI loads at /" || bad "UI did not load at /"
  [ "$CAP_API" = "yes" ] && { curl -fsS --max-time 15 "$base/api$HEALTH_PATH" >/dev/null && ok "API reachable through /api" || bad "API not reachable at $base/api$HEALTH_PATH"; }
fi
[ $fail -eq 0 ] && echo "✅ smoke check passed" || echo "❌ smoke check failed"
exit $fail

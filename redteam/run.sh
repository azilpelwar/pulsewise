#!/usr/bin/env bash
# Runs the red-team probes against the API from TARGET.md (routes live under /api).
set -u
cd "$(dirname "$0")/.."
BASE=$(grep -E '^BASE_URL=' TARGET.md | head -1 | cut -d= -f2-)
WEB=$(grep -E '^WEB_URL=' TARGET.md | head -1 | cut -d= -f2-)
export BASE_URL="${BASE:-http://localhost:3000}/api"
export WEB_URL="${WEB:-http://localhost:8080}"
export HEALTH_PATH="/healthz"
exec node redteam/run.mjs "$@"

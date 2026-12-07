#!/usr/bin/env bash
# Source me: `. "$(dirname "$0")/harness-env.sh"`. Exports every KEY=value from harness.env that is not already set
# in the environment (so `APP_PORT=4000 make redteam` still wins). Values may be wrapped in single quotes.
_harness_env="${HARNESS_ENV_FILE:-$(git rev-parse --show-toplevel 2>/dev/null || pwd)/harness.env}"
if [ -f "$_harness_env" ]; then
  while IFS= read -r _line || [ -n "$_line" ]; do
    case "$_line" in ''|\#*) continue ;; esac
    _k="${_line%%=*}"; _v="${_line#*=}"
    _v="${_v#\'}"; _v="${_v%\'}"
    [ -z "${!_k+x}" ] && export "$_k=$_v"
  done < "$_harness_env"
fi
: "${APP_PORT:=3000}" "${HEALTH_PATH:=/health}" "${HEALTH_BODY:={\"status\":\"ok\"\}}" "${BOOT_TIMEOUT:=180}"
: "${WEB_PORT:=8080}" "${DB_DEV_PORT:=55432}" "${BENCH_PORT:=18080}"
: "${CAP_UI:=no}" "${CAP_API:=yes}" "${CAP_DB:=postgres}" "${CAP_AUTH:=password}" "${CAP_LLM:=no}"
: "${UI_THEMES:=both}" "${CAP_MEDIA:=none}" "${CAP_ML:=none}" "${CAP_JOBS:=no}" "${CAP_REALTIME:=no}"
: "${VERIFY_API_PORT:=3200}" "${VERIFY_WEB_PORT:=5175}"
: "${CHECK_SCOPE:=affected}" "${FULL_EVERY:=3}" "${MODEL_TIERS:=fable opus sonnet}"
: "${E2E_API_PORT:=3100}" "${E2E_WEB_PORT:=5174}" "${E2E_WORKERS:=1}" "${CHECK_PARALLEL:=1}"
: "${SPEC_FILES:=SPEC.md}" "${SPEC_ID_PATTERN:=(US|FR|NFR|AC|REQ)-[0-9]+}" "${MAX_PARALLEL:=5}"
export UI_THEMES CAP_UI CAP_API CAP_DB CAP_AUTH CAP_LLM CAP_MEDIA CAP_ML CAP_JOBS CAP_REALTIME VERIFY_API_PORT VERIFY_WEB_PORT CHECK_SCOPE FULL_EVERY MODEL_TIERS E2E_API_PORT E2E_WEB_PORT E2E_WORKERS CHECK_PARALLEL APP_PORT HEALTH_PATH HEALTH_BODY BOOT_TIMEOUT WEB_PORT DB_DEV_PORT BENCH_PORT SPEC_FILES SPEC_ID_PATTERN MAX_PARALLEL
unset _harness_env _line _k _v

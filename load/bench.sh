#!/usr/bin/env bash
# Reproducible load benchmark (`make load`). Every run:
#   1. starts an isolated stack: its own Compose project (<repo>-bench) and volume, app on 127.0.0.1:BENCH_PORT,
#      wiping that project's previous volume first, so the dev stack and its data are never touched;
#   2. seeds data through the API with load/seed.mjs, if it exists (writes load/.bench/fixture.json for k6);
#   3. runs load/smoke.js with a pinned k6 image on the stack's network (BASE_URL=http://app:APP_PORT);
#   4. runs the invariant queries in load/verify.sql, if it exists, inside the db container;
#   5. writes load/results/latest.json and load/results/latest-verify.txt, then removes the stack (KEEP=1 keeps it).
# Exit status is non-zero if a k6 threshold or check fails, or any invariant query returns a row.
# load/verify.sql convention: one `\echo == <check name>` line before each query; each query returns ONLY violating rows.
set -euo pipefail

cd "$(dirname "$0")/.."
. scripts/harness-env.sh
PROJECT="$(basename "$PWD" | tr '[:upper:]' '[:lower:]' | tr -c 'a-z0-9\n' '-')-bench"
K6_IMAGE="${K6_IMAGE:-grafana/k6:2.4.0}"
COMPOSE=(docker compose -p "$PROJECT" -f docker-compose.yml -f load/docker-compose.bench.yml)
WORK=load/.bench
RESULTS=load/results

cleanup() {
  if [[ "${KEEP:-0}" != 1 ]]; then "${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true; fi
}
trap cleanup EXIT

rm -rf "$WORK" && mkdir -p "$WORK" "$RESULTS"
echo "== 1/4 fresh isolated stack ($PROJECT, http://127.0.0.1:$BENCH_PORT)"
"${COMPOSE[@]}" down -v --remove-orphans >/dev/null 2>&1 || true
"${COMPOSE[@]}" up -d --build --wait

echo "== 2/4 seed"
if [[ -f load/seed.mjs ]]; then
  SEED_URL="http://127.0.0.1:$BENCH_PORT" node load/seed.mjs "$WORK/fixture.json"
else
  echo "   no load/seed.mjs: smoke.js setup() creates its own data"
fi

echo "== 3/4 k6 ($K6_IMAGE)"
k6_status=0
docker run --rm --network "${PROJECT}_default" -v "$PWD/load:/bench" \
  -e BASE_URL="http://app:$APP_PORT" -e FIXTURE=/bench/.bench/fixture.json -e SUMMARY=/bench/.bench/summary.json \
  -e VUS="${VUS:-50}" -e DURATION_S="${DURATION_S:-30}" \
  "$K6_IMAGE" run --quiet /bench/smoke.js || k6_status=$?

echo "== 4/4 invariants (load/verify.sql)"
violations=0
if [[ -f load/verify.sql ]]; then
  "${COMPOSE[@]}" exec -T db psql -U app -d app -v ON_ERROR_STOP=1 -At -F ' | ' < load/verify.sql > "$WORK/verify.txt"
  cat "$WORK/verify.txt"
  violations=$(awk '!/^==/ && NF { n++ } END { print n + 0 }' "$WORK/verify.txt")
  {
    echo "# load/verify.sql after the benchmark run of $(date -u +%Y-%m-%dT%H:%M:%SZ)"
    echo "# violating rows: $violations"
    cat "$WORK/verify.txt"
  } > "$RESULTS/latest-verify.txt"
else
  echo "   no load/verify.sql yet: /load-test writes it"
fi
[[ -f "$WORK/summary.json" ]] && cp "$WORK/summary.json" "$RESULTS/latest.json"

echo
echo "k6 exit: $k6_status · invariant violations: $violations · results: $RESULTS/"
[[ "$k6_status" == 0 && "$violations" == 0 ]]

#!/usr/bin/env bash
# Claude Code "Stop" hook: runs when Claude finishes a turn.
# Runs lint + typecheck (+ tests if the DB container is up), and web lint + typecheck if web/ exists. If they fail, exit code 2
# blocks the stop and stderr is shown to Claude so it fixes the problem.
# Loop guard: Claude Code sets stop_hook_active=true when the stop was already blocked once.
# Skips when nothing changed since the last passing run of this hook or of `make check` (same fingerprint from
# scripts/fingerprint.sh: tracked and untracked file contents, installed deps, env). Log: .harness/last-check.log
set -uo pipefail
cd "${CLAUDE_PROJECT_DIR:-.}"

input="$(cat)"
case "$input" in *'"stop_hook_active":true'*|*'"stop_hook_active": true'*) exit 0 ;; esac

# Nothing to check before /scaffold has run.
[ -f package.json ] || exit 0

mkdir -p .harness
state="$(./scripts/fingerprint.sh 2>/dev/null || true)"
if [ -n "$state" ]; then
  [ -f .harness/last-pass ] && [ "$(cat .harness/last-pass)" = "$state" ] && exit 0
  [ -f .harness/check-pass ] && [ "$(head -1 .harness/check-pass)" = "$state" ] && exit 0
fi

log=.harness/last-check.log
{
  echo "== lint";      npm run -s lint;      lint=$?
  echo "== typecheck"; npm run -s typecheck; tc=$?
  fmt=0
  if node -e "process.exit((require('./package.json').scripts||{})['format:check']?0:1)" 2>/dev/null; then
    echo "== format";  npm run -s format:check; fmt=$?
  fi
  if [ -f web/package.json ]; then   # UI projects: fast web checks only (e2e runs in make check)
    echo "== web lint";      npm --prefix web run -s lint      || lint=1
    echo "== web typecheck"; npm --prefix web run -s typecheck || tc=1
  fi
  tests=0
  cap_db="$(. ./scripts/harness-env.sh >/dev/null 2>&1; echo "$CAP_DB")"
  if [ "$cap_db" = "none" ] || docker compose ps --status running -q db 2>/dev/null | grep -q .; then
    sel="$(./scripts/affected-tests.sh 2>/dev/null || echo FULL)"
    if printf '%s\n' "$sel" | grep -q '^FULL'; then
      echo "== tests (all: $(printf '%s\n' "$sel" | sed -n 's/^FULL //p'))"; npm test --silent; tests=$?
    else
      api="$(printf '%s\n' "$sel" | sed -n 's/^API *//p')"
      if [ -n "$api" ]; then echo "== tests (affected: $api)"; npm test --silent -- $api; tests=$?
      else echo "== tests: none affected"; fi
    fi
  else
    echo "== tests skipped (db not running: docker compose up -d db)"
  fi
  echo "== exit codes lint=$lint typecheck=$tc format=$fmt tests=$tests"
  [ $lint -eq 0 ] && [ $tc -eq 0 ] && [ $fmt -eq 0 ] && [ $tests -eq 0 ]
} >"$log" 2>&1

if [ $? -eq 0 ]; then
  [ -n "$state" ] && [ "$(./scripts/fingerprint.sh 2>/dev/null)" = "$state" ] && echo "$state" > .harness/last-pass
  exit 0
fi

{
  echo "Automated checks failed (full log: .harness/last-check.log). Fix before finishing:"
  tail -n 40 "$log"
} >&2
exit 2

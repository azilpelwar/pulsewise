#!/usr/bin/env bash
# Definition-of-done checks. Exit non-zero if any check fails.
#
#   ./scripts/check.sh            (what `make check` runs)
#   FORCE=1 ./scripts/check.sh    ignore the pass cache (/release, fresh-clone proof and CI always run fresh)
#   CHECK_SCOPE=full ./scripts/check.sh   every test (default from harness.env: affected)
#
# Scope. `affected` (a slice's or screen's gate): static checks run in full, tests only where the change can reach
# them (scripts/affected-tests.sh: the slice's own tests, tests of modules that import it, specs that cover it;
# anything shared → everything). `full`: every test. Full runs happen at the end of each wave, every FULL_EVERY
# commits (harness.env), whenever the selector sees a shared change, before /redteam, /spec-audit and /release,
# and in CI. An affected pass never counts as a full pass.
#
# Pass cache: when the last full pass had the same fingerprint (scripts/fingerprint.sh: working tree incl. untracked
# files, installed deps, Node version, SKIP_E2E, .env hash), nothing that could change the result has changed, so the
# pass is reused instead of running the suite again. Any edit, new file, npm install or env change runs everything.
# CI never has .harness/, so CI always runs everything.
#
# Speed: independent checks run at the same time (CHECK_PARALLEL=0 in harness.env runs them one by one):
#   1. static: lint, typecheck, format check, focused/skipped tests, and the same for web/
#   2. tests: API tests (app_test database) and web unit tests (jsdom, no database)
#   3. spec audit format/coverage, then web e2e + axe (slowest, last)
# Every phase's duration goes to .harness/timings.log (`time · phase · seconds · result`), so slow phases are visible.
# The web block runs only when the project has a UI (web/package.json exists).
set -uo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
. ./scripts/harness-env.sh
mkdir -p .harness/check
TIMINGS=.harness/timings.log
PASS_FILE=.harness/check-pass
has_web=0; [ -f web/package.json ] && has_web=1
has_script() { node -e "process.exit((require('./$1/package.json').scripts||{})['$2']?0:1)" 2>/dev/null; }

AFF_PASS_FILE=.harness/check-pass-affected
scope="${CHECK_SCOPE:-affected}"
# A failed background full verify (scripts/verify-full.sh) means the last slice broke something its narrow gate missed:
# the next gate is full until that is fixed, and a full pass clears it.
if [ "$scope" = "affected" ] && [ -x scripts/verify-full.sh ] && ./scripts/verify-full.sh status 2>/dev/null | grep -q '^fail'; then
  echo "▶ the last background full verify failed: running the full suite until it is green"; scope=full
fi

fp_start="$(./scripts/fingerprint.sh 2>/dev/null || true)"
cached() { [ "${FORCE:-0}" != "1" ] && [ -n "$fp_start" ] && [ -f "$1" ] && [ "$(head -1 "$1")" = "$fp_start" ]; }
if cached "$PASS_FILE" || { [ "$scope" = "affected" ] && cached "$AFF_PASS_FILE"; }; then
  f="$PASS_FILE"; cached "$PASS_FILE" || f="$AFF_PASS_FILE"
  echo "✅ all checks passed (cached: nothing changed since the $( [ "$f" = "$PASS_FILE" ] && echo full || echo affected) pass at $(sed -n 2p "$f"); FORCE=1 to rerun)"
  printf '%s · check (cached) · 0 · pass\n' "$(date -u +%FT%TZ)" >> "$TIMINGS"
  exit 0
fi

# Test selection for the affected scope.
api_sel="ALL" web_sel="ALL" e2e_sel="ALL"
if [ "$scope" = "affected" ]; then
  sel="$(./scripts/affected-tests.sh)"
  if printf '%s\n' "$sel" | grep -q '^FULL'; then
    echo "▶ scope: full ($(printf '%s\n' "$sel" | sed -n 's/^FULL //p'))"; scope=full
  else
    api_sel="$(printf '%s\n' "$sel" | sed -n 's/^API *//p')"
    web_sel="$(printf '%s\n' "$sel" | sed -n 's/^WEB *//p')"
    e2e_sel="$(printf '%s\n' "$sel" | sed -n 's/^E2E *//p')"
    echo "▶ scope: affected (API: ${api_sel:-none} · web unit related to: ${web_sel:-none} · e2e: ${e2e_sel:-none})"
    printf '%s\n' "$sel" | sed -n 's/^NOTE /  note: /p'
  fi
else
  echo "▶ scope: full"
fi

failed=()
# phase <name> <command...>: runs in the background when CHECK_PARALLEL=1, output to .harness/check/<name>.log
phase() {
  local name="$1"; shift
  (
    s=$(date +%s); "$@" > ".harness/check/$name.log" 2>&1; rc=$?
    printf '%s · %s · %s · %s\n' "$(date -u +%FT%TZ)" "$name" "$(( $(date +%s) - s ))" "$([ $rc -eq 0 ] && echo pass || echo fail)" >> "$TIMINGS"
    echo $rc > ".harness/check/$name.rc"
  ) &
  [ "${CHECK_PARALLEL:-1}" = "1" ] || wait $!
}
# collect <names...>: wait for the running phases and report each one
collect() {
  wait
  local n rc
  for n in "$@"; do
    rc="$(cat ".harness/check/$n.rc" 2>/dev/null || echo 1)"
    if [ "$rc" = "0" ]; then echo "  ✓ $n"
    else echo "  ✗ $n (log: .harness/check/$n.log)"; tail -n 40 ".harness/check/$n.log" | sed 's/^/    /'; failed+=("$n"); fi
  done
}
focused() {
  if grep -rnE "\b(it|test|describe)\.(only|skip)\(|\bx(it|describe)\(" test web/src web/e2e 2>/dev/null; then
    echo "❌ remove .only/.skip above (a skipped test hides a failure)"; return 1
  fi
}
# Secrets: committed-looking keys or a real .env in files git would pick up (tracked or untracked, not ignored).
secrets() {
  local pat='(sk-[A-Za-z0-9_-]{20,}|ghp_[A-Za-z0-9]{20,}|github_pat_[A-Za-z0-9_]{20,}|AKIA[0-9A-Z]{16}|xox[baprs]-[A-Za-z0-9-]{10,}|AIza[0-9A-Za-z_-]{35}|BEGIN [A-Z ]*PRIVATE KEY)'
  local envs; envs="$(git ls-files --cached --others --exclude-standard 2>/dev/null | grep -E '(^|/)\.env(\.[^/]*)?$' | grep -vE '\.env\.(example|sample|template)$')"
  [ -z "$envs" ] || { echo "❌ env file(s) not ignored: $envs (add to .gitignore; values go in .env, placeholders in .env.example)"; return 1; }
  if git grep --untracked -nIE "$pat" -- . ':!*package-lock.json' ':!*.lock' 2>/dev/null; then
    echo "❌ something that looks like a secret is above. Move it to .env (gitignored) and rotate it if it was ever committed."; return 1
  fi
  return 0
}
format_check() {
  if has_script . format:check; then npm run -s format:check
  else echo "no format:check script in package.json (add \"format:check\": \"prettier --check .\")"; return 1; fi
}

rm -f .harness/check/*.rc
t0=$(date +%s)
echo "▶ static checks"
static=(lint typecheck format focused secrets)
phase lint      npm run -s lint
phase typecheck npm run -s typecheck
phase format    format_check
phase focused   focused
phase secrets   secrets
if ls docs/stories/ST-*.md >/dev/null 2>&1; then phase stories ./scripts/story-check.sh; static+=(stories); fi
if [ $has_web = 1 ]; then
  phase web-lint      npm --prefix web run -s lint
  phase web-typecheck npm --prefix web run -s typecheck
  static+=(web-lint web-typecheck)
fi
collect "${static[@]}"

if [ ${#failed[@]} -eq 0 ]; then
  echo "▶ tests"
  tests=()
  if [ "$api_sel" = "ALL" ]; then phase tests npm test --silent; tests+=(tests)
  elif [ -n "$api_sel" ]; then phase tests npm test --silent -- $api_sel; tests+=(tests)
  else echo "  - API tests: none affected"; fi
  if [ $has_web = 1 ]; then
    if [ "$web_sel" = "ALL" ]; then phase web-tests npm --prefix web test --silent; tests+=(web-tests)
    elif [ -n "$web_sel" ]; then phase web-tests sh -c "cd web && npx vitest related --run --passWithNoTests $web_sel"; tests+=(web-tests)
    else echo "  - web unit tests: none affected"; fi
  fi
  [ ${#tests[@]} -gt 0 ] && collect "${tests[@]}"
fi

if [ ${#failed[@]} -eq 0 ] && [ -f docs/SPEC-AUDIT.md ]; then
  echo "▶ spec audit (format and coverage; gaps are listed, not failed: /release fails on them)"
  phase spec-audit ./scripts/spec-audit.sh; collect spec-audit
fi

if [ ${#failed[@]} -eq 0 ] && [ $has_web = 1 ]; then
  if [ "${SKIP_E2E:-0}" = "1" ]; then
    echo "⚠️  web e2e skipped (SKIP_E2E=1)"
  else
    if [ -z "$e2e_sel" ]; then
      echo "▶ web e2e: no spec affected"
    else
      echo "▶ web e2e + axe ($([ "$e2e_sel" = "ALL" ] && echo all specs || echo "$e2e_sel"))"
      phase e2e-ports ./scripts/e2e-ports.sh; collect e2e-ports
      if [ ${#failed[@]} -eq 0 ]; then
        if [ "$e2e_sel" = "ALL" ]; then phase e2e npm --prefix web run -s e2e
        else phase e2e npm --prefix web run -s e2e -- ${e2e_sel//web\//}; fi
        collect e2e
      fi
    fi
  fi
fi

total=$(( $(date +%s) - t0 ))
if [ ${#failed[@]} -gt 0 ]; then
  printf '%s · check %s (total) · %s · fail\n' "$(date -u +%FT%TZ)" "$scope" "$total" >> "$TIMINGS"
  echo "❌ failed: ${failed[*]}  (${total}s; timings: $TIMINGS)"
  exit 1
fi
printf '%s · check %s (total) · %s · pass\n' "$(date -u +%FT%TZ)" "$scope" "$total" >> "$TIMINGS"
# Cache the pass only if nothing changed while the checks ran (an edit mid-run must not inherit this pass).
fp_end="$(./scripts/fingerprint.sh 2>/dev/null || true)"
if [ -n "$fp_start" ] && [ "$fp_start" = "$fp_end" ]; then
  if [ "$scope" = "full" ]; then
    printf '%s\n%s\n' "$fp_end" "$(date -u +%FT%TZ)" > "$PASS_FILE"
    git rev-parse -q --verify HEAD > .harness/full-pass-commit 2>/dev/null || rm -f .harness/full-pass-commit
    [ -x scripts/verify-full.sh ] && ./scripts/verify-full.sh clear-failure
  else
    printf '%s\n%s\n' "$fp_end" "$(date -u +%FT%TZ)" > "$AFF_PASS_FILE"
  fi
fi
echo "✅ all checks passed, $scope scope (${total}s; timings: $TIMINGS)"

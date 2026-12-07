#!/usr/bin/env bash
# Auto mode, headless: runs the whole build from SPEC.md with `claude -p`, one fresh session per step, so no step
# inherits a full context from the one before. Each session follows .claude/commands/autopilot.md with
# harness/rules/auto-mode.md appended to its system prompt. State lives in files (docs/auto/), so a stopped run
# resumes where it left off: just run it again.
#
#   scripts/autopilot.sh            run (preflight → plan → every step in docs/auto/STATE.md → report)
#   scripts/autopilot.sh doctor     check local tools only
#   scripts/autopilot.sh preflight-check   check docs/auto/PREFLIGHT.md's required env vars against .env / environment
#   scripts/autopilot.sh status     progress, open blockers, spend
#
# Exit codes: 0 done · 2 preflight needs you · 3 blocked mid-run (see docs/auto/BLOCKERS.md) · 4 a step failed twice
#             5 spend or step limit reached · 1 anything else
#
# Settings (env vars):
#   AUTOPILOT_PERMISSION_MODE  default acceptEdits. Bash commands outside .claude/settings.json's allow list are refused
#                              (no one is there to approve them); the deny list always applies. `auto` also works on
#                              Claude Code versions that have auto mode.
#   AUTOPILOT_MODEL            model alias for every step session; must be a family in MODEL_TIERS (harness.env)
#                              (default: your Claude Code default)
#   AUTOPILOT_SUBAGENT_MODEL   optional: pin every subagent to one family from MODEL_TIERS. Unset (recommended), the
#                              orchestrator picks per task: its own tier or one below (harness/rules/models.md)
#   AUTOPILOT_MAX_TURNS        per step, default 300
#   AUTOPILOT_STEP_BUDGET_USD  per step spend cap passed to --max-budget-usd (default none)
#   AUTOPILOT_MAX_USD          stop the whole run once estimated spend passes this (default none)
#   AUTOPILOT_MAX_STEPS        stop after this many step sessions (default 60)
set -uo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"

STATE=docs/auto/STATE.md
PREFLIGHT=docs/auto/PREFLIGHT.md
LOGDIR=.harness/auto
MAX_STEPS="${AUTOPILOT_MAX_STEPS:-60}"
mkdir -p "$LOGDIR"

say() { printf '\n\033[1m▶ %s\033[0m\n' "$*"; }
die() { echo "autopilot: $*" >&2; exit "${2:-1}"; }

doctor() {
  local ok=0
  for t in git docker node jq claude make; do
    if command -v "$t" >/dev/null 2>&1; then echo "  ✓ $t"; else echo "  ✗ $t not found"; ok=1; fi
  done
  if command -v docker >/dev/null 2>&1 && ! docker info >/dev/null 2>&1; then echo "  ✗ docker is not running"; ok=1; fi
  if command -v node >/dev/null 2>&1; then
    major="$(node -p 'process.versions.node.split(".")[0]' 2>/dev/null || echo 0)"
    [ "$major" -ge 22 ] 2>/dev/null && echo "  ✓ node $major" || { echo "  ✗ node 22+ needed (found $major)"; ok=1; }
  fi
  git rev-parse --git-dir >/dev/null 2>&1 && echo "  ✓ git repo" || { echo "  ✗ not a git repo (install.sh runs git init)"; ok=1; }
  [ -f SPEC.md ] && echo "  ✓ SPEC.md" || { echo "  ✗ SPEC.md missing"; ok=1; }
  return $ok
}

# Prints missing required vars (one per line); exit 0 if none are missing.
preflight_check() {
  [ -f "$PREFLIGHT" ] || die "$PREFLIGHT not found: run the preflight first."
  local missing="" line var kind val
  while IFS= read -r line; do
    var="$(echo "$line" | awk '{print $1}')"; kind="$(echo "$line" | awk '{print $2}')"
    [ -n "$var" ] || continue
    val="$(printenv "$var" 2>/dev/null || true)"
    if [ -z "$val" ] && [ -f .env ]; then
      val="$(grep -E "^[[:space:]]*(export[[:space:]]+)?$var=" .env | tail -1 | cut -d= -f2- | tr -d "\"' ")"
    fi
    if [ -n "$val" ]; then echo "  ✓ $var"
    elif [ "$kind" = "required" ]; then echo "  ✗ $var (required)"; missing="$missing $var"
    else echo "  ~ $var (optional: $(echo "$line" | cut -d' ' -f3-))"
    fi
  done < <(sed -n '/<!-- preflight:begin -->/,/<!-- preflight:end -->/p' "$PREFLIGHT" | grep -vE '^(<!--|```)' )
  [ -z "$missing" ]
}

# Rows of STATE.md as "id|command|args|group|status".
state_rows() {
  [ -f "$STATE" ] || return 0
  awk -F'|' '/^\|[[:space:]]*S[0-9]+/ {
    for (i = 2; i <= 8; i++) { gsub(/^[[:space:]]+|[[:space:]]+$/, "", $i) }
    print $2 "|" $4 "|" $5 "|" $6 "|" $7 }' "$STATE"
}
next_step() { state_rows | awk -F'|' '$5 == "blocked" || $5 == "doing" || $5 == "todo" { print $1 "|" $5; exit }'; }
step_status() { state_rows | awk -F'|' -v id="$1" '$1 == id { print $5 }'; }

spent() {
  local total=0 f c
  for f in "$LOGDIR"/*.json; do
    [ -f "$f" ] || continue
    c="$(jq -r '.total_cost_usd // 0' "$f" 2>/dev/null || echo 0)"
    total="$(awk -v a="$total" -v b="$c" 'BEGIN { printf "%.2f", a + b }')"
  done
  echo "$total"
}

# run_claude <log-name> <arguments for /autopilot> [extra note]
run_claude() {
  local name="$1" args="$2" note="${3:-}" out="$LOGDIR/$1.json"
  local prompt="Auto mode. Follow .claude/commands/autopilot.md exactly, with \$ARGUMENTS = \"$args\". The human started this run from scripts/autopilot.sh and is not watching: do not ask questions, decide and log per harness/rules/auto-mode.md. End your final message with the AUTO-RESULT line."
  [ -n "$note" ] && prompt="$prompt $note"
  local cmd=(claude -p "$prompt" --output-format json
    --permission-mode "${AUTOPILOT_PERMISSION_MODE:-acceptEdits}"
    --append-system-prompt-file harness/rules/auto-mode.md
    --max-turns "${AUTOPILOT_MAX_TURNS:-300}")
  [ -n "${AUTOPILOT_MODEL:-}" ] && cmd+=(--model "$AUTOPILOT_MODEL")
  [ -n "${AUTOPILOT_SUBAGENT_MODEL:-}" ] && export CLAUDE_CODE_SUBAGENT_MODEL="$AUTOPILOT_SUBAGENT_MODEL"
  [ -n "${AUTOPILOT_STEP_BUDGET_USD:-}" ] && cmd+=(--max-budget-usd "$AUTOPILOT_STEP_BUDGET_USD")
  say "claude -p: /autopilot $args   (log: $out)"
  local t0; t0=$(date +%s)
  HARNESS_MODE=auto "${cmd[@]}" > "$out"
  local rc=$?
  printf '%s · session %s · %s · rc=%s cost=$%s\n' "$(date -u +%FT%TZ)" "$name" "$(( $(date +%s) - t0 ))" "$rc" \
    "$(jq -r '.total_cost_usd // 0' "$out" 2>/dev/null || echo '?')" >> .harness/timings.log
  local result; result="$(jq -r '.result // empty' "$out" 2>/dev/null)"
  echo "$result" | tail -n 15
  echo "$result" | grep -oE 'AUTO-RESULT: *(done|blocked|failed)' | tail -1 | awk '{print $2}' > "$LOGDIR/last-result"
  [ $rc -eq 0 ] || echo "failed" > "$LOGDIR/last-result"
}
last_result() { cat "$LOGDIR/last-result" 2>/dev/null || echo failed; }

check_limits() {
  if [ -n "${AUTOPILOT_MAX_USD:-}" ] && awk -v s="$(spent)" -v m="$AUTOPILOT_MAX_USD" 'BEGIN { exit !(s >= m) }'; then
    die "spend limit reached (\$$(spent) of \$$AUTOPILOT_MAX_USD). Raise AUTOPILOT_MAX_USD and run again to resume." 5
  fi
  [ "$sessions" -lt "$MAX_STEPS" ] || die "step limit reached ($MAX_STEPS sessions). Run again to resume." 5
}

# Commit whatever the session left uncommitted (the session normally checkpoints itself).
sweep_checkpoint() {
  [ -z "$(git status --porcelain)" ] && return 0
  ./scripts/auto-checkpoint.sh commit "chore(auto): checkpoint after $1 [auto]" || return 1
}

status() {
  ./scripts/auto-checkpoint.sh status 2>/dev/null || true
  if [ -f "$STATE" ]; then
    echo "steps:  $(state_rows | awk -F'|' '$5=="done"' | wc -l | tr -d ' ') done of $(state_rows | wc -l | tr -d ' ')"
    echo "next:   $(next_step | cut -d'|' -f1)"
  fi
  [ -f docs/auto/BLOCKERS.md ] && grep -E '^## B-.*· *blocked' docs/auto/BLOCKERS.md || true
  echo "spend:  \$$(spent) (estimate)"
}

# Only model families in MODEL_TIERS (harness.env) may run any part of a build (harness/rules/models.md).
. ./scripts/harness-env.sh
model_allowed() {
  local m; m="$(printf '%s' "$1" | tr '[:upper:]' '[:lower:]')"
  for fam in $MODEL_TIERS; do case "$m" in *"$fam"*) return 0 ;; esac; done
  return 1
}
for v in AUTOPILOT_MODEL AUTOPILOT_SUBAGENT_MODEL; do
  val="${!v:-}"
  [ -z "$val" ] || model_allowed "$val" || die "$v=$val is not in MODEL_TIERS ($MODEL_TIERS). Use one of those families." 1
done

sessions=0
case "${1:-run}" in
  doctor) doctor; exit $? ;;
  preflight-check) preflight_check; exit $? ;;
  status) status; exit 0 ;;
  run) ;;
  *) sed -n '2,27p' "$0"; exit 1 ;;
esac

say "Doctor"
doctor || die "fix the tools above, then run again."

if [ ! -f "$PREFLIGHT" ]; then
  say "Preflight: listing everything only you can provide"
  run_claude "00-preflight" "preflight"; sessions=$((sessions + 1))
fi
say "Preflight check"
if ! preflight_check; then
  echo
  echo "Needs you before the build starts. Details: $PREFLIGHT"
  echo "Put the values above in .env (gitignored), then run scripts/autopilot.sh again."
  exit 2
fi

./scripts/auto-checkpoint.sh start

if [ ! -f "$STATE" ]; then
  say "Plan"
  run_claude "01-plan" "" "Stop after phase 2 (plan, STATE.md and its checkpoint); the script runs every later step in its own session."
  sessions=$((sessions + 1))
  sweep_checkpoint "plan" || die "checkpoint after the plan failed; see the output above." 4
  [ -f "$STATE" ] || die "the plan session did not write $STATE." 4
fi

while :; do
  check_limits
  row="$(next_step)"
  [ -n "$row" ] || break
  id="${row%%|*}"; st="${row#*|}"
  [ "$st" = "blocked" ] && say "Retrying blocked step $id (its blocker may be resolved now)"
  attempt=1
  while :; do
    note=""
    [ $attempt -gt 1 ] && note="A previous session for this step ended as '$(last_result)' (log: $LOGDIR/$id-$((attempt - 1)).json). Read docs/auto/RUN.md, STATE.md notes and git status: keep what is green, do not redo items marked gated whose files are unchanged, fix the rest."
    run_claude "$id-$attempt" "step $id" "$note"; sessions=$((sessions + 1))
    res="$(last_result)"
    sweep_checkpoint "$id" || res=failed
    case "$res" in
      done)
        [ "$(step_status "$id")" = "done" ] || echo "note: $id reported done but STATE.md says '$(step_status "$id")'"
        break ;;
      blocked)
        echo; echo "Blocked at $id. What you need to do:"; grep -A6 -E '^## B-.*· *blocked' docs/auto/BLOCKERS.md | tail -n 14
        echo; echo "Resolve it, then run scripts/autopilot.sh again to resume."
        exit 3 ;;
      *)
        [ $attempt -ge 2 ] && die "step $id failed twice. Logs: $LOGDIR/$id-*.json. Run again to retry." 4
        attempt=$((attempt + 1)) ;;
    esac
    check_limits
  done
done

if ! ./scripts/verify-full.sh wait; then
  say "Fixing the last checkpoint's failed full verify"
  run_claude "fix-verify" "" "Do not run a new step. The last checkpoint failed its background full verify: read ./scripts/verify-full.sh status and its log, fix the failure (record it in RUN.md against the step that caused it), gate with make check (full while the verify is failed), and checkpoint."
  sessions=$((sessions + 1)); sweep_checkpoint "verify fix" || true
  ./scripts/verify-full.sh wait || die "the full verify still fails after a fix session; see .harness/verify/. Run again to retry." 4
fi
if [ ! -f docs/auto/REPORT.md ]; then
  say "Report"
  run_claude "99-report" "" "Every step in STATE.md is done or skipped: run phase 4 only."
  sweep_checkpoint "report" || true
fi
./scripts/auto-checkpoint.sh end
if [ -f docs/SPEC-AUDIT.md ]; then
  gaps="$(./scripts/spec-audit.sh --gaps 2>/dev/null || true)"
  if [ -n "$gaps" ]; then
    say "Not delivered ($(printf '%s\n' "$gaps" | grep -c '^GAP' || true) not accepted; details in docs/auto/REPORT.md)"
    printf '%s\n' "$gaps"
  fi
else
  echo "warning: docs/SPEC-AUDIT.md is missing, so nothing shows the spec was delivered. Run /spec-audit."
fi
say "Done. Estimated spend \$$(spent). Read docs/auto/REPORT.md, then review and merge the branch yourself."

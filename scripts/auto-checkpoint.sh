#!/usr/bin/env bash
# Auto mode only: local checkpoint commits on an auto/* branch, so a long unattended run never loses green work.
# The human-in-the-loop flow never uses this; there the agent may not commit at all (settings.json denies git commit).
#
#   auto-checkpoint.sh start            create (or reuse) branch auto/<timestamp>, write .harness/mode, create docs/auto/
#   auto-checkpoint.sh commit "<msg>"   make check (once the app is scaffolded), guards, then commit everything. Never pushes.
#                                       make check reuses the step's last full pass when nothing changed since
#                                       (scripts/check.sh pass cache), so a green step is not tested twice.
#                                       It first waits for the previous checkpoint's background full verify, and
#                                       after committing starts one for this checkpoint (scripts/verify-full.sh).
#   auto-checkpoint.sh end              clear .harness/mode and print the branch summary
#   auto-checkpoint.sh status           print mode, branch and checkpoint count
#   auto-checkpoint.sh inbox-done <file> move a processed change request from docs/auto/inbox/ to inbox/done/
#
# `start` is deliberately not in settings.json's allow list: in a chat session the human approves it once, which is
# what turns auto mode on. scripts/autopilot.sh runs it itself. `commit` refuses unless auto mode is on.
#
# Guards on commit: auto mode is on, the branch starts with auto/, nothing under test/human/ changed, no .env file
# staged, no obvious secret in the staged diff. It refuses otherwise. It never pushes, merges or rewrites history.
set -euo pipefail
cd "$(git rev-parse --show-toplevel)"

mode_file=.harness/mode
branch() { git symbolic-ref --short -q HEAD || echo "(detached)"; }
die() { echo "auto-checkpoint: $*" >&2; exit 1; }
base_ref() { git config --get harness.autoBase 2>/dev/null || echo main; }

require_auto() {
  [ "$(cat "$mode_file" 2>/dev/null)" = "auto" ] || die "auto mode is off (.harness/mode). Run '$0 start' from /autopilot or scripts/autopilot.sh."
  case "$(branch)" in auto/*) ;; *) die "current branch '$(branch)' is not an auto/* branch; refusing to commit." ;; esac
}

case "${1:-}" in
  start)
    mkdir -p .harness docs/auto/inbox/done
    case "$(branch)" in
      auto/*) echo "Reusing branch $(branch)" ;;
      *)
        git config harness.autoBase "$(branch)"
        name="auto/$(date +%Y%m%d-%H%M%S)"
        git checkout -q -b "$name"
        echo "Created branch $name (from $(base_ref))" ;;
    esac
    echo auto > "$mode_file"
    [ -f docs/auto/AUTO-DECISIONS.md ] || printf '# Auto-mode decisions\n\nEvery call the orchestrator made in place of the human. Format: harness/rules/auto-mode.md.\n' > docs/auto/AUTO-DECISIONS.md
    [ -f docs/auto/BLOCKERS.md ] || printf '# Human-only needs\n\nWorked around, blocked or resolved. Format: harness/rules/auto-mode.md.\n' > docs/auto/BLOCKERS.md
    [ -f docs/auto/RUN.md ] || printf '# Run log\n\n`time · step · flag · result · tests · minutes · commit`\n\n' > docs/auto/RUN.md
    [ -f docs/auto/inbox/README.md ] || printf '# Inbox\n\nDrop a change request here as a .md file while auto mode runs. It is picked up before the next step.\n' > docs/auto/inbox/README.md
    touch docs/auto/inbox/done/.gitkeep
    echo "Auto mode on."
    ;;

  commit)
    msg="${2:-}"; [ -n "$msg" ] || die 'usage: commit "<message>"'
    require_auto
    if [ -f package.json ]; then
      # The previous checkpoint's background full verify must be green before anything lands on top of it.
      # If it failed, this commit is the fix: make check then runs the full suite (check.sh escalates by itself).
      ./scripts/verify-full.sh wait || echo "▶ fixing a failed full verify: this checkpoint needs a full pass"
      echo "▶ make check"
      make check || die "make check failed; nothing committed. Fix it, then checkpoint again."
    else
      echo "▶ no package.json yet (before /scaffold): skipping make check"
    fi
    git add -A
    if git diff --cached --name-only | grep -qE '^evals/ground-truth/'; then
      git reset -q
      die "changes under evals/ground-truth/ (the human's labelled data). Auto mode may never create or edit ground truth."
    fi
    if git diff --cached --name-only | grep -q '^test/human/'; then
      git reset -q
      die "changes under test/human/ (the human's own tests). Auto mode may not touch them; revert those changes."
    fi
    if git diff --cached --name-only | grep -E '(^|/)\.env(\.[^/]*)?$' | grep -qvE '\.env\.(example|sample|template)$'; then
      git reset -q
      die "a .env file is staged. Add it to .gitignore; secrets are never committed."
    fi
    if git diff --cached -U0 | grep -E '^\+' | grep -nIiE '(sk-[A-Za-z0-9]{16,}|ghp_[A-Za-z0-9]{20,}|AKIA[0-9A-Z]{16}|BEGIN [A-Z ]*PRIVATE KEY)'; then
      git reset -q
      die "something that looks like a secret is in the diff (above). Move it to .env."
    fi
    if git diff --cached --quiet; then
      echo "Nothing to commit."; exit 0
    fi
    git commit -q -m "$msg" -m "Auto-mode checkpoint (scripts/auto-checkpoint.sh). Decisions: docs/auto/AUTO-DECISIONS.md"
    echo "✅ Checkpoint $(git rev-parse --short HEAD) on $(branch): $msg"
    if [ -f package.json ]; then ./scripts/verify-full.sh start; fi
    ;;

  end)
    if [ -f package.json ]; then ./scripts/verify-full.sh wait || die "the last checkpoint failed its full verify; fix it before ending auto mode."; fi
    rm -f "$mode_file"
    b="$(branch)"; base="$(base_ref)"
    echo "Auto mode off. Branch: $b"
    if git rev-parse -q --verify "$base" >/dev/null; then
      echo "Checkpoints since $base: $(git rev-list --count "$base..HEAD")"
      echo "Review: git log --oneline $base..$b   and   git diff $base...$b"
    fi
    echo "Nothing was pushed. Merge the branch yourself after review."
    ;;

  status)
    echo "mode:   $(cat "$mode_file" 2>/dev/null || echo off)"
    echo "branch: $(branch)"
    base="$(base_ref)"
    git rev-parse -q --verify "$base" >/dev/null && echo "checkpoints since $base: $(git rev-list --count "$base..HEAD")"
    ;;

  inbox-done)
    f="${2:-}"; require_auto
    case "$f" in docs/auto/inbox/*.md) ;; *) die "usage: inbox-done docs/auto/inbox/<file>.md" ;; esac
    [ -f "$f" ] || die "$f not found"
    mkdir -p docs/auto/inbox/done && mv "$f" docs/auto/inbox/done/ && echo "Moved $f to docs/auto/inbox/done/"
    ;;

  *) sed -n '2,16p' "$0"; exit 1 ;;
esac

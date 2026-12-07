#!/usr/bin/env bash
# Prints a fingerprint of everything a check run depends on, so a pass can be reused only when nothing that could
# change its result has changed:
#   - the working tree, tracked AND untracked (not ignored) files, by content: a temporary git index + write-tree,
#     so the real index is never touched;
#   - the installed dependencies (node_modules/.package-lock.json, web/ too), so `npm install` invalidates a pass;
#   - the Node version, the e2e switch (SKIP_E2E) and the hash of .env (never its content).
# Used by scripts/check.sh, .claude/hooks/stop-check.sh and scripts/auto-checkpoint.sh. Prints nothing and exits 1
# outside a git repo (callers then run the checks).
set -uo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null)" 2>/dev/null || exit 1
sha() { if command -v sha256sum >/dev/null 2>&1; then sha256sum; else shasum -a 256; fi | cut -c1-40; }
tmp="$(mktemp "${TMPDIR:-/tmp}/harness-index.XXXXXX")" || exit 1
trap 'rm -f "$tmp"' EXIT
if [ -f "$(git rev-parse --git-dir)/index" ]; then cp "$(git rev-parse --git-dir)/index" "$tmp"; else rm -f "$tmp"; fi
GIT_INDEX_FILE="$tmp" git add -A . >/dev/null 2>&1 || exit 1
tree="$(GIT_INDEX_FILE="$tmp" git write-tree 2>/dev/null)" || exit 1
{
  echo "tree $tree"
  for f in node_modules/.package-lock.json web/node_modules/.package-lock.json .env; do
    [ -f "$f" ] && echo "$f $(sha < "$f")"
  done
  echo "node $(node -v 2>/dev/null || echo none)"
  echo "skip_e2e ${SKIP_E2E:-0}"
} | sha

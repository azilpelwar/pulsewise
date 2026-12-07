#!/usr/bin/env bash
# Which tests can a change affect? Used by scripts/check.sh when CHECK_SCOPE=affected (the default for a slice's gate).
# Prints one decision:
#   FULL <reason>                  run everything (something shared changed, or there is no trusted base)
#   or up to four lines:
#   API <test files...>            API test files to run (may be empty)
#   WEB <changed web/src files...> web unit tests: `vitest related` on these files (may be empty)
#   E2E ALL | E2E <spec files...>  e2e specs to run (may be empty)
#   NOTE <text>
#
# Base: the commit of the last FULL pass (.harness/full-pass-commit). Changed files = everything that differs from it
# (committed since, staged, unstaged, untracked), so the selection is cumulative: nothing slips through between
# full runs. More than FULL_EVERY commits since that base also means FULL.
#
# Selection (conservative: when unsure, run more):
#   - Shared code (migrations, src/ outside src/modules/<m>/, test helpers, package manifests and lockfiles, tool
#     configs, scripts, harness.env, docker files, e2e helpers) → FULL.
#   - src/modules/<m>/** → test/<m>.test.ts, test/<m>.*.test.ts, test/<m>/**, every test file whose header says
#     `@covers <m>` (comma or space separated), and the same for every module that imports modules/<m>
#     (transitively). E2E: specs with `@covers <m>`, and every spec without a `@covers` line (it may use anything).
#   - Changed test files run themselves (test/human/ included).
#   - web/src/pages/<Screen>.* → e2e/<screen>.spec.ts (kebab-case) and specs with `@covers <Screen>`; any other
#     web/src change (components, hooks, api, router, styles) → E2E ALL. Web unit tests: `vitest related`.
#   - docs/, *.md and other non-code files → no tests (static checks still run).
set -uo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
. ./scripts/harness-env.sh

base="$(cat .harness/full-pass-commit 2>/dev/null || true)"
if [ -z "$base" ] || ! git cat-file -e "$base^{commit}" 2>/dev/null || ! git merge-base --is-ancestor "$base" HEAD 2>/dev/null; then
  echo "FULL no full pass recorded on this branch yet"; exit 0
fi
since="$(git rev-list --count "$base..HEAD" 2>/dev/null || echo 999)"
if [ "$since" -ge "${FULL_EVERY:-3}" ]; then echo "FULL $since commits since the last full pass (FULL_EVERY=${FULL_EVERY:-3})"; exit 0; fi

changed="$( { git diff --name-only "$base" 2>/dev/null; git ls-files --others --exclude-standard 2>/dev/null; } | sort -u)"
[ -n "$changed" ] || { echo "API"; echo "WEB"; echo "E2E"; echo "NOTE nothing changed since the last full pass"; exit 0; }

covers() { # files under $1 whose header (first 15 lines) has @covers naming $2
  local dir="$1" name="$2" f
  [ -d "$dir" ] || return 0
  find "$dir" -type f \( -name '*.test.ts' -o -name '*.test.tsx' -o -name '*.spec.ts' \) 2>/dev/null | while read -r f; do
    head -15 "$f" | grep -qiE "@covers[: ]+(.*[ ,])?$name([ ,]|$)" && echo "$f"
  done
}
kebab() { echo "$1" | sed -E 's/([a-z0-9])([A-Z])/\1-\2/g' | tr '[:upper:]' '[:lower:]'; }

api="" web="" e2e="" e2e_all=0 mods=""
while IFS= read -r f; do
  [ -n "$f" ] || continue
  case "$f" in
    docs/*|*.md|LICENSE|.gitignore|.prettierignore|.github/*|load/*|redteam/*) ;;
    migrations/*|package.json|package-lock.json|web/package.json|web/package-lock.json|tsconfig*|web/tsconfig*|\
    vitest.config.*|web/vite.config.*|web/vitest.config.*|web/playwright.config.*|eslint.config.*|web/eslint.config.*|\
    harness.env|.env*|Dockerfile|web/Dockerfile|docker-compose*.yml|docker/*|Makefile|Makefile.local|scripts/*|\
    test/helpers/*|test/setup*|test/global*|web/e2e/helpers/*|web/src/test/*|web/src/setupTests*)
      echo "FULL shared file changed: $f"; exit 0 ;;
    src/modules/*/*) m="${f#src/modules/}"; mods="$mods ${m%%/*}" ;;
    src/*) echo "FULL shared API code changed: $f"; exit 0 ;;
    test/*.test.ts|test/*/*.test.ts|test/*/*/*.test.ts) api="$api $f" ;;
    test/*) echo "FULL test support file changed: $f"; exit 0 ;;
    web/e2e/*.spec.ts|web/e2e/*/*.spec.ts) e2e="$e2e $f" ;;
    web/src/pages/*)
      web="$web ${f#web/}"; p="${f#web/src/pages/}"; p="${p%%.*}"; p="${p%%/*}"
      [ -f "web/e2e/$(kebab "$p").spec.ts" ] && e2e="$e2e web/e2e/$(kebab "$p").spec.ts"
      e2e="$e2e $(covers web/e2e "$p" | tr '\n' ' ') $(covers web/e2e "$(kebab "$p")" | tr '\n' ' ')" ;;
    web/src/*) web="$web ${f#web/}"; e2e_all=1 ;;
    web/*) echo "FULL web config changed: $f"; exit 0 ;;
    *) ;;  # other non-code files
  esac
done <<< "$changed"

# Modules that import a changed module are affected too (transitively).
todo="$mods"; seen=""
while [ -n "${todo// /}" ]; do
  next=""
  for m in $todo; do
    case " $seen " in *" $m "*) continue ;; esac
    seen="$seen $m"
    for d in src/modules/*/; do
      [ -d "$d" ] || continue
      dm="$(basename "$d")"; [ "$dm" = "$m" ] && continue
      grep -rqE "modules/$m/|\.\./$m/" "$d" 2>/dev/null && next="$next $dm"
    done
  done
  todo="$next"
done
for m in $seen; do
  for t in "test/$m.test.ts" test/"$m".*.test.ts; do [ -f "$t" ] && api="$api $t"; done
  [ -d "test/$m" ] && api="$api $(find "test/$m" -name '*.test.ts' | tr '\n' ' ')"
  api="$api $(covers test "$m" | tr '\n' ' ')"
  e2e="$e2e $(covers web/e2e "$m" | tr '\n' ' ')"
done
if [ -n "${seen// /}" ] && [ -d web/e2e ]; then   # specs that do not say what they cover may use any module
  while read -r s; do head -15 "$s" | grep -qi '@covers' || e2e="$e2e $s"; done < <(find web/e2e -name '*.spec.ts' -not -path '*/helpers/*')
fi

uniq_words() { tr ' ' '\n' | grep -v '^$' | sort -u | tr '\n' ' ' | sed 's/ $//'; }
echo "API $(echo "$api" | uniq_words)"
echo "WEB $(echo "$web" | uniq_words)"
if [ $e2e_all = 1 ]; then echo "E2E ALL"; else echo "E2E $(echo "$e2e" | uniq_words)"; fi
[ -n "${seen// /}" ] && echo "NOTE modules affected:$seen"
exit 0

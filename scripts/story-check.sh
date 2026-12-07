#!/usr/bin/env bash
# Story cards vs spec vs tests (docs/stories/ST-*.md, format in docs/stories/README.md).
#   story-check.sh           every card well-formed; every spec id (SPEC_FILES / SPEC_ID_PATTERN) is in some card's
#                            `Spec ids:` line or acceptance rows, or is `deferred` in docs/SPEC-AUDIT.md; every
#                            criterion names a test; every `Depends on` card exists; ids unique.
#                            For cards with `Status: done`, every criterion's test file exists and contains its name.
# Exit 1 on any problem (listed). Silent success when docs/stories/ has no cards yet (before /spec-to-plan).
set -uo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
. ./scripts/harness-env.sh
shopt -s nullglob
cards=(docs/stories/ST-*.md)
[ ${#cards[@]} -gt 0 ] || exit 0
err=0; bad() { echo "❌ $*"; err=1; }
ids=""
for c in "${cards[@]}"; do
  head1="$(head -1 "$c")"
  id="$(printf '%s' "$head1" | grep -oE 'ST-[0-9]+' | head -1)"
  [ -n "$id" ] || { bad "$c: first line must be '# ST-nn · <name> · slice|screen'"; continue; }
  case " $ids " in *" $id "*) bad "$c: duplicate id $id" ;; esac
  ids="$ids $id"
  for f in 'Status:' 'Spec ids:' 'Goal:' 'Depends on:' 'Risk:' '## Acceptance criteria' '## Interfaces' '## Files' '## Out of scope' '## Done when'; do
    grep -q "^$f" "$c" || bad "$c: missing '$f'"
  done
  status="$(sed -n 's/^Status: *\([a-z]*\).*/\1/p' "$c" | head -1)"
  case "$status" in todo|doing|done) ;; *) bad "$c: Status must be todo, doing or done" ;; esac
  rows="$(awk '/^## Acceptance criteria/{f=1;next} /^## /{f=0} f && /^\| *(ST|CR)-[0-9]/' "$c")"
  [ -n "$rows" ] || bad "$c: no acceptance criteria rows"
  while IFS= read -r r; do
    [ -n "$r" ] || continue
    ac="$(printf '%s' "$r" | awk -F'|' '{gsub(/ /,"",$2); print $2}')"
    test="$(printf '%s' "$r" | awk -F'|' '{print $5}' | sed 's/^ *//; s/ *$//')"
    [ -n "$test" ] && [ "$test" != "-" ] || { bad "$c: $ac names no test"; continue; }
    if [ "$status" = "done" ]; then
      tf="$(printf '%s' "$test" | sed 's/ *›.*//')"; tn="$(printf '%s' "$test" | sed -n 's/.*› *//p')"
      if [ ! -f "$tf" ]; then bad "$c: $ac test file $tf does not exist"
      elif [ -n "$tn" ] && ! grep -qF -- "$tn" "$tf"; then bad "$c: $ac test '$tn' not found in $tf"; fi
    fi
  done <<< "$rows"
done
for c in "${cards[@]}"; do
  for d in $(sed -n 's/^Depends on: *//p' "$c" | grep -oE 'ST-[0-9]+'); do
    case " $ids " in *" $d "*) ;; *) bad "$c: depends on $d, which has no card" ;; esac
  done
done
# spec coverage
spec_ids="$(for f in $SPEC_FILES; do [ -f "$f" ] && grep -oE "$SPEC_ID_PATTERN" "$f"; done | sort -u)"
covered="$(cat "${cards[@]}" | grep -oE "$SPEC_ID_PATTERN" | sort -u)"
deferred="$( [ -f docs/SPEC-AUDIT.md ] && grep -E '\| *deferred' docs/SPEC-AUDIT.md | grep -oE "$SPEC_ID_PATTERN" | sort -u)"
missing="$(comm -23 <(printf '%s\n' "$spec_ids" | grep -v '^$') <(printf '%s\n%s\n' "$covered" "$deferred" | grep -v '^$' | sort -u))"
[ -z "$missing" ] || bad "spec ids in no story card (add them to a card, or mark them deferred in docs/SPEC-AUDIT.md): $(echo $missing)"
[ $err -eq 0 ] && echo "✓ story cards: ${#cards[@]} cards, all spec ids covered"
exit $err

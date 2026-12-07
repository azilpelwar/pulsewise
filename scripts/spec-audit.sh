#!/usr/bin/env bash
# Spec-vs-delivered audit check. Reads docs/SPEC-AUDIT.md (written by /spec-to-plan, kept current by every slice,
# verified by /spec-audit) and checks it against SPEC.md.
#
# Usage: scripts/spec-audit.sh [--release] [--gaps] [audit-file] [spec-file ...]
#   Spec files default to SPEC_FILES in harness.env (default "SPEC.md"; add later phase or change-request specs).
#   A SPEC line cell is a line number in the first spec file (`120`, `120-128`) or `<file>:<line>` for another one
#   (`docs/specs/PHASE-2.md:42`).
#   (default)  format + coverage: every row well-formed, every SPEC line cited exists, every requirement id that
#              SPEC.md uses (SPEC_ID_PATTERN in harness.env) has a row, every `delivered` row has evidence.
#              Prints a status summary and the gap list. Exit 1 only if the audit itself is malformed or incomplete.
#   --release  also exit 1 if any gap is not accepted, or if code changed after the audited commit.
#   --gaps     print only the gap lines (for pasting into a report).
#
# Statuses: planned · delivered · fixture-only · partial · worked-around · missing · needs-human-data · manual-pending · deferred.
# Only `delivered` is delivered. Every other status is a gap. A gap passes --release only when its Evidence cell
# contains `accepted: <ref>` (a human decision: a chat quote, docs/DECISIONS.md D-n or docs/auto/BLOCKERS.md B-n
# entry that a human answered). Auto mode can never accept a gap on the human's behalf.
set -euo pipefail
cd "$(git rev-parse --show-toplevel 2>/dev/null || pwd)"
# shellcheck disable=SC1091
. scripts/harness-env.sh
: "${SPEC_ID_PATTERN:=(US|FR|NFR|AC|REQ)-[0-9]+}"

release=0; gaps_only=0; files=()
for a in "$@"; do
  case "$a" in
    --release) release=1 ;; --gaps) gaps_only=1 ;;
    -h|--help) sed -n '2,19p' "$0"; exit 0 ;;
    *) files+=("$a") ;;
  esac
done
audit="${files[0]:-docs/SPEC-AUDIT.md}"
if [ ${#files[@]} -gt 1 ]; then specs=("${files[@]:1}"); else read -r -a specs <<< "${SPEC_FILES:-SPEC.md}"; fi
spec="${specs[0]}"

for f in "${specs[@]}"; do [ -f "$f" ] || { echo "❌ spec file $f not found"; exit 2; }; done
[ -f "$audit" ] || { echo "❌ $audit not found. /spec-to-plan creates it; /spec-audit fills it in."; exit 2; }

lines_of() { wc -l < "$1" | tr -d ' '; }
tmp="$(mktemp -d)"; trap 'rm -rf "$tmp"' EXIT

# Table rows with at least 5 cells: | ID | SPEC line | Requirement | Status | Evidence |
# Skips the header row (ID cell literally "ID") and separator rows. Cells are trimmed; ` and ** are stripped from
# the ID, line and status cells. Output fields, separated by \037 (unit separator, so empty cells survive `read`):
# id, line, requirement, status, evidence, source line number.
awk -F'|' '
  function trim(s) { gsub(/^[ \t]+|[ \t]+$/, "", s); return s }
  function bare(s) { s = trim(s); gsub(/[`*]/, "", s); return s }
  /^[ \t]*\|/ {
    if (NF < 7) next
    id = bare($2); ln = bare($3); req = trim($4); st = tolower(bare($5)); ev = trim($6)
    if (id == "ID" || id ~ /^:?-+:?$/) next
    printf "%s\037%s\037%s\037%s\037%s\037%d\n", id, ln, req, st, ev, NR
  }' "$audit" > "$tmp/rows"

errors=0
err() { echo "❌ $*" >> "$tmp/errors"; errors=$((errors + 1)); }

touch "$tmp/errors"
rows=$(wc -l < "$tmp/rows" | tr -d ' ')
[ "$rows" -gt 0 ] || err "$audit has no requirement rows (| ID | SPEC line | Requirement | Status | Evidence |)"

valid=" planned delivered fixture-only partial worked-around missing needs-human-data manual-pending deferred "
: > "$tmp/gaps"; : > "$tmp/ids"
while IFS=$'\037' read -r id ln req st ev src; do
  where="$audit:$src"
  [ -n "$id" ] || err "$where: empty ID"
  case "$valid" in *" $st "*) ;; *) err "$where ($id): status '$st' is not one of:$valid" ;; esac
  # SPEC line: 120, 120-128, several separated by commas, or <file>:<line>; each must exist in that file.
  ref_file="$spec"; ref="$ln"
  case "$ln" in *.md:*) ref_file="${ln%%:*}"; ref="${ln#*:}" ;; esac
  nums=$(printf '%s' "$ref" | grep -oE '[0-9]+' || true)
  if [ ! -f "$ref_file" ]; then err "$where ($id): spec file '$ref_file' not found"
  elif [ -z "$nums" ]; then err "$where ($id): SPEC line '$ln' has no line number"
  else
    max=$(lines_of "$ref_file")
    for n in $nums; do
      [ "$n" -ge 1 ] && [ "$n" -le "$max" ] || err "$where ($id): line $n is outside $ref_file (1-$max)"
    done
  fi
  ev_bare=$(printf '%s' "$ev" | sed 's/—//g; s/[[:space:]-]//g')
  if [ "$st" = delivered ] && [ -z "$ev_bare" ]; then
    err "$where ($id): delivered with no evidence (name the probe, command, test or screenshot run on real data)"
  fi
  if [ "$st" != delivered ]; then
    acc=no; printf '%s' "$ev" | grep -qiE 'accepted:[[:space:]]*[^[:space:]]' && acc=yes
    loc="$ln"; case "$ln" in *.md:*) ;; *) loc="$spec:$ln" ;; esac
    printf '%s\t%s\t%s\t%s\t%s\n' "$acc" "$st" "$id" "$loc" "$req" >> "$tmp/gaps"
  fi
  # A row may cover several ids: "FR-03, FR-04".
  printf '%s\n' "$id" | grep -oE '[A-Za-z0-9.§_-]+' >> "$tmp/ids" || true
done < "$tmp/rows"

# Duplicate ids.
dups=$(cut -d$'\037' -f1 "$tmp/rows" | sort | uniq -d)
[ -z "$dups" ] || err "duplicate rows for: $(echo "$dups" | tr '\n' ' ')"

# Coverage: every requirement id SPEC.md uses has a row.
grep -ohwE "$SPEC_ID_PATTERN" "${specs[@]}" | sort -u > "$tmp/spec_ids" || true
sort -u "$tmp/ids" > "$tmp/audit_ids"
missing_ids=$(comm -23 "$tmp/spec_ids" "$tmp/audit_ids" | tr '\n' ' ')
[ -z "$missing_ids" ] || err "spec ids with no row in $audit: $missing_ids(SPEC_ID_PATTERN='$SPEC_ID_PATTERN')"

# Freshness: "Audited at commit: <sha>" in the audit file; code changed after it means the audit is stale.
stale=""
sha=$(grep -oE 'Audited at commit:[[:space:]]*`?[0-9a-f]{7,40}' "$audit" | grep -oE '[0-9a-f]{7,40}$' | head -1 || true)
if git rev-parse --git-dir >/dev/null 2>&1; then
  if [ -z "$sha" ]; then
    stale="no 'Audited at commit: <sha>' line"
  elif ! git cat-file -e "$sha^{commit}" 2>/dev/null; then
    stale="audited commit $sha not found"
  else
    changed=$( { git diff --name-only "$sha" -- . ':(exclude)docs' ':(exclude)*.md' ':(exclude).harness' \
                   ':(exclude)harness' ':(exclude).claude' ':(exclude)scripts';
                 git ls-files --others --exclude-standard -- . ':(exclude)docs' ':(exclude)*.md' \
                   ':(exclude)harness' ':(exclude).claude' ':(exclude)scripts'; } | sort -u | head -5)
    [ -z "$changed" ] || stale="code changed after audited commit $sha: $(echo "$changed" | tr '\n' ' ')"
  fi
fi

total_gaps=$(wc -l < "$tmp/gaps" | tr -d ' ')
open_gaps=$(grep -c '^no' "$tmp/gaps" || true)

print_gaps() {
  [ "$total_gaps" -gt 0 ] || return 0
  sort -t$'\t' -k1,1 -k2,2 "$tmp/gaps" | while IFS=$'\t' read -r acc st id ln req; do
    tag="GAP     "; [ "$acc" = yes ] && tag="ACCEPTED"
    printf '%s  %-13s %-10s %-16s %s\n' "$tag" "$st" "$id" "$ln" "$req"
  done
}

if [ $gaps_only -eq 1 ]; then print_gaps; exit 0; fi

echo "▶ spec audit: $audit vs ${specs[*]} ($rows rows, $(wc -l < "$tmp/spec_ids" | tr -d ' ') spec ids)"
cut -d$'\037' -f4 "$tmp/rows" | sort | uniq -c | sort -rn | sed 's/^/   /'
if [ "$total_gaps" -gt 0 ]; then
  echo "▶ not delivered: $total_gaps ($open_gaps not accepted by a human)"
  print_gaps
fi
[ -z "$stale" ] || echo "⚠️  audit may be stale: $stale"
[ ! -s "$tmp/errors" ] || cat "$tmp/errors"

if [ $errors -gt 0 ]; then echo "❌ spec audit malformed or incomplete ($errors problems)"; exit 1; fi
if [ $release -eq 1 ]; then
  fail=0
  [ "$open_gaps" -eq 0 ] || { echo "❌ $open_gaps spec items not delivered and not accepted. Deliver them, or report them and get the human's acceptance."; fail=1; }
  [ -z "$stale" ] || { echo "❌ re-run /spec-audit: $stale"; fail=1; }
  [ $fail -eq 0 ] || exit 1
fi
echo "✅ spec audit ok"

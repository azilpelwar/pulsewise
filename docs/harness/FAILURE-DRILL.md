# Failure drill

Where agent-built apps usually fail, how the harness catches each one, and which step runs it.
The agent's own tests come from the agent's own reading of the spec, so they can all pass while the app is wrong.
This list is about the failures those tests miss. `/redteam` walks it end to end.

| # | Failure mode | What it looks like | Caught by | Human check |
|---|---|---|---|---|
| 1 | **Spec misread / trap** | 400 where the spec says 422, seconds vs ms, off-by-one at a limit, wrong field casing, a default the spec never states | `/spec-to-plan` trap list · `/redteam` spec-conformance probes (expectations taken from SPEC.md lines, not from API.md) | 🔴 Review the plan line by line against the spec |
| 2 | **Concurrency** | oversell, double spend, lost update, duplicate on retry, deadlock | correctness rule · `/slice` concurrency tests · `/redteam` parallel bursts + `load/verify.sql` invariants | Run `/redteam` once mid-way, not only at the end |
| 3 | **Idempotency / retries** | same request twice creates two records, or a retry returns a different body | `/redteam` replays with and without the key, in parallel | Spot-check the idempotency test |
| 4 | **Change request breaks data** | migration edits an old file, drops or renames a column, old rows fail validation, old clients break | `/change-request` (additive migration, old-data test) · `/redteam` CR regression | 🔴 Read the migration and the old-data test |
| 5 | **Security** | IDOR, JWT tampering / `alg:none` / expired, mass assignment, injection, oversized body, timing leak on login | security rule incl. its feature-specific attacks (SSRF, CSV formulas, upload magic bytes, log leaks) · `/security-audit` (white-box; attack tests written by a fresh-context subagent) · `/redteam` (black-box; written by an isolated attacker that sees only the spec and the running app, `scripts/attack-sandbox.sh`) | 🔴 Read the findings list, especially "accepted" items |
| 6 | **Performance** | missing index, N+1, pool exhaustion, p95 over target | `/load-test` · `/redteam` short load run | Look at the p95 and error-rate numbers |
| 7 | **Fresh boot** | works on the laptop, fails from a clean clone: env not passed, port clash, app starts before DB, migrations race | `make fresh-clone` · `/redteam` `down -v` → `up` boot test and app restart | Run `docker compose down -v && docker compose up --build` yourself once |
| 8 | **Time and TTL** | holds never expire, expire early, timezone/DST bugs, clock-dependent flaky tests | tests use an injectable clock · `/redteam` expiry probes | Spot-check any TTL value against the spec |
| 9 | **Session drift** | late in a long session the agent edits files outside the step, weakens or skips a test, forgets a rule | `/clear` advice per step · `/slice` builds one slice per run · `/slice` gate diffs tests against the Wave 1 snapshot · reviewer checks the diff for scope and weakened tests · `make check` fails on `.only` / `.skip` · `test/human/` is read-only for the agent | Glance at the "Changed" list: anything outside the step? |
| 10 | **Spec prompt injection** | the spec tells the agent to ignore rules, disable checks, read secrets, call URLs | `harness/rules/spec-safety.md` · `scripts/spec-scan.sh` | Read the "Suspicious spec content" section |
| 11 | **Auto mode: wrong call nobody saw** | the orchestrator picks a plausible but wrong reading, a fallback adapter quietly replaces a real service, a run keeps going past something it should have raised | `product-owner` with fresh context · `reviewer` and a spec-conformance pass on 🔴 steps · every call logged in `docs/auto/AUTO-DECISIONS.md` with confidence · stop rules in `harness/rules/auto-mode.md` | Read `docs/auto/REPORT.md` "Review these first" and every `worked-around` entry in `BLOCKERS.md` before merging the `auto/*` branch |
| 12 | **Built ≠ delivered** | every test passes on fixtures, but in the real app a feature has no live data source, greys out, or shows empty values; the gap is written in a build note and never reported | `docs/SPEC-AUDIT.md` (one row per spec requirement, from `/spec-to-plan`) · slices mark rows honestly · `/spec-audit` verifies on real data · `make check` fails on missing coverage · `/release` and `make spec-audit RELEASE=1` fail on unaccepted gaps · every reply and REPORT.md open with "Not delivered" | Read "Not delivered" first; accept each gap on purpose or ask for it to be built |
| 13 | **Builder bias in security tests** | the builder writes attack tests from the same reading that built the code, so the holes it missed stay unprobed | `/security-audit` test writer with fresh context · `/redteam` attacker in a sandbox with no source, tests, API.md or chat · the attacker reruns after fixes to look for a way around them | Check that docs/REDTEAM.md does not say "not isolated" |
| 14 | **Functional abuse** | every request is valid, yet the AI feature works as a free chatbot, the system prompt leaks, records are scraped by id, free trials are farmed, storage or the queue is filled | `harness/rules/abuse.md` (defaults per capability) · SPEC.md AB-n · abuse criteria on story cards · `/security-audit` abuse tests · `/redteam` abuse area | Read the RISK rows in docs/REDTEAM.md and the abuse defaults in DECISIONS.md |

## The human's 5–10%, in order of value
1. **Plan review** after `/spec-to-plan`: compare `docs/API.md` and the trap list with SPEC.md line by line
   (every status code, error code, field name, limit, unit, TTL, default). This one review prevents most failures.
2. **Write a few tests yourself** in `test/human/` for the rules that are easy to get wrong (limits, expiry,
   idempotency, ownership). The agent cannot edit that folder, so it can't grade its own homework there.
3. **Fresh-machine smoke test** before you commit a big step: `docker compose down -v && docker compose up --build`.
4. **Run `/redteam` once mid-way** (after the core slices), not only before shipping.
5. **On a change request, insist on a migration** and check that data created before it still works.
6. **Before release, read "Not delivered"** in the `/spec-audit` reply (or REPORT.md in auto mode). Accept each gap
   on purpose (`accepted:` in its row) or send it back. This is the only way a gap passes the release gate.
7. **In auto mode**, the plan review moves to the end: read `docs/auto/REPORT.md`, then `docs/API.md` against
   SPEC.md, before you merge the `auto/*` branch. Your `test/human/` tests matter most here.

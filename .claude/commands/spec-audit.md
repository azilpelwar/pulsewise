---
description: "Check every spec requirement against what the running app actually delivers on real data, and report every gap"
argument-hint: "[--refresh-only]  (empty = verify every row against the running app)"
---

# /spec-audit

Arguments: $ARGUMENTS

Tests prove the code does what the agent's own tests expect, often on fixtures, seed data or stubs. This step proves
what the spec asked for is delivered in the running app **on real data**, and puts every gap in front of the human.
Mandatory before `/release` (and the last build step in auto mode). Also run it after a change request lands.
`--refresh-only`: re-check rows whose code changed since the audited commit; skip the rest.

## The audit file

`docs/SPEC-AUDIT.md` is created by `/spec-to-plan` (every requirement `planned`) and updated by every slice. Format,
read by `scripts/spec-audit.sh` (`make spec-audit`):

```
# Spec audit
Audited at commit: `<short sha>` · <date> · data: <live | fixtures | mixed: what>

| ID | SPEC line | Requirement | Status | Evidence |
|---|---|---|---|---|
| FR-07 | 212 | Search by address returns the containing area | delivered | redteam conformance `search-address` against live data v12; screenshot .harness/screenshots/search.png |
| L09 | 233-236 | Transit stations layer | fixture-only | config/sources.yaml has no live URL; only fixtures/gtfs.csv. B-3 |
| AC-14 | 590 | Page loads under 2 s on 4G | partial | p95 1.4 s on desktop; no throttled run yet |
| S-03 | 88 | Rate limit 5 reports / 10 min / IP | delivered | test/reports.test.ts "429 after 5"; redteam limits `report-rate` |
| CR-2.1 | docs/CHANGE-REQUESTS.md:14 | French UI | missing | accepted: human, chat 2026-12-06 "do French later" |
```

- **ID**: the spec's own id when it has one (`FR-07`, `AC-14`, `US-03`). Requirements with no id get `S-<n>`, one per
  testable statement (an endpoint, a field, a limit, a screen, a data source, a non-functional target). Change
  request items use `CR-n.k`. `SPEC_ID_PATTERN` in `harness.env` must match every id style the spec uses: the
  script fails if any id in the spec files has no row.
- **SPEC line**: line or range in SPEC.md, or `<file>:<line>` for later specs (list them in `SPEC_FILES`).
- **Status**, exactly one of:

  | Status | Meaning |
  |---|---|
  | `planned` | Not built yet (only before release) |
  | `delivered` | Verified now, in the running app, on real data, end to end, with evidence |
  | `fixture-only` | Works on fixtures, seed data, mocks or recorded responses, but not on the real source or service |
  | `partial` | Some of it works on real data (some cities, some fields, some screens); say which part is missing |
  | `worked-around` | A fallback adapter stands in for the real thing (console mailer, fake payments); name the env var that switches it |
  | `missing` | Not built, or built and broken |
  | `needs-human-data` | Built, but proof needs data only the human can provide (labelled examples, recordings, ground truth); Evidence names exactly what, how much and where. Never filled with generated data |
  | `manual-pending` | Cannot be measured automatically (real frame rate, latency on a device, GPU, audio quality); Evidence holds the written procedure. Only the human runs it and records the result (then `delivered` with "manual check <date>: <result>") |
  | `deferred` | Moved out of scope; only with the human's acceptance |

- **Evidence**: for `delivered`, what you ran and saw (probe name, command and its output, e2e test, screenshot,
  query result with counts). A passing unit test on fixtures is not evidence of `delivered`. For a gap: what is
  missing and what would close it (URL, file, credential, slice), plus `B-n` / `D-n` references.
  `accepted: <ref>` marks a gap the **human** accepted (a quote from chat with its date, or a DECISIONS / BLOCKERS
  entry the human answered). Never write `accepted:` for a gap the human has not seen. In auto mode nobody can.

## Steps

0. `CHECK_SCOPE=full make check` green first (every test, not only the last slice's).
1. Start the app as a user would get it: `docker compose up -d --build`, with the real data sources and
   integrations configured (whatever `.env` provides), not the test fixtures. Write which data the run used in the
   `Audited at commit` line. If real data cannot be loaded at all, say so at the top of the reply: every row that
   depends on it is at best `fixture-only`.
2. Coverage first: `./scripts/spec-audit.sh`. Fix every missing id or bad line reference by adding rows. Then read
   SPEC.md (and every file in `SPEC_FILES`) top to bottom once and add an `S-<n>` row for each requirement that has no
   id: fields the spec lists, every layer, panel, screen, data source, export, schedule, limit and non-functional
   target. One row per thing a user or client could notice missing.
3. Verify each row black-box, against the running app, the same way `/redteam` does: call the endpoint, open the
   screen, query what the UI reads. For data-driven features, measure coverage on the real data (share of records,
   areas or items that actually have the value) and call anything below what the spec implies `partial` or
   `fixture-only`, with the numbers. If the project has many data-backed features, write a repeatable checker
   (for example `scripts/` or `pipeline/` code behind a `make spec-check` target in `Makefile.local`) that reads
   what the config promises and counts what the built data actually holds, and cite its output as evidence.
   Reuse `/redteam` conformance probes and e2e screenshots where they already prove a row.
4. Update every row's Status and Evidence. Downgrade freely: a row marked `delivered` earlier that you cannot
   re-verify now is not `delivered`. Set `Audited at commit:` to `git rev-parse --short HEAD`.
5. `./scripts/spec-audit.sh` must pass (well-formed, full coverage). `./scripts/spec-audit.sh --release` lists what
   still blocks a release: every gap without the human's `accepted:`.
6. Put the same gap list in README "Known limitations" (`harness/rules/docs.md`), one line each.
7. Do not commit. Start the reply with 🔴 REVIEW CAREFULLY, then **Not delivered** before anything else: the output
   of `./scripts/spec-audit.sh --gaps` (every gap, its status, spec line and what would close it), then the counts by
   status, then what you could not verify and why. Never summarise gaps as "minor" or move them below the fold. Then
   the "Ready to commit" block with suggested message `docs: spec audit`.

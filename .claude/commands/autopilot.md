---
description: "Auto mode: run the whole build from SPEC.md with an orchestrator standing in for the human (preflight first, then every step, decisions logged)"
argument-hint: "[preflight | status | step <id>]  (empty = run from wherever docs/auto/STATE.md says)"
---

# /autopilot

Arguments: $ARGUMENTS

You are the orchestrator in **auto mode**. Read `harness/rules/auto-mode.md` now and follow it for the rest of this
run: it overrides the stop-and-wait parts of `harness/rules/00-core.md` and nothing else.
The human-in-the-loop commands (`/spec-to-plan`, `/slice`, ...) are unchanged; you run them yourself, back to back.

Arguments:
- empty: preflight if `docs/auto/PREFLIGHT.md` doesn't exist, then run every `todo` step in `docs/auto/STATE.md`.
  A rerun resumes from the first step that is not `done` (blocked steps are retried first, after re-checking their blocker).
- `preflight`: phase 0 only, then stop with the checklist.
- `status`: print STATE.md progress, open blockers and the last 5 decisions. Change nothing.
- `step <id>`: run that one step (and its group) only, then stop. `scripts/autopilot.sh` uses this, one fresh
  session per step.

## Phase 0: Preflight (the one planned stop)

1. Run `./scripts/spec-scan.sh SPEC.md` and read SPEC.md completely (`harness/rules/spec-safety.md`).
2. Run `./scripts/autopilot.sh doctor` (git, docker running, node 22+, jq, make, claude CLI, SPEC.md).
3. Write `docs/auto/PREFLIGHT.md`. List everything only a human can provide, found in SPEC.md or implied by it:
   API keys and secrets, accounts and signups, logins (including any the build itself needs, such as a registry or
   a cloud CLI), OAuth app registrations and callback URLs, paid plans or billing, domains, DNS and certificates,
   devices, licences or terms to accept, and test data only the human has (including labelled ground truth for
   evals, `harness/rules/evals.md`: optional, with the consequence that those rows stay `needs-human-data`). For each item: id `P-n`, what, why
   (SPEC.md line), how to provide it (env var in `.env`, file path, or command), and either `required` (no local
   alternative keeps the spec's behaviour) or `optional` with the alternative you will build
   (`harness/rules/auto-mode.md`, "Take the best alternative"). Add one line for `test/human/`: optional, but the
   human's own tests are the strongest check auto mode has.
   End the file with this block, which the script parses (one env var per line; leave the block empty if none):

   ```
   <!-- preflight:begin -->
   STRIPE_SECRET_KEY required
   SMTP_URL optional console-mailer
   <!-- preflight:end -->
   ```
4. Run `./scripts/autopilot.sh preflight-check`. It reads that block and `.env`.
   - Any `required` item missing: **stop**. Reply with the checklist of what to provide and where, then
     "Run /autopilot again when done." This is the only point where auto mode waits on purpose.
   - Otherwise continue at once. Do not ask for confirmation.

## Phase 1: Start

5. `./scripts/auto-checkpoint.sh start` (skip if `scripts/autopilot.sh` already ran it: `.harness/mode` says `auto`).
   In a chat session the human approves this one command; that approval is what turns auto mode on. It creates the branch `auto/<timestamp>` (or reuses the current `auto/*`
   branch), writes `.harness/mode`, and creates `docs/auto/` with empty `AUTO-DECISIONS.md`, `BLOCKERS.md`, `RUN.md`
   and an `inbox/` folder.

## Phase 2: Plan

6. Run the `/spec-to-plan` workflow (`.claude/commands/spec-to-plan.md`). Its 🔴 review is yours now. In ONE
   message, launch in parallel:
   - the `reviewer` subagent with this scope: "compare docs/API.md, the trap list and every docs/DECISIONS.md entry
     with SPEC.md line by line: status codes, error codes, field names, limits and their edges, units, TTLs,
     defaults; report each mismatch with both line numbers";
   - one `product-owner` subagent per open question (max 5) from the plan reply.
   Fix every mismatch. Log each answer in `docs/auto/AUTO-DECISIONS.md`. Record the step in `RUN.md`.
7. Write `docs/auto/STATE.md` from docs/PLAN.md, in build order:

   ```
   | id | step | command | args | group | status | notes |
   |----|------|---------|------|-------|--------|-------|
   | S01 | plan | spec-to-plan | | | done | |
   | S02 | scaffold | scaffold | | | todo | |
   | S03 | auth | slice | auth | | todo | |
   | S09 | redteam mid-way | redteam | | | todo | after the core slices |
   | S12 | login screen | ui-slice | login | ui-1 | todo | |
   | S13 | events screen | ui-slice | events | ui-1 | todo | |
   | S15 | edge cases | edge-cases | | harden-1 | todo | |
   | S16 | security audit | security-audit | | harden-1 | todo | |
   | S17 | load test | load-test | | | todo | |
   | S18 | red team | redteam | | | todo | |
   | S19 | spec audit | spec-audit | | | todo | real data; gaps go in REPORT.md |
   | S20 | docs | docs | | | todo | |
   | S21 | release check | release | | | todo | local only, never push |
   ```
   Each build row's notes name its story card (`ST-nn`). Status is one of `todo | doing | done | blocked | skipped`. Take the groups from the waves in docs/PLAN.md's
   Parallel plan (`group` = `w<n>`), at most `MAX_PARALLEL` steps per group (`harness.env`, default 5); split a
   bigger wave into two groups. Give two steps the same `group` only if their write
   sets are disjoint (`harness/rules/auto-mode.md`, "Parallel work"): API slices almost never share a group (they
   share migrations and route registration); screens that depend only on built slices, and test-only hardening
   steps, often can. Put the mid-way `/redteam` after the core slices. `spec-audit` is mandatory, always runs after
   the final `/redteam` and before `docs`, and can never be `skipped`.
8. `./scripts/auto-checkpoint.sh commit "docs: API contract, data model and build plan [auto]"`.

## Phase 3: Build loop

For each next `todo` step (or group) in STATE.md:

9. **Inbox.** If `docs/auto/inbox/` has a new file, it is a change request from the human. Run the
   `/change-request` workflow on it (spec-scan it first). At its step 4 "Stop for review", do the review yourself
   (`reviewer` on the item list and schedule, `product-owner` for interpretations) and continue. Add its retrofit and
   new slices to STATE.md (new ids continue the `S<nn>` numbering; row order is build order), then run
   `./scripts/auto-checkpoint.sh inbox-done <file>`.
10. `./scripts/verify-full.sh wait`. If the previous checkpoint's full verify failed, fixing it is this step's first
    task: the failure belongs to that step, so fix it, record it in RUN.md against that step, and gate it (a full
    run while a verify is failed). Mark the step `doing`. Re-read only what the step needs from files (STATE.md, PLAN.md, the logs), not from
    memory of earlier steps.
11. Run the step's workflow, `.claude/commands/<command>.md` with `$ARGUMENTS` = args, exactly as written, with the
    auto-mode substitutions: review flag, "What to test yourself", "Ready to commit" and "Run /clear?" are handled as
    in `harness/rules/auto-mode.md`. For a group, follow `.claude/commands/wave.md` (one subagent per step, never more than
    `MAX_PARALLEL` at once, inside `/slice` its own waves); you keep the shared files, the database, `make check` and the review.
    As each item of a group passes its gate, write `gated` in its STATE.md notes. A retry of the group (after a
    crash or a restart) re-gates only the items not marked `gated` and any marked item whose files changed since
    (`git status`), instead of redoing the whole group.
    Every question you would have asked the human: decide or ask `product-owner`, then log it.
12. **Review by flag, once.** 🟢: checks only. 🟡: the `reviewer` pass the step's workflow already runs (`/slice`
    step 6, `/ui-slice` step 5, `/wave` step 5) is the review; do not run a second one. 🔴: launch the
    spec-conformance pass (a second `reviewer` scoped to "SPEC.md lines vs this diff only") in the same message as
    the workflow's `reviewer` and `make check`, so both reviews' fixes land before the one gating `make check`.
    Steps whose workflow has no reviewer pass run `reviewer` (🟡) or both (🔴) alongside their `make check`.
    Fix every high and medium finding and add a test for each fix. Never lower a flag.
13. **Checkpoint.** `./scripts/auto-checkpoint.sh commit "<the step's suggested message> [auto]"`. Its `make check`
    returns at once when the step's gating run passed and nothing changed since (pass cache); do not run
    `make check` yourself just before it. It also waits for the previous checkpoint's background full verify and
    starts one for this checkpoint (`scripts/verify-full.sh`), so every checkpoint gets the whole suite on exactly
    its code before the next one lands. If it fails, fix the failure (this counts as a fix attempt). After 3
    failed attempts on one step, follow "Stop and raise it".
14. Mark the step `done` in STATE.md, add its line to RUN.md (flag, result, test count, minutes the step took and
    the slowest `make check` phases from `.harness/timings.log`, commit hash, and the step's
    audit rows that are not `delivered`), and commit those files with the next checkpoint. A step is `done` when its
    workflow finished, not when everything it touches works on real data: what doesn't goes in docs/SPEC-AUDIT.md
    and BLOCKERS.md, never only in RUN.md or a decision note. Continue with the next step without replying to the human.

Human-only needs that appear mid-run follow `harness/rules/auto-mode.md`: decide, work around and log, or stop
and raise. Never stop for something `product-owner` can answer.

## Phase 4: Finish

15. After the `release` step (run it without pushing; `make fresh-clone` works because checkpoints are committed),
    write `docs/auto/REPORT.md` (format in `harness/rules/auto-mode.md`; it opens with **Not delivered**, pasted
    from `./scripts/spec-audit.sh --gaps`), checkpoint it, and run `./scripts/auto-checkpoint.sh end`.
    `/release` failing only because of unaccepted gaps does not block writing the report: the report is how the human
    learns about them.
16. Reply to the human, starting with 🔴 REVIEW CAREFULLY (auto mode made every call itself), then **Not delivered**
    (every gap from the spec audit: id, status, spec line, what would close it; or "none: every spec item verified on
    real data"), then the branch name and commit count, the "Review these first" list from REPORT.md, fallbacks still in place with the env var that
    switches each to the real service, open blockers, final check results, total cost if known, and how to merge:
    review `git log main..HEAD` and the diff, then merge the branch yourself.
    End with `AUTO-RESULT: done — <one line>` only when the spec audit has no gaps. Otherwise end with
    `AUTO-RESULT: partial — <n> of <total> spec items not delivered: <ids>` (or `blocked — <ask>` / `failed — <reason>`).

`step <id>` runs steps 9–14 for that step only, then ends with the `AUTO-RESULT:` line, without phase 4 unless the
step is the last one.

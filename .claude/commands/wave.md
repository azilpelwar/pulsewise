---
description: "Build one wave from docs/PLAN.md: up to MAX_PARALLEL (default 5) independent slices or screens at once, in parallel subagents"
argument-hint: "<wave number>  (empty = the first wave in docs/PLAN.md that is not done)"
---

# /wave

Arguments: $ARGUMENTS

Build every item of ONE wave from the **Parallel plan** in docs/PLAN.md at the same time. `/spec-to-plan` made the
waves: items in a wave depend only on earlier waves and write disjoint files. You (the main agent) dispatch them in
parallel, own every shared file and every DB/test run, and gate each result exactly as `/slice` does.

**Cap.** Never more than `MAX_PARALLEL` subagents at once (`harness.env`, default 5). Parallel subagents share the
account's token limits: more than that runs the limit out mid-wave and every task stalls together. If a wave has more
items than the cap, run it in batches of `MAX_PARALLEL`.

0. **Previous work green.** `./scripts/verify-full.sh wait`; a failed verify is fixed first (`/slice` step 1).
   **Pick and check the wave.** Read `MAX_PARALLEL` from `harness.env`. Read the wave's items in docs/PLAN.md and
   each item's story card (`docs/stories/`): each subagent's prompt is built from its card (criteria, interfaces,
   files, out of scope), and each card goes `doing`, then `done` in step 6. Check
   that every item's dependencies are marked done, and that no two items write the same file (other than the shared
   files you keep). If two items overlap, move the later one to the next wave in PLAN.md and say so. A wave of one
   item is just `/slice <name>` or `/ui-slice <screen>`: run that instead.
1. **Shared work first, yourself.** Before any subagent starts: reserve the migration number of each item that
   needs one (`migrations/NNN_<module>.sql`, next free numbers in item order), add each item's error codes, config
   keys and route registrations to the shared files listed in AGENTS.md (stubs are fine), and, for UI items, add
   the routes to `web/src/router.tsx`. Also add a stub entry for each item to **every other registry or index** it
   must appear in (a catalogue or registry module, nav config, index/barrel files, seed lists): each item is then
   reachable and testable the moment its own files exist, and no separate integration pass is needed. Write each
   module's public interface (exported names and types) into the prompts, so items that call each other agree.
   Pick each subagent's model and write its brief per `harness/rules/models.md`.
2. **Wave 1 — red, all items at once.** In ONE message, launch up to `MAX_PARALLEL` subagents, one per item. Each
   writes its item's migration (at the reserved number), tests and API.md section (API slices, `/slice` steps 2-3),
   or its types, hooks, component test and e2e spec (screens, `/ui-slice` steps 2-3). Then YOU apply the
   migrations in order and run each item's tests: they must fail for the right reason. Snapshot each test file to
   `.harness/<item>.wave1.test.ts`.
3. **Wave 2 — green, all items at once.** In ONE message, launch up to `MAX_PARALLEL` implementation subagents,
   one per item, each given its test files and its exact file list.
3b. **Return check, as each subagent comes back** (`/slice` step 4b: only its files, its own tests pass once, its
   interface exists, no skipped or loosened test). Do it per agent as results arrive; send a miss straight back.
4. **Gate every item** with `/slice` step 5 (read the full diff, spec lines, planned test list, shared helpers and
   error codes, locking, ownership, test snapshot diff). For screens, also the `/ui-slice` step 6 design checklist.
   Fix gaps yourself or re-run that item's task.
5. **Checks and review together.** In ONE message, start `make check` for the whole wave and launch one `reviewer`
   subagent per item (up to `MAX_PARALLEL`), each scoped to that item's files, with `.harness/shared-findings.md`
   (if it exists) as "already known, report only if it regressed". Then:
   - **Merge findings first.** Same root cause in several items = one finding. A finding in a shared file or
     shared component (anything outside a single item's file list) is fixed once, by you, with one regression
     test, and logged in `.harness/shared-findings.md` (`file · problem · fixed in <wave/step> · test`). Shared
     fixes go in before the next wave or group starts, never left for later items to rediscover.
   - Fix every check failure and every other high and medium finding, with a test for each finding, rerunning only
     the affected tests while you fix. When all fixes are in, run `make check` once (several items changed, so the
     selector usually picks everything), then `./scripts/verify-full.sh start` so the whole suite also runs on
     exactly this wave's code before anything is committed on top.
6. Update docs/API.md, docs/PLAN.md (mark each item and the wave done), CR checklist ticks, and each item's
   docs/SPEC-AUDIT.md rows (honest statuses, as in `/slice` step 7).
7. Do not commit. Start the reply with the review flag at the highest level any item needs (🔴 if any touches auth,
   money/stock/seats/holds, concurrency or expiry). Then **Not delivered**, then a **Validation** table with one row
   per item (files, what you checked, what you fixed or re-ran), test count, then the "Ready to commit" block. Its
   suggested message lists one line per item (`feat(<module>): ...`), so the human can commit per item or once.
   Advise `/clear` after committing: a wave fills more context than one slice.

**Subagent rules (put them in every prompt):** never run `make`, migrations, `docker`, the full suite, e2e, API
tests (their global setup migrates the shared test database) or anything else that touches the database or a
server. You may run your own component or pure unit tests, and only those files:
`npx --prefix web vitest run <your test files>` (or `npx vitest run <files>` when the project has a DB-free unit
config), so you hand over code that already passes its own tests. Edit only the files you were given (never the
shared files); do not commit; report the files changed, the tests you ran and their result, and any assumption
about the interface. An agent without subagents (e.g. Codex) builds the wave's items one
after another with `/slice` and `/ui-slice`.

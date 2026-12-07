---
description: "Build one slice from docs/PLAN.md, tests first, with parallel subagents for independent files, then stop for the human to commit"
argument-hint: "<slice-name>"
---

# /slice

Arguments: $ARGUMENTS

Build ONE slice from docs/PLAN.md, tests first. Independent parts run in parallel subagents; you (the main agent)
own the plan, the shared files, every DB/test run, the join and the review.

0. **One slice only.** If the arguments name more than one slice ("auth and orgs", "everything left"), build only
   the first one in PLAN.md order and say which ones are next: each slice gets its own run, commit and `/clear`.
   If they are in the same wave of the Parallel plan, say "run `/wave <n>`" instead: it builds them in parallel.
   Several slices in one context run out of room, get compacted and lose detail.
1. `./scripts/verify-full.sh wait`: the previous step's background full verify must be green. If it failed, fix
   that first (it belongs to the previous step), gate the fix with `make check` (it runs the full suite while a
   verify is failed), and only then start this slice.
   Read the slice's story card `docs/stories/ST-nn-<slice>.md` (format: `docs/stories/README.md`) and set its
   `Status: doing`. The card is the scope: its acceptance criteria (including `CR-n.k` rows) are the tests to write,
   its Interfaces and Files are the task split, its Out of scope is what not to build. Read its endpoints in
   docs/API.md and the SPEC.md lines each criterion cites. If the card is missing or a criterion is ambiguous, fix
   the card first (and log the reading in docs/DECISIONS.md); never build from memory of the plan.
2. **Task split (no code yet).** List the slice's tasks, each with the exact files it owns (creates or edits).
   Typical tasks: (a) migration `migrations/NNN_<module>.sql` (next free number), (b) tests `test/<module>.test.ts`
   with one test per acceptance criterion, named exactly as the card's Test column, (c) `src/modules/<module>/` schema.ts + repo.ts + service.ts + routes.ts,
   (d) the docs/API.md section. Split (c) further only if it has sub-resources with disjoint files.
   **You keep the shared files** listed under "Shared files" in AGENTS.md (route registration, error codes,
   plugins, config, docs/PLAN.md, docs/DECISIONS.md). Two tasks may run in parallel only if their file lists do not
   overlap. Write the module's public interface (exported function names and types, error codes used) into the
   task prompts so parallel tasks agree on it.
   Never launch more than `MAX_PARALLEL` subagents at once (`harness.env`, default 5). Pick each task's model and
   write its brief per `harness/rules/models.md` (allowed families only; your tier or one below; a full brief for
   a lighter model).
3. **Wave 1 — red.** In ONE message, launch subagents (Task tool) for the migration (a) and the tests (b), plus the
   docs task (d) if the API needs no change from the plan. Each prompt: the slice name, its PLAN.md/API.md
   sections, the files it owns, "edit only these files", and the rules: `AGENTS.md`, `harness/rules/correctness.md`,
   `harness/rules/security.md`, `harness/rules/testing.md`. Then YOU apply the migration and run the tests —
   they must fail for the right reason (missing routes, not syntax). Snapshot them for the gate:
   `mkdir -p .harness && cp test/<module>.test.ts .harness/<module>.wave1.test.ts` (.harness/ is gitignored).
4. **Wave 2 — green.** Launch the implementation subagent(s) (c) in ONE message, giving them the test file path.
   Meanwhile, register routes and add any error codes yourself (shared files), plus a stub entry in any other
   registry or index the module must appear in (AGENTS.md "Shared files"), so the code is reachable the moment it exists.
4b. **Return check, as each subagent comes back** (a minute each, before the next round starts, not after all of
   them): `git status --short` shows only the files it was given; the tests it says it ran pass when you run that
   file once; the interface names it reports exist with the agreed signatures; no `.skip`/`.only`/`.todo` and no
   test assertion loosened. A miss goes straight back to that subagent with the exact problem.
5. **Join and validation gate (mandatory — the result must be at least as good as a single-agent run).**
   Subagent summaries are claims, not evidence. For EVERY subagent task:
   - Read its full diff (`git diff` + new files), never just its summary.
   - Check it against the card: every acceptance criterion has its named test, and that test asserts exactly the
     criterion's Then (status, error code, response fields) from the cited SPEC.md line; each endpoint matches
     docs/API.md; nothing from Out of scope was built.
   - Cross-module consistency: error codes come from the shared error catalogue (no new ad-hoc strings), shared
     helpers are used instead of re-implemented (pagination, auth/role guards, time handling, event emit), naming
     and types match other modules, and the interface the other tasks call actually exists with that signature.
   - Money / inventory / holds / ownership paths: every write in a transaction, the right `SELECT … FOR UPDATE`
     (sorted lock order), tenant/ownership filter in every query, input limits enforced.
   - Tests: they failed in Wave 1 for the right reason and pass now; `diff .harness/<module>.wave1.test.ts test/<module>.test.ts` —
     no test deleted, skipped (`.skip`/`.todo`), loosened (weaker assertion, status range instead of exact code)
     or moved into the implementer's files. If a test was wrong, fix it yourself and say why.
   Fix any gap yourself or re-run that task with a corrected prompt.
   **Do not continue to step 6 until every task passes this gate.**
6. **Checks and review together.** In ONE message, start `make check` and launch the `reviewer` subagent on this
   slice's diff (it only reads, so it never waits for the checks). Meanwhile self-review against
   `harness/rules/security.md` and `harness/rules/correctness.md`: ownership in every query? transactions? input
   limits? Fix every check failure and every high and medium finding, adding a test for each finding; while fixing,
   rerun only the affected tests (`harness/rules/testing.md`, "Inner loop vs gate"). When all fixes are in, run
   `make check` once more: that run is the gate. It tests the slice's own tests plus every test its changes can
   reach (`CHECK_SCOPE=affected`, `scripts/affected-tests.sh`), and everything when a shared file changed or
   `FULL_EVERY` commits passed without a full run. A green `make check` on unchanged code is never repeated (the
   pass cache returns at once). Every new test file starts with `// @covers <module>[, <module>...]` naming each
   module it exercises beyond its own, so the selector finds it.
   Then start the background full verify: `./scripts/verify-full.sh start`. It runs every test on a frozen
   snapshot of exactly this code, in its own worktree, databases and ports, while you write the reply (and, in auto
   mode, while the next step starts). Nothing is committed on top of this slice until it passes.
7. Update docs/API.md if anything differs from the plan. Set the card's `Status: done` (`make check` then verifies
   every criterion's test exists by name) and mark the slice done in docs/PLAN.md. Tick each CR checklist
   item for this slice whose test now passes; list any left unticked and why in the reply.
   Update this slice's rows in docs/SPEC-AUDIT.md honestly (statuses in `.claude/commands/spec-audit.md`):
   `delivered` only if you saw it work against the real source or service; otherwise `fixture-only`, `partial`,
   `worked-around` or `missing`, with what is missing. Passing tests on fixtures are `fixture-only`.
8. Do not commit. Start the reply with the review flag: 🔴 if the slice touches auth, money/stock/seats/holds,
   concurrency or expiry (name the queries, locks, limits and status codes to check against SPEC.md), otherwise 🟡
   (name the 2–3 things to spot-check). Then a **Validation** table: one row per subagent task — files, what you
   checked (spec lines, tests, consistency, locking), what you fixed or re-ran. Then: endpoints done, test count,
   **Not delivered** (every audit row of this slice that is not `delivered`, with its status; or "none"),
   anything deferred, then the "Ready to commit" block with suggested message `feat(<module>): <summary>`.
   Remind the human to `/clear` after committing.

**Subagent rules (put them in every prompt):** never run `make`, migrations, `docker`, the full suite, API tests
or anything that touches the database or a server — only the main agent does (component or pure unit tests on
your own files only are allowed, as in `/wave`); edit only the files you were given; do not commit; report the
files changed and any assumption about the interface. An agent without subagents (e.g. Codex) does the same tasks
in sequence, in the same order, and still runs the step 5 gate on its own diff.

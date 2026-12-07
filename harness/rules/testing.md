---
description: Testing rules — what every endpoint needs, how tests are structured
globs: test/**,src/**
alwaysApply: false
---

# Testing

Tests are how the agent checks its own work. No tests = the human has to check by hand = slow.

## Setup
- Vitest. Tests build the app with `buildApp()` and call `app.inject()` — no network port.
- Real Postgres (compose `db` service), separate database `app_test`. Migrations run once in global setup.
- Reset data between test files with `TRUNCATE ... RESTART IDENTITY CASCADE` — not between every test
  if it slows the suite; tests must create their own data and not depend on order.
- Helpers in `test/helpers/`: `createUser()` → returns `{ user, token }`, `authHeader(token)`.

## Every endpoint gets at least
1. Happy path — status code AND exact response shape (field names, types).
2. Validation — missing field, wrong type, out-of-range value → 400 with the error shape.
3. Auth — no token / bad token → 401.
4. Ownership — another user's resource → 404.
5. Not found — random valid UUID → 404; malformed id → 400.
Plus, where relevant: duplicates (409), business rule violation (422), pagination bounds, concurrency (see correctness rule).

## Style
- One `describe` per endpoint: `describe('POST /accounts', ...)`.
- Test names state behaviour: `it('returns 404 when account belongs to another user')`.
- Assert on the contract, not on internals. Don't mock the DB.
- A failing test is information: fix the code, not the test — unless the test contradicts SPEC.md.

## The human's tests
- `test/human/` holds tests the human wrote. Never edit or delete them (settings deny it). If one fails, the code is
  wrong or the spec reading is: fix the code, or stop and ask.
- `make check` fails on `.only` / `.skip` anywhere in tests.

## Speed
- Whole suite should run in < 30s (API) and e2e in a few minutes. If slower, read `.harness/timings.log` (every
  `make check` phase's duration), find the slow setup, don't skip tests.
- **Inner loop vs gate.** While fixing a failure or a review finding, rerun only what the change can affect:
  `npx vitest run test/<module>.test.ts` or `npx vitest related <changed files> --run`; web:
  `npx --prefix web vitest related <files> --run`, `npx --prefix web playwright test e2e/<screen>.spec.ts`
  (or `--only-changed`). `make check` runs once when the fixes are in: it is the gate, and nothing is
  checkpointed or handed over without it.
- **A slice's gate runs affected tests; full runs catch the rest.** `make check` defaults to
  `CHECK_SCOPE=affected`: static checks in full, plus the tests the change can reach since the last full pass
  (`scripts/affected-tests.sh`: the module's own tests, tests of modules that import it, tests and specs whose
  `@covers` header names it; anything shared, such as migrations, `src/` outside a module, test helpers, configs,
  lockfiles, shared UI pieces, means everything).
- **Background full verify after every slice, so nothing slips.** As soon as a slice's affected gate passes, the
  coordinator runs `./scripts/verify-full.sh start`: the whole suite on a frozen snapshot of exactly that code
  (own worktree, `app_verify` databases, `VERIFY_*_PORT`s), while the reply is written or the next step starts.
  Nothing is committed on top until it is green: every step starts with `./scripts/verify-full.sh wait`, and the
  auto-mode checkpoint waits for it. If it fails, the failure is fixed first, against the slice that caused it, and
  `make check` stays full until it passes. So a miss is never found a slice later. Synchronous full runs
  (`CHECK_SCOPE=full`) still happen before `/redteam`, `/spec-audit` and `/release` (cached when the verify
  already passed on the same code), after `FULL_EVERY` commits without a full pass, and in CI.
- **`@covers` headers.** Every test file and e2e spec starts with `// @covers <module or Screen>[, ...]` naming what
  it exercises beyond its own module (API test) or screen (e2e: also every API module the screen calls). When
  unsure, list more: a missing name can hide a break until the next full run; an extra name only costs a rerun.
  An e2e spec without a header runs for every API change.
- **Never rerun a green suite on unchanged code.** `make check` reuses its last full pass when the fingerprint is
  unchanged (working tree incl. untracked files, installed deps, Node, SKIP_E2E, .env), and the Stop hook and the
  auto-mode checkpoint use the same cache. An affected pass never counts as a full pass. `/release` and CI use
  `FORCE=1 CHECK_SCOPE=full`.
- **E2E in parallel.** `E2E_WORKERS` in `harness.env` (default 1). Raise it only when every e2e spec creates its own
  data (unique names/emails per test) and never depends on another spec's rows; read-only apps can raise it at once.

## Visual regression baselines (only when SPEC.md asks for them)
- **Golden first.** Baselines record the look, so they are made only after the look is settled: build the reference
  screen first (the one SPEC.md's prototype or mock shows), match it against the prototype at every spec viewport
  and theme, and finish the shared layout pieces (shell, spacing, cards, player bars...). Only then generate
  baselines, in one dedicated step for all screens (`npx --prefix web playwright test --update-snapshots`), and
  commit them together. Until then each screen's e2e spec asserts structure, axe and `expectNoOverflow`, not pixels.
- After baselines exist, a diff is a failure to investigate. Update a baseline only for an intended visual change,
  and say which ones and why in the reply.

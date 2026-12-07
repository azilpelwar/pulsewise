---
description: "Build one screen from docs/SCREENS.md, tests first, then stop for the human to commit (UI projects only)"
argument-hint: "<screen-name>"
---

# /ui-slice

Arguments: $ARGUMENTS

Build ONE screen from docs/SCREENS.md, following `harness/rules/ui.md` (behaviour) and
`harness/rules/design-system.md` (look).
If `docs/SCREENS.md` does not exist, this project has no UI: say so and stop.

1. `./scripts/verify-full.sh wait` (as in `/slice` step 1: a failed verify is fixed before anything else).
   Read the screen's story card (`docs/stories/ST-nn-<screen>.md`, set `Status: doing`): its criteria are the
   component and e2e tests to write, named as in its Test column. Re-read the screen in docs/SCREENS.md: route, API calls, states, user actions. Check that every API call it
   needs is already built and tested (its `/slice` is done in docs/PLAN.md). If not, stop and say which slice is missing.
2. Add the request/response types to `web/src/api/types.ts` exactly as in docs/API.md, and a TanStack Query hook
   per call in `web/src/hooks/`.
3. Write the tests first:
   - Component test `web/src/pages/<Screen>.test.tsx`: loading, empty, error (API error message shown, 401 → login)
     and success states, with `client.ts` mocked.
   - E2E spec `web/e2e/<screen>.spec.ts`, first line `// @covers <Screen>, <api module>[, ...]` (the screen and
     every API module it calls, so a change to one of them reruns this spec and nothing else): the main user flow against the real API, one failure path, an axe scan
     with no serious/critical violations, `expectNoOverflow(page)` at every viewport in `VIEWPORTS` and in each
     state it visits (`web/e2e/helpers/layout.ts`), and a screenshot of the main state to
     `.harness/screenshots/<screen>.png`. No pixel baseline yet (golden first: `harness/rules/testing.md`).
   Run them: they should fail.
4. Build `web/src/pages/<Screen>.tsx` inside `PageShell` (or `NarrowShell` for auth and single-form screens) from
   the kit in `web/src/components/ui/`: lead with the screen's main figure or list, one primary action, the four
   states in the kit's patterns. A missing shared piece goes in `components/ui/` with the same tokens, not inline.
   Add the route to `web/src/router.tsx` and the nav item, if the screen has one, to the app shell.
5. **Checks and review together.** In ONE message, start `make check` (web lint, typecheck, component tests and e2e)
   and launch the `reviewer` subagent on this diff. When the e2e run has written the screenshot, walk the checklist
   at the end of `harness/rules/design-system.md` against the screen and the screenshot. Fix every check failure,
   every checklist miss and every high and medium finding (a test for each finding), rerunning only this screen's
   tests while you fix (`npx --prefix web vitest related <files> --run`,
   `npx --prefix web playwright test e2e/<screen>.spec.ts`). Do not weaken tests to pass.
6. When all fixes are in, run `make check` once more: that run is the gate (affected scope: this screen's tests
   and every test the change reaches; everything if a shared component, hook or style changed).
   Then start the background full verify: `./scripts/verify-full.sh start`. It runs every test on a frozen
   snapshot of exactly this code, in its own worktree, databases and ports, while you write the reply (and, in auto
   mode, while the next step starts). Nothing is committed on top of this slice until it passes. If the screen is SPEC.md's reference
   screen for a prototype or mock, compare its screenshot with the prototype at every spec viewport and theme and
   fix the differences now, before other screens copy its layout.
7. Set the card's `Status: done` and mark the screen done in docs/SCREENS.md (and docs/PLAN.md). Update its rows in docs/SPEC-AUDIT.md: a screen
   that renders only fixture or empty data, or greys out a feature for lack of a source, is not `delivered`.
8. Do not commit. Start the reply with the review flag: 🟡 SPOT-CHECK (the screenshot against the design-system checklist, one error state, the axe result), or 🔴 if the screen handles payment, auth or anything irreversible. Then reply: screen done, test counts (component + e2e), axe result, design checklist result (all ticked, or which item was skipped and why), **Not delivered** (this screen's audit rows that are not `delivered`, or "none"), anything deferred, then the
   "Ready to commit" block with suggested message `feat(web): <screen> screen`. Its UI section gives the URL
   (`http://localhost:8080/<route>` after `docker compose up`), the clicks to try, what should appear, and the
   screenshot path.

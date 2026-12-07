# ST-06 · plans · slice
Status: done
Spec ids: FR-27, FR-28, API-7, API-8, DM-4, EC-10
Goal: As a user I can generate a 4-week plan from my profile and see the active one.
Depends on: ST-02, ST-04, ST-05
Risk: 🟡 interpretation — template source, bounds repair
Capabilities: api, db, llm

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-06.1 | Given a saved profile and rules chain, when POST /api/coach/plan, then 201 plan with 4 weeks × daysPerWeek sessions, FR-5 exercises only, all targets within FR-31 bounds, blocks per session ≤ floor(sessionMinutes/5), week-over-week target change ≤ 20%, source "template" and progress {currentWeek 1, todaySessionIndex 0} | SPEC.md:258 | test/plans.test.ts › generates a bounded 4-week plan |
| ST-06.2 | Given fake returning out-of-bounds values, then the plan is repaired into bounds; invalid twice → template, source "template" | SPEC.md:258 | test/plans.test.ts › repairs or replaces invalid model plans |
| ST-06.3 | Given no profile, when POST /api/coach/plan, then 422 PROFILE_REQUIRED | SPEC.md:258 | test/plans.test.ts › requires a profile |
| ST-06.4 | Given an active plan, when a new plan is generated, then the old is inactive and GET /api/plans/active returns the new one | SPEC.md:256 | test/plans.test.ts › replaces the active plan |
| ST-06.5 | Given 10 concurrent POST /api/coach/plan, then exactly one active plan | SPEC.md:578 | test/plans.test.ts › keeps one active plan under concurrency |
| ST-06.6 | Given no plan, when GET /api/plans/active, then 404 NO_ACTIVE_PLAN; another user never sees mine | SPEC.md:372 | test/plans.test.ts › returns 404 without an active plan |
| ST-06.7 | Given a plan created 6, 7 and 28 days ago (injected clock) and completed / in-progress sessions, then progress.currentWeek is 1, 2, 4 and todaySessionIndex skips only my completed sessions | SPEC.md:412 | test/plans.test.ts › computes plan progress at week boundaries |
| ST-06.8 | Given no token, when plan routes, then 401 | SPEC.md:373 | test/plans.test.ts › requires auth |

## Interfaces
- Endpoints: GET /api/plans/active, POST /api/coach/plan
- Exports: `getActivePlan(client,userId)` (ST-07)

## Data
- migrations/005_plans.sql: plans + partial unique index

## Files
- Writes: src/modules/plans/**, test/plans.test.ts, migrations/005_plans.sql
- Shared lines: src/app.ts, src/lib/errors.ts
- @covers: plans, coach

## Out of scope
- Plan screen (ST-15).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

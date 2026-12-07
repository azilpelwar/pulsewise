# ST-14 · today · screen
Status: done
Spec ids: UI-3
Goal: As a user I see today's session or create my plan, and start a workout.
Depends on: ST-06, ST-07, ST-13
Risk: 🟢 routine
Capabilities: web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-14.1 | Given no plan, then "No plan yet" with Create my plan; clicking shows loading then the session card | SPEC.md:412 | web/src/pages/Today.test.tsx › creates a plan from the empty state |
| ST-14.2 | Given an active plan, then today's session blocks and Start workout; error state shows alert and retry | SPEC.md:412 | web/src/pages/Today.test.tsx › shows today and errors |
| ST-14.3 | Given safety not accepted, then a link to onboarding instead of Start; week done and plan complete show their empty states | SPEC.md:412 | web/src/pages/Today.test.tsx › gates on safety and handles finished weeks |
| ST-14.4 | Given the real API, when Start workout, then a session is created and the Workout route opens | SPEC.md:412 | web/e2e/today.spec.ts › starts a workout |
| ST-14.5 | Given every viewport and both themes, then axe and overflow pass | SPEC.md:656 | web/e2e/today.spec.ts › passes axe and overflow |

## Interfaces
- Calls: GET /api/me/profile, GET /api/plans/active (progress), POST /api/coach/plan, POST /api/sessions

## Data
- none

## Files
- Writes: web/src/pages/Today.tsx + test, web/src/hooks/usePlan.ts, web/e2e/today.spec.ts
- Shared lines: web/src/router.tsx, web/src/api/types.ts
- @covers: Today, plans, sessions

## Out of scope
- —

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

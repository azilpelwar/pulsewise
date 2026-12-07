# ST-15 · plan · screen
Status: todo
Spec ids: UI-4
Goal: As a user I can read my 4-week plan and regenerate it.
Depends on: ST-06, ST-14
Risk: 🟢 routine
Capabilities: web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-15.1 | Given a plan, then week tabs 1–4 show its sessions and the source badge | SPEC.md:415 | web/src/pages/Plan.test.tsx › shows the weeks and source |
| ST-15.2 | Given Regenerate, then a confirm dialog, then the new plan replaces the old | SPEC.md:415 | web/e2e/plan.spec.ts › regenerates the plan after confirming |
| ST-15.3 | Given no plan or an error, then empty state link / alert | SPEC.md:415 | web/src/pages/Plan.test.tsx › handles empty and error |
| ST-15.4 | Given every viewport and both themes, then axe and overflow pass | SPEC.md:656 | web/e2e/plan.spec.ts › passes axe and overflow |

## Interfaces
- Calls: GET /api/plans/active, POST /api/coach/plan

## Data
- none

## Files
- Writes: web/src/pages/Plan.tsx + test, web/e2e/plan.spec.ts
- Shared lines: web/src/router.tsx, web/src/api/types.ts
- @covers: Plan, plans

## Out of scope
- —

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

# ST-18 · session-summary · screen
Status: todo
Spec ids: UI-7
Goal: As a user I see my session results and the coach summary.
Depends on: ST-08, ST-14
Risk: 🟢 routine
Capabilities: web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-18.1 | Given a completed session, then total reps hero with sets and hold seconds, per-exercise table and 3–5 bullets with source | SPEC.md:427 | web/src/pages/SessionSummary.test.tsx › shows totals and coach bullets |
| ST-18.2 | Given no summary yet, then it is generated once; error shows retry; unknown id shows not-found | SPEC.md:427 | web/src/pages/SessionSummary.test.tsx › generates once and handles errors |
| ST-18.3 | Given the real API, when a session with a set is completed, then the summary page shows bullets | SPEC.md:427 | web/e2e/session-summary.spec.ts › shows a real session summary |
| ST-18.4 | Given every viewport and both themes, then axe and overflow pass | SPEC.md:656 | web/e2e/session-summary.spec.ts › passes axe and overflow |

## Interfaces
- Calls: GET /api/sessions/:id, POST /api/coach/summary

## Data
- none

## Files
- Writes: web/src/pages/SessionSummary.tsx + test, web/e2e/session-summary.spec.ts
- Shared lines: web/src/router.tsx, web/src/api/types.ts
- @covers: SessionSummary, sessions, coach

## Out of scope
- —

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

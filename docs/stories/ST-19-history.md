# ST-19 · history · screen
Status: done
Spec ids: UI-8, FR-49
Goal: As a user I browse past sessions and delete one.
Depends on: ST-07, ST-18
Risk: 🟢 routine
Capabilities: web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-19.1 | Given 25 sessions, then 20 rows then Next shows 5; rows open the summary | SPEC.md:429 | web/e2e/history.spec.ts › paginates and opens sessions |
| ST-19.2 | Given Delete and confirm, then the row disappears | SPEC.md:354 | web/e2e/history.spec.ts › deletes a session after confirming |
| ST-19.3 | Given no sessions or an error, then empty state / alert | SPEC.md:429 | web/src/pages/History.test.tsx › handles empty and error |
| ST-19.4 | Given every viewport and both themes, then axe and overflow pass | SPEC.md:656 | web/e2e/history.spec.ts › passes axe and overflow |

## Interfaces
- Calls: GET /api/sessions, DELETE /api/sessions/:id

## Data
- none

## Files
- Writes: web/src/pages/History.tsx + test, web/e2e/history.spec.ts
- Shared lines: web/src/router.tsx, web/src/api/types.ts
- @covers: History, sessions

## Out of scope
- —

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

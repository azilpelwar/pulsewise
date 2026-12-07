# ST-13 · onboarding · screen
Status: done
Spec ids: UI-2
Goal: As a new user I accept the safety notice, answer readiness questions and fill my profile.
Depends on: ST-02, ST-12
Risk: 🟡 safety wording
Capabilities: web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-13.1 | Given step 1, then Continue is disabled until the acceptance box is ticked; hosted coach adds the data-sharing line | SPEC.md:408 | web/src/pages/Onboarding.test.tsx › gates the safety notice |
| ST-13.2 | Given any yes in step 2, then the clearance alert and required acknowledgment appear | SPEC.md:408 | web/src/pages/Onboarding.test.tsx › requires clearance acknowledgment on any yes |
| ST-13.3 | Given step 3 with out-of-range values, then field errors match API limits | SPEC.md:408 | web/src/pages/Onboarding.test.tsx › validates profile limits |
| ST-13.4 | Given the real API, when all three steps complete, then the user lands on Today | SPEC.md:408 | web/e2e/onboarding.spec.ts › completes onboarding |
| ST-13.5 | Given every viewport and both themes, then axe and overflow pass | SPEC.md:656 | web/e2e/onboarding.spec.ts › passes axe and overflow |

## Interfaces
- Calls: GET /api/me/profile, GET /api/coach/status, POST /api/me/safety, PUT /api/me/profile

## Data
- none

## Files
- Writes: web/src/pages/Onboarding.tsx + test, web/src/hooks/useProfile.ts, web/e2e/onboarding.spec.ts
- Shared lines: web/src/router.tsx, web/src/api/types.ts
- @covers: Onboarding, profile, safety, coach

## Out of scope
- —

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

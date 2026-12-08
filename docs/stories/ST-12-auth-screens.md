# ST-12 · auth-screens · screen
Status: done
Spec ids: UI-1, FR-37, AC-18
Goal: As a visitor I can sign in or register (with an invite code when required).
Depends on: ST-01
Risk: 🟢 routine forms
Capabilities: web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-12.1 | Superseded by CR-1 (D-46): Register redirects to the email sign-in; the invite field and closed message live on Login (ST-25.4) | SPEC.md:404 | web/src/pages/Login.test.tsx › shows the invite field and the closed message |
| ST-12.2 | Superseded by CR-1 (D-46): Login shows a skeleton while config loads, then the email and code steps (ST-25.2) | SPEC.md:404 | web/src/pages/Login.test.tsx › shows a skeleton while the config loads |
| ST-12.3 | Superseded by CR-1 (D-46): sign-up and sign-in are one emailed-code flow, new accounts go to /onboarding (ST-25.2) | SPEC.md:404 | web/e2e/auth.spec.ts › signs in with the emailed code |
| ST-12.4 | Superseded by CR-1 (D-46): no password; a wrong code shows "That code is not right" and keeps the code step | SPEC.md:404 | web/src/pages/Login.test.tsx › says a wrong code is not right and keeps the user on the code step |
| ST-12.5 | Given every viewport and both themes, then axe has no serious violations and no overflow | SPEC.md:656 | web/e2e/auth.spec.ts › passes axe and overflow |

## Interfaces
- Calls: GET /api/config, POST /api/auth/login, POST /api/auth/register

## Data
- none

## Files
- Writes: web/src/pages/{Login,Register}.tsx + tests, web/src/hooks/useAuth.ts, web/e2e/auth.spec.ts
- Shared lines: web/src/router.tsx, web/src/api/types.ts
- @covers: Login, Register, auth

## Out of scope
- Changed by CR-1: the password forms are replaced by email code/link sign-in in ST-25.

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

# ST-12 · auth-screens · screen
Status: todo
Spec ids: UI-1, FR-37, AC-18
Goal: As a visitor I can sign in or register (with an invite code when required).
Depends on: ST-01
Risk: 🟢 routine forms
Capabilities: web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-12.1 | Given config mode invite, when Register loads, then an invite code field shows; closed → "Registration is closed" | SPEC.md:404 | web/src/pages/Register.test.tsx › shows the invite field only in invite mode |
| ST-12.2 | Given loading, error and success states, then skeleton, API message alert, redirect | SPEC.md:404 | web/src/pages/Login.test.tsx › handles loading error and success |
| ST-12.3 | Given a real API, when a user registers, then /onboarding; logging out and in before onboarding → /onboarding; after onboarding, login → / | SPEC.md:404 | web/e2e/auth.spec.ts › registers and signs in |
| ST-12.4 | Given wrong password, then "Email or password is incorrect" | SPEC.md:404 | web/e2e/auth.spec.ts › shows a wrong-password error |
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
- —

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

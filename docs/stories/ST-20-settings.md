# ST-20 · settings · screen
Status: done
Spec ids: UI-9, FR-47, FR-40
Goal: As a user I edit my profile, voice, camera, voice input and developer settings, see where the coach runs, and can delete my account.
Depends on: ST-02, ST-05, ST-12
Risk: 🟡 account deletion
Capabilities: web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-20.1 | Given the form, when Save with valid values, then success alert; invalid values show field errors | SPEC.md:431 | web/src/pages/Settings.test.tsx › saves profile and settings |
| ST-20.2 | Given coach status rules/local/hosted, then "Built-in rules" / "Local model" / "Hosted model (<label>)" | SPEC.md:345 | web/src/pages/Settings.test.tsx › shows where the coach runs |
| ST-20.3 | Given the voice input toggle, then the vendor-processing notice is visible | SPEC.md:431 | web/src/pages/Settings.test.tsx › shows the speech recognition notice |
| ST-20.4 | Given the developer section, then model variant lite/full, thresholds table from the catalogue and last coach source | SPEC.md:322 | web/src/pages/Settings.test.tsx › shows the developer panel |
| ST-20.5 | Given Delete account with password, then the account is deleted and the user is logged out; a wrong password shows a field error and keeps the session | SPEC.md:431 | web/e2e/settings.spec.ts › deletes the account |
| ST-20.6 | Given every viewport and both themes, then axe and overflow pass | SPEC.md:656 | web/e2e/settings.spec.ts › passes axe and overflow |

## Interfaces
- Calls: GET/PUT /api/me/profile, GET /api/coach/status, GET /api/exercises, DELETE /api/me

## Data
- none

## Files
- Writes: web/src/pages/Settings.tsx + test, web/e2e/settings.spec.ts
- Shared lines: web/src/router.tsx, web/src/api/types.ts
- @covers: Settings, profile, coach, exercises

## Out of scope
- Changed by CR-1: delete account takes an emailed code and guests see a sign-in offer (ST-25); voice input default on (ST-26).
- —

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

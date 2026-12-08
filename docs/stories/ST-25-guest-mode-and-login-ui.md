# ST-25 · guest-mode-and-login-ui · screen
Status: done
Spec ids: CR-1.18, CR-1.2, CR-1.3, CR-1.4, CR-1.5, CR-1.7, CR-1.8, CR-1.9; affects FR-1, FR-2, FR-37, FR-49, UI-1, UI-2, UI-3, UI-4, UI-8, UI-9, API-1, API-2, API-19, NFR-15, AC-18
Goal: As a visitor I can work out without an account, and sign in by email code or link to keep my history; my browser data moves to my account once.
Depends on: ST-22, ST-23
Risk: 🔴 auth cut-over (password routes removed), data import idempotency, guest data never sent without sign-in
Capabilities: api, db, web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-25.1 | Given the cut-over, when POST /api/auth/register or /api/auth/login, then 404; a Bearer-only refresh is 401; DELETE /api/me { password } is 400 | docs/CHANGE-REQUESTS.md:45 | test/auth.test.ts › returns 404 for the removed password routes |
| ST-25.2 | Given /login, when an email is entered, then "Check your email" and a 6-digit code field; the right code signs in (→ /onboarding if not complete, else /); a wrong code shows "That code is not right" | docs/CHANGE-REQUESTS.md:41 | web/e2e/auth.spec.ts › signs in with the emailed code |
| ST-25.3 | Given the email link opened in the browser, when /login/link#token=… loads, then the user is signed in and the token is removed from the address bar | docs/CHANGE-REQUESTS.md:41 | web/e2e/auth.spec.ts › signs in with the emailed link |
| ST-25.4 | Given invite mode, then /login shows an invite code field used for new accounts; closed mode shows "New accounts are closed" after a refused verify; /register redirects to /login | docs/CHANGE-REQUESTS.md:42 | web/src/pages/Login.test.tsx › shows the invite field and the closed message |
| ST-25.5 | Given a signed-in browser, when the page reloads or a new tab opens, then the user is still signed in via the refresh cookie and no token is in localStorage or sessionStorage | docs/CHANGE-REQUESTS.md:47 | web/e2e/auth.spec.ts › stays signed in across a reload without a stored token |
| ST-25.6 | Given two tabs refreshing at once, then both stay signed in (refresh is single-flight across tabs) | docs/CHANGE-REQUESTS.md:51 | web/src/hooks/useAuth.test.tsx › refreshes once across tabs |
| ST-25.7 | Given "Sign out", then POST /api/auth/logout runs and a reload shows the guest Today | docs/CHANGE-REQUESTS.md:50 | web/e2e/auth.spec.ts › signs out and returns to guest mode |
| ST-25.8 | Given Settings › Delete account, when the user asks for a code and enters it in the confirm dialog, then the account is deleted and the app returns to guest mode; a wrong code shows the API message | docs/CHANGE-REQUESTS.md:52 | web/e2e/settings.spec.ts › deletes the account with an emailed code |
| ST-25.9 | Given a guest, when they accept the safety notice, set a profile and run the starter session with injected landmarks, then sets and the rules recommendation show, and no request goes to the API except GET /api/config and the refresh probe | docs/CHANGE-REQUESTS.md:59 | web/e2e/guest.spec.ts › does a starter workout as a guest without any API call but config |
| ST-25.10 | Given guest data, then it lives under one versioned localStorage key, survives a reload, and a pain answer gives the FR-31 stop message from the shared guardrails | docs/CHANGE-REQUESTS.md:60 | web/src/data/guestStore.test.ts › keeps guest data in the browser and clamps with the shared guardrails |
| ST-25.11 | Given a guest on Plan, History or Settings › Coach, then an EmptyState "Sign in with email" with one primary action is shown instead of the data | docs/CHANGE-REQUESTS.md:63 | web/src/pages/History.test.tsx › offers sign-in to a guest |
| ST-25.12 | Given a guest Today, then it shows the starter session and "Start workout"; no plan or resume card | docs/CHANGE-REQUESTS.md:63 | web/src/pages/Today.test.tsx › shows the starter session to a guest |
| ST-25.13 | Given guest data and a first sign-in, then POST /api/me/import runs in batches of ≤ 5 sessions, the data shows in History, and the guest key is cleared | docs/CHANGE-REQUESTS.md:65 | web/e2e/guest.spec.ts › moves guest workouts to the account on first sign-in |
| ST-25.14 | Given POST /api/me/import with a profile, safety and sessions, then 200 with counts; server profile fields already set are kept, null ones filled; a repeat of the same client ids imports nothing new | docs/CHANGE-REQUESTS.md:66 | test/import.test.ts › imports guest data once and keeps server profile fields |
| ST-25.15 | Given import bodies with invalid sets (FR-29/API-12 limits), > 5 sessions, a safety yes without clearanceAcknowledged, or no token, then 400 / 400 / 422 CLEARANCE_REQUIRED / 401 | docs/CHANGE-REQUESTS.md:66 | test/import.test.ts › validates imports like the live endpoints |
| ST-25.16 | Given 20 parallel imports of the same batch, then each session exists once | docs/CHANGE-REQUESTS.md:66 | test/import.test.ts › imports a batch once under concurrency |
| ST-25.17 | Given sessions created before migration 008 (plan id set, no client id), then they still list, load, complete and delete; imported sessions have planId null | docs/CHANGE-REQUESTS.md:66 | test/import.test.ts › keeps pre-import sessions working after the migration |
| ST-25.19 | Given a guest on home, when they pick an exercise (defaults shown, sets and reps or hold editable) and press Start, then the safety notice shows once (if not yet accepted) and the workout opens for that exercise; no profile, plan or login step | docs/CHANGE-REQUESTS.md:99 | web/e2e/guest.spec.ts › starts a chosen exercise from home without signing in |
| ST-25.18 | Given Login, guest Today and the sign-in prompts at every viewport and both themes, then axe has no serious violations and no overflow | docs/CHANGE-REQUESTS.md:63 | web/e2e/guest.spec.ts › passes axe and overflow |

## Interfaces
- Endpoints [CR-1]: POST /api/me/import (new); POST /api/auth/register, /api/auth/login removed; POST /api/auth/refresh cookie only; DELETE /api/me { code } only
- Calls: GET /api/config, POST /api/auth/email/start, POST /api/auth/email/verify, POST /api/auth/refresh, POST /api/auth/logout, DELETE /api/me, POST /api/me/import
- Exports: `WorkoutDataPort` (web/src/data/port.ts, written by the coordinator before the wave; used by ST-26), `useWorkoutData()`, `useAuth()` (guest | signed-in)
- Errors: CODE_INVALID, IMPORT_TOO_LARGE (400 VALIDATION_ERROR detail), CLEARANCE_REQUIRED reused

## Data
- migrations/008_guest_import.sql: sessions.client_id, sessions.source, set_logs.client_id (nullable/defaulted); sessions.plan_id, week, session_index DROP NOT NULL with an all-or-none CHECK (relaxing only)

## Files
- Writes: src/modules/import/**, src/modules/auth/** (removals), src/modules/sessions/** (planId, week, sessionIndex may be null in responses), migrations/008_guest_import.sql, test/import.test.ts, test/helpers/auth.ts, test/{auth,edge-auth,abuse,security,hardening,edge-health,edge-profile}.test.ts (email flow), redteam/probes/*.mjs, load/seed.mjs, web/src/hooks/** (not useWorkoutSettings.ts), web/src/api/**, web/src/data/**, web/src/router.tsx, web/src/pages/{Login,LoginLink,Register,Today,Plan,History,Settings,Onboarding}.tsx + tests, web/e2e/{auth,guest,settings,today,plan,history,onboarding}.spec.ts, web/e2e/helpers/auth.ts
- Shared lines: src/app.ts (import route), src/lib/errors.ts, web/src/api/types.ts
- Built cards to update when it lands: ST-01, ST-12, ST-13, ST-14, ST-15, ST-19, ST-20
- @covers: auth, import, profile, safety, sessions, Login, Today, Plan, History, Settings, Onboarding

## Out of scope
- Voice and the Workout screen (ST-26). Offline reload (dropped, CR-1.17). Guests resuming sessions or using the model coach (sign-in only, CR-1.8).

## Done when
- Every criterion's test exists and passes; docs/API.md and docs/SCREENS.md match; audit rows for CR-1.3, 1.5, 1.7–1.9 and UI-1 updated honestly; the full suite passes (every e2e helper moved to email sign-in).

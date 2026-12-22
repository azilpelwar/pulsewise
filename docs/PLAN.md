# Build plan

Cards in `docs/stories/` hold the detail; this file holds the order. Audit ids per card = the card's `Spec ids:` line.

## Build order
1. [ST-01](stories/ST-01-auth.md) · auth · slice · — · 🔴
2. [ST-02](stories/ST-02-profile-safety.md) · profile-safety · slice · ST-01 · 🟡
3. [ST-03](stories/ST-03-exercises.md) · exercises · slice · ST-01 · 🟡
4. [ST-04](stories/ST-04-coach-providers.md) · coach-providers · slice · ST-01 · 🔴
5. [ST-09](stories/ST-09-vision-core-signal.md) · vision-core-signal · slice (web, no UI) · ST-03 · 🟡
6. [ST-05](stories/ST-05-coach-limits.md) · coach-limits · slice · ST-04 · 🔴
7. [ST-06](stories/ST-06-plans.md) · plans · slice · ST-02, ST-04, ST-05 · 🟡
8. [ST-10](stories/ST-10-vision-core-counting.md) · vision-core-counting · slice (web) · ST-09 · 🔴
9. [ST-07](stories/ST-07-sessions.md) · sessions · slice · ST-02, ST-06 · 🟡
10. [ST-08](stories/ST-08-coach-next-set-summary.md) · coach-next-set-summary · slice · ST-05, ST-07 · 🔴
11. [ST-11](stories/ST-11-deployment.md) · deployment · slice · ST-05 · 🟡
12. Mid-way `/redteam` (API complete)
13. [ST-12](stories/ST-12-auth-screens.md) · auth-screens · ui-slice · ST-01 · 🟢
14. [ST-13](stories/ST-13-onboarding.md) · onboarding · ui-slice · ST-02, ST-12 · 🟡
15. [ST-14](stories/ST-14-today.md) · today · ui-slice · ST-06, ST-07, ST-13 · 🟢
16. [ST-15](stories/ST-15-plan.md) · plan · ui-slice · ST-06, ST-14 · 🟢
17. [ST-20](stories/ST-20-settings.md) · settings · ui-slice · ST-02, ST-05, ST-12 · 🟡
18. [ST-16](stories/ST-16-workout-camera.md) · workout-camera · ui-slice · ST-09, ST-14 · 🔴
19. [ST-18](stories/ST-18-session-summary.md) · session-summary · ui-slice · ST-08, ST-14 · 🟢
20. [ST-19](stories/ST-19-history.md) · history · ui-slice · ST-07, ST-18 · 🟢
21. [ST-17](stories/ST-17-workout-set-flow.md) · workout-set-flow · ui-slice · ST-08, ST-10, ST-16 · 🔴
22. [ST-21](stories/ST-21-evals.md) · evals · slice · ST-10, ST-08 · 🟡
23. `/edge-cases` + `/security-audit`, `/load-test`, `/redteam`, `/spec-audit`, `/docs`, `/release`

## Parallel plan (MAX_PARALLEL=5)
Migration numbers assigned up front: 001 scaffold, 002 ST-01, 003 ST-02, 004 ST-05, 005 ST-06, 006 ST-07.

| wave | item | command | depends on | writes |
|---|---|---|---|---|
| 1 | ST-01 auth | slice | — | src/modules/auth/, src/lib/rate-limit.ts, test/auth.test.ts, migrations/002 |
| 2 | ST-02 profile-safety | slice | ST-01 | src/modules/{profile,safety}/, test/{profile,safety}.test.ts, migrations/003 |
| 2 | ST-03 exercises | slice | ST-01 | shared/exercises/, src/modules/exercises/, test/exercises.test.ts |
| 2 | ST-04 coach-providers | slice | ST-01 | src/modules/coach/{chain,schemas,providers,prompts,templates}, test/coach-*.test.ts |
| 2 | ST-09 vision-core-signal | slice | ST-03 (catalogue types only) | web/src/vision/core/* (signal files) |
| 3 | ST-05 coach-limits | slice | ST-04 | src/modules/coach/{limits,usage-repo,status}.ts, src/modules/health/, migrations/004 |
| 3 | ST-10 vision-core-counting | slice | ST-09 | web/src/vision/core/* (counting files) |
| 4 | ST-06 plans | slice | ST-05 | src/modules/plans/, migrations/005 |
| 5 | ST-07 sessions | slice | ST-06 | src/modules/sessions/, migrations/006 |
| 6 | ST-08 coach-next-set-summary | slice | ST-07 | src/modules/coach/{guardrails,routes,service}.ts |
| 6 | ST-11 deployment | slice | ST-05 | compose files, nginx.conf, .env.example, docs/DEPLOY.md |
| 7 | ST-12 auth-screens, ST-13 onboarding, ST-14 today, ST-15 plan, ST-20 settings | ui-slice | API waves | one page + test + e2e each |
| 8 | ST-16 workout-camera, ST-18 session-summary, ST-19 history | ui-slice | wave 7 | Workout shell + vision/browser files; SessionSummary; History |
| 9 | ST-17 workout-set-flow | ui-slice | ST-16 | workout components, vision/voice, pendingSets |
| 10 | ST-21 evals | slice | ST-10, ST-08 | evals/, test/evals/, Makefile.local |
| 11 | edge-cases + security-audit | test-only | all | test files only |

ST-03 must land before ST-09 starts writing (the core imports the catalogue types); in wave 2 the orchestrator
writes `shared/exercises/types.ts` first.

## Risks
- Guardrails (FR-31) are the safety core: pure function, table-tested, plus API tests; reviewer checks every clamp.
- Coach cost: per-user limit and daily caps in Postgres; concurrency slots per process (documented).
- Invite redemption race; one active plan race; duplicate set saves.
- Vision accuracy cannot be proven without the owner's clips (NFR-4/5 `needs-human-data`); FPS needs a Mac
  (`manual-pending`). Headless e2e uses injected landmarks (D-16).
- MediaPipe in headless Chromium may fail to initialise GPU; CPU fallback and the fixture landmark source keep e2e
  deterministic.

## Data sources
No external data sources. The only outside service is the coach model (INT-1): proven against a local
OpenAI-compatible stub in tests; the real model needs the owner's Ollama or hosted token (P-1, P-2), so LLM quality
rows stay not delivered until `make coach-check` runs on a real model.

## Trap list
| Where | Exact rule | SPEC.md |
|---|---|---|
| Register password | 8–128 chars inclusive | FR-1 |
| Invite errors | missing → 400 INVITE_REQUIRED; unknown/expired/used → 422 INVITE_INVALID (same message); closed → 403 | FR-43 |
| Invite defaults | 1 use, 14 days | FR-43 |
| Profile limits | name 1–50, days 2–5, minutes 15–60, height 120–220, weight 35–250 (inclusive) | FR-4 |
| Safety | any yes needs clearanceAcknowledged → 422 otherwise | FR-3 |
| Thresholds | squat down <100 up >160; pushup <90 / >155; lunge <100 / >160; bridge <130 / >165; plank 160–195 | FR-5 |
| Debounce | ≥ 3 consecutive processed frames | FR-18 |
| Partial rep | within 30° of the down threshold, cue once per set | FR-19 |
| Setup | all items for 1.5 s continuous; body 50–90% height; side < 35%, front > 60% | FR-12 |
| Tracking lost | > 1 s (strict) | FR-13 |
| Calibration | 2 s still | FR-14 |
| Hold pause | form break > 1 s | FR-21 |
| Auto-end | 10 s out of frame, with confirmation | FR-23 |
| Cue policy | 1 per 3 s; same cue 1 per 10 s; stop interrupts | FR-24 |
| Jerky rule | > 250°/s, stop severity | FR-6 |
| Next-set bounds | reps 3–20, hold 10–90 s, sets 1–5, rest 30–180 s | FR-31 |
| Step | reps ±20% rounded, min 1; hold ±10 s | FR-31 |
| Increase | only if RPE ≤ 6 and no rule on > 1/3 of reps; decrease if RPE ≥ 9 or rule on > 1/2 | FR-31 |
| Pain | stop_exercise; mild discomfort → no increase | FR-31 |
| Message | ≤ 200 chars | FR-30 |
| Summary | 3–5 bullets | FR-32 |
| Model call | 20 s timeout, at most 1 retry | FR-35 |
| Per-user coach | 30 per hour | FR-36 |
| Daily caps | 500 requests, 500 000 tokens per hosted provider per UTC day | FR-44 |
| Concurrency | default 2 local, 10 hosted; wait ≤ 5 s | FR-45 |
| Health | FR-46 field names exactly; no secrets | FR-46 |
| Network | no body > 50 KB, no media | AC-6, NFR-1 |
| Workout gate | < 768 px message; works ≥ 1280×720 | FR-38 |
| Pagination | limit default 20, max 100 | §6 |

## CR integration

### CR-1 Voice-first workout, use without login, passwordless email login

Source: docs/CHANGE-REQUESTS.md CR-1 (items CR-1.1–CR-1.17, confirmed by the human in chat 2026-12-08). Every slice
and screen the CR touches is ✅ built (last commit `a2d5716`), so nothing merges into an unbuilt slice. Because the
changes cut across API, shared code and three screens, they are built as five new slices (ST-22–ST-26) instead of
retrofit rows on the built cards. Decisions: D-46.

#### Item map
| Item | Rule (short) | Touches (state) | New slice |
|---|---|---|---|
| CR-1.1 | `POST /api/auth/email/start`: one email, 6-digit code + link, 202 always, 10 min, single use, hashed, newest code wins, 5/email/h + 20/IP/h | ST-01 auth ✅ | ST-22 |
| CR-1.2 | `POST /api/auth/email/verify` (code or link token) signs in / creates account; 401 CODE_INVALID, 5 wrong burn the code; FR-43 modes at account creation | ST-01 ✅ | ST-22 |
| CR-1.3 | No passwords: register/login removed (404); `password_hash` nullable, never read or written | ST-01 ✅, ST-12 auth-screens ✅, ST-20 settings ✅ | ST-22 (data), ST-25 (removal, cut-over) |
| CR-1.4 | 90-day sliding refresh cookie (`HttpOnly`, `SameSite=Strict`, `Path=/api/auth`, `Secure` off localhost), rotation, hashed, family revocation on reuse; `/auth/refresh`, `/auth/logout`; access JWT ≤ 1 h in memory | ST-01 ✅, ST-12 ✅ (useAuth) | ST-22 (API), ST-25 (web) |
| CR-1.5 | `DELETE /api/me { code }` (fresh email code), revokes all refresh tokens | ST-01 ✅, ST-20 ✅ | ST-22 (API, additive), ST-25 (password path removed, UI) |
| CR-1.6 | Mail adapter: `console` (dev only, refused in production), `smtp` (Mailpit locally), `resend` | ST-11 deployment ✅ | ST-22 |
| CR-1.7 | Guest: safety, profile, starter-session workout, all in `localStorage`; next-set from shared `rules` + FR-31 guardrails in the browser; no coach API | ST-02 ✅, ST-08 ✅, ST-13 onboarding ✅, ST-14 today ✅, ST-17 ✅ | ST-23 (shared logic), ST-25 (guest store) |
| CR-1.8 | Plan, history, resume, model coach need sign-in; those screens offer "Sign in with email" | ST-14 ✅, ST-15 plan ✅, ST-19 history ✅, ST-20 ✅ | ST-25 |
| CR-1.9 | `POST /api/me/import` once on first sign-in, idempotent client ids, server profile fields win, then guest data cleared | ST-02 ✅, ST-07 sessions ✅ | ST-25 |
| CR-1.10 | One tap starts: camera + mic together, spoken checklist, auto 3-2-1 after checklist + 1 s start position | ST-16 workout-camera ✅, ST-17 ✅ | ST-26 |
| CR-1.11 | Set auto-ends: target reached, "stop"/"done", or 3 s without movement after ≥ 1 rep (not before the first rep) | ST-17 ✅, ST-10 (FR-23 engine) ✅ | ST-26 |
| CR-1.12 | Spoken post-set dialog: RPE → pain → recommendation (or pain stop) → another set / next exercise / finish; captions + buttons | ST-17 ✅ | ST-24 (state machine), ST-26 (wiring) |
| CR-1.13 | Fixed English grammar: numbers 1–10, effort words, yes/no, pain phrases, repeat/stop/skip/finish; one re-prompt; 2 × 8 s silence → wait for tap | ST-17 ✅ (`parseVoiceCommand`) | ST-24 |
| CR-1.14 | Voice input on by default, can be turned off; vendor note before first start; mic requested with camera on "Start workout" | ST-17 ✅, ST-20 ✅ | ST-26 |
| CR-1.15 | Summary bullets read aloud after the last set | ST-18 session-summary ✅ | ST-26 |
| CR-1.16 | One English message table for every spoken/shown dialog string | ST-17 ✅ | ST-24 |
| CR-1.17 | Online only: no service worker / offline reload; offline set queue (EC-8) stays | ST-17 ✅ (nothing built for offline reload) | none (audit only) |
| CR-1.18 | Home = pick an exercise and start (defaults editable); no plan, profile or login needed; safety notice kept | ST-13 onboarding ✅, ST-14 today ✅ | ST-25 |
| CR-1.19 | `REGISTRATION_MODE` defaults to `open` in every profile, incl. cloud; invite/closed stay available | ST-01 ✅, ST-11 deployment ✅ | ST-22 |

#### Conflicts with SPEC.md (the CR wins on each; the human confirmed the CR in chat 2026-12-08)
- **FR-1 / API-1 / API-2 / NFR-15 "Passwords hashed with scrypt" / AB-4:** email + password registration and login are
  replaced by email code or link (CR-1.2, CR-1.3). API-1 and API-2 become 404. AB-4 (password guessing) becomes code
  guessing: 5 wrong codes burn a code, 5 starts per email per hour (CR-1.1/1.2). Account ownership in FR-1 is unchanged.
- **NFR-15 / D-6 (tokens):** access tokens stay 1 h JWTs, but renewal moves from a Bearer-token refresh capped 12 h
  after login to a 90-day sliding `HttpOnly` cookie (CR-1.4). D-6's 12 h `authTime` cap is dropped. D-44's accepted
  risk "tokens are not revocable" is fixed for refresh tokens (revocable, hashed); access JWTs still live ≤ 1 h.
- **FR-43 / AC-14 / EC-11:** modes now apply when verify would create an account; the invite code is given at start
  and used (atomically) at verify. Status codes kept (400 INVITE_REQUIRED, 422 INVITE_INVALID, 403 REGISTRATION_CLOSED).
- **FR-49 / API-19:** `DELETE /api/me` takes `{ code }` (a fresh email code) instead of `{ password }` (CR-1.5).
- **UI-1:** `/login` becomes email → code; `/register` redirects to `/login` (one flow creates or signs in). New route
  `/login/link` for the email link. FR-37's screen count is unchanged (UI-1 still one screen).
- **UI-3 / UI-5 / FR-2:** guests can open Today and Workout without an account (CR-1.7); safety acceptance is still
  required first, kept in the browser for guests.
- **FR-26:** voice input off by default → **on** by default (CR-1.14); still optional, note still shown; the fixed
  command set grows to the CR-1.13 grammar.
- **MED-2:** the microphone is requested together with the camera on "Start workout", not on the voice toggle
  (CR-1.14). Still never recorded or uploaded; stopped with the camera.
- **FR-23 / FR-21:** a new auto-end (3 s without movement after ≥ 1 rep, CR-1.11) is added beside the existing ones;
  the 10 s out-of-frame confirmation stays. FR-29's RPE + pain answers are now also accepted by voice (same values).
- **FR-14:** calibration (2 s still) runs inside the spoken 3-2-1 after the 1 s start-position hold (CR-1.10, D-46).
- **NFR-6:** "after first load works offline" is dropped (CR-1.17); the set queue and EC-8 stay.

#### Retrofit now
None as separate retrofit steps: every item lands through the new slices below, which edit the built code they
touch and update the built cards' rows they supersede (listed per slice). Each slice keeps the whole suite green,
so the order is additive first, cut-over second.

#### New slices (build order, after ST-21; before the release steps in item 23)
24. [ST-22](stories/ST-22-auth-passwordless.md) · auth-passwordless · slice (API) · ST-01, ST-11 · 🔴
25. [ST-23](stories/ST-23-guest-coach-shared.md) · guest-coach-shared · slice (shared/) · ST-08 · 🟡
26. [ST-24](stories/ST-24-voice-dialog-core.md) · voice-dialog-core · slice (web, no UI) · ST-17 · 🟡
27. [ST-25](stories/ST-25-guest-mode-and-login-ui.md) · guest-mode-and-login-ui · ui-slice + API cut-over · ST-22, ST-23 · 🔴
28. [ST-26](stories/ST-26-voice-first-workout.md) · voice-first-workout · ui-slice · ST-24, ST-25 (port interface only) · 🔴
29. `/redteam` again (auth changed), then `/spec-audit`, `/docs`, `/release`.

- **ST-22 auth-passwordless** (CR-1.1, 1.2, 1.4, 1.5 API, 1.6, 1.3 data part). Additive only: register, login, the
  Bearer refresh and `DELETE /me { password }` keep working until ST-25 cuts over, so the built web app and every
  e2e spec stay green.
  - Files: `src/modules/auth/{email-routes,email-service,email-repo,refresh-service,refresh-repo,cookie}.ts`,
    `src/modules/auth/mailer/{index,console,smtp,resend,templates}.ts` (adapter; `buildApp({ mailer })` lets tests
    inject an outbox), `migrations/007_email_login.sql`, `docker-compose.yml` + `docker-compose.dev.yml` (Mailpit,
    loopback 1025/8025), `docker-compose.cloud.yml` + `.env.example` (`MAIL_TRANSPORT`, `MAIL_FROM`,
    `MAIL_SMTP_URL`, `MAIL_RESEND_API_KEY`, `PUBLIC_BASE_URL`, `REFRESH_TTL_DAYS=90`, `LOGIN_CODE_TTL_MIN=10`,
    `COOKIE_SECURE=auto`), `web/e2e/helpers/mailpit.ts` (reads the newest message for an address via Mailpit's HTTP
    API), `test/helpers/mail.ts` (in-process outbox), `docs/DEPLOY.md` (mail transport section).
  - Shared lines (main agent): `src/app.ts` (routes, cookie parsing), `src/config.ts` (mail, cookie, TTL vars and the
    startup refusal of `console` when `NODE_ENV=production`), `src/lib/errors.ts` (`CODE_INVALID`),
    `src/plugins/*` (pino redact: `code`, `token`, `cookie`, `set-cookie`).
  - Dependency: `nodemailer` for SMTP (D-46; `resend` uses plain `fetch`). Also `@fastify/cookie` (D-46).
  - Migration 007 (additive): new tables `email_login_codes` (id, email citext, code_hmac, link_token_hash UNIQUE,
    invite_code_hash NULL, attempts int DEFAULT 0 CHECK ≤ 5, expires_at, consumed_at NULL, created_at; index on
    (email, created_at DESC)) and `refresh_tokens` (id, user_id FK ON DELETE CASCADE, family_id uuid, token_hash
    UNIQUE, expires_at, rotated_at NULL, revoked_at NULL, created_at; indexes on user_id and family_id);
    `ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL` — relaxes a constraint only, every existing row and
    every old write stays valid, so it counts as additive-compatible (no data changes, no DROP COLUMN, no RENAME).
  - Tests: `test/auth-email.test.ts`, `test/auth-session.test.ts`, `test/mailer.test.ts` (rows on the card), plus an
    old-data test: a user created by the old register (with a password hash) signs in by email.
- **ST-23 guest-coach-shared** (CR-1.7 logic part). Move `rulesNextSet`, `rulesMessageFor`, `rulesSummary` and the
  FR-31 `clampRecommendation` (+ bounds, clamp rule ids) into `shared/coach/` as pure TypeScript (no Node, Fastify,
  DOM or React imports), plus `shared/coach/starter.ts` (the built-in guest starter session, D-46).
  `src/modules/coach/guardrails.ts` and `providers/rules.ts` become re-exports, so behaviour is unchanged and the
  existing coach tests pass untouched (`test/coach-guardrails.test.ts`, `test/coach-rules.test.ts`,
  `test/coach-next-set.test.ts`, `test/coach-summary.test.ts`). No migration. New tests: `test/shared-coach.test.ts`,
  `web/src/sharedCoach.test.ts` (the web build imports `@shared/coach`).
- **ST-24 voice-dialog-core** (CR-1.12 state machine, CR-1.13, CR-1.16). Framework-free TypeScript in
  `web/src/voice/` (`grammar.ts`, `dialog.ts`, `messages.en.ts`, `index.ts`): transcripts and timer ticks in, `say` /
  `show` / `listen` / `result` events out; no DOM, no React, no speech API. No migration. Tests:
  `web/src/voice/grammar.test.ts`, `web/src/voice/dialog.test.ts`, `web/src/voice/messages.test.ts`.
- **ST-25 guest-mode-and-login-ui** (CR-1.2/1.4/1.5 web, CR-1.3 cut-over, CR-1.7 store, CR-1.8, CR-1.9). The biggest
  slice: it removes the password paths and switches every consumer in one change.
  - API: `src/modules/import/**` (`POST /api/me/import`), `src/modules/sessions/**` (nullable `planId`/`week`/`sessionIndex` in responses), removal of `POST /api/auth/register`, `/api/auth/login`,
    the Bearer refresh and `DELETE /me { password }` from `src/modules/auth/**`; `test/helpers/auth.ts` `createUser`
    signs in by email through the test outbox; `test/auth.test.ts`, `test/edge-auth.test.ts`, `test/abuse.test.ts`,
    `test/security.test.ts`, `test/hardening.test.ts`, `test/edge-health.test.ts`, `test/edge-profile.test.ts`,
    `redteam/probes/*.mjs`, `load/seed.mjs` move to the email flow (expectations that change are listed in the reply).
  - Migration 008 (additive): `sessions.client_id uuid NULL`, `UNIQUE (user_id, client_id)`, `sessions.source text
    NOT NULL DEFAULT 'app' CHECK (source IN ('app','guest_import'))`, `set_logs.client_id uuid NULL`; `sessions.plan_id`,
    `week`, `session_index` DROP NOT NULL (guest sessions have no plan; relaxing only, existing rows unchanged) with a
    CHECK that the three are all set or all null.
  - Web: `web/src/hooks/**` (except `useWorkoutSettings.ts`), `web/src/api/{client,types}.ts`,
    `web/src/data/**` (new: `port.ts` the storage-agnostic workout data interface, `apiStore.ts`, `guestStore.ts`,
    `importGuest.ts`), `web/src/router.tsx`, `web/src/pages/{Login,LoginLink,Today,Plan,History,Settings,Onboarding}.tsx`
    + tests, `Register.tsx` removed (route redirects), `web/e2e/{auth,guest,settings,today,plan,history,onboarding}.spec.ts`,
    `web/e2e/helpers/auth.ts` (signs in by email via Mailpit).
  - Built cards it updates when it lands: ST-01 (rows .1–.4, .9–.11 rewritten to the email flow), ST-12, ST-20 (delete
    with code), ST-13, ST-14, ST-15, ST-19 (guest states).
- **ST-26 voice-first-workout** (CR-1.10, 1.11, 1.12 wiring, 1.14, 1.15). Wires ST-24's dialog into the Workout
  screen through `web/src/data/port.ts` (from ST-25's interface, written first by the coordinator).
  - Files: `web/src/pages/Workout.tsx` + test, `web/src/components/workout/**` (incl. `setEngine.ts` auto-start /
    auto-end, `VoiceInput.tsx`, `SetFeedback.tsx` as the on-screen fallback, new `DialogCaption.tsx`),
    `web/src/vision/voice.ts` (one recogniser, paused while speaking), `web/src/hooks/useWorkoutSettings.ts` (voice
    input default on), `web/src/pages/SessionSummary.tsx` (read aloud), `web/e2e/workout-flow.spec.ts`,
    `web/e2e/workout-camera.spec.ts`, `web/e2e/helpers/fakeSpeech.ts` (scripted `SpeechRecognition` /
    `speechSynthesis` init script).
  - Built cards it updates when it lands: ST-17 (row .6 mic on toggle → with camera), ST-16 (one getUserMedia with
    audio), ST-18 (read aloud).
  - No migration. Tests on the card (component, core and e2e with injected landmarks + fake speech).

#### Parallel plan
Migration numbers: 007 ST-22, 008 ST-25.

| wave | item | command | depends on | owns (writes) |
|---|---|---|---|---|
| CR-a | ST-22 auth-passwordless | slice | ST-01, ST-11 | `src/modules/auth/**` (additions), `src/modules/auth/mailer/**`, `migrations/007`, compose files, `.env.example`, `test/auth-email.test.ts`, `test/auth-session.test.ts`, `test/mailer.test.ts`, `test/helpers/mail.ts`, `web/e2e/helpers/mailpit.ts`, `docs/DEPLOY.md` |
| CR-a | ST-23 guest-coach-shared | slice | ST-08 | `shared/coach/**`, `src/modules/coach/{guardrails.ts,providers/rules.ts}` (re-exports), `test/shared-coach.test.ts`, `web/src/sharedCoach.test.ts` |
| CR-a | ST-24 voice-dialog-core | slice | ST-17 | `web/src/voice/**` |
| CR-b | ST-25 guest-mode-and-login-ui | ui-slice | ST-22, ST-23 | `src/modules/import/**`, `src/modules/sessions/**`, `src/modules/auth/**` (removals), `migrations/008`, `test/helpers/auth.ts` and the API tests listed above, `redteam/probes/*`, `load/seed.mjs`; web: `src/hooks/**` except `useWorkoutSettings.ts`, `src/api/**`, `src/data/**`, `src/router.tsx`, `src/pages/{Login,LoginLink,Register,Today,Plan,History,Settings,Onboarding}.tsx`, `e2e/helpers/auth.ts`, the e2e specs of those screens + `e2e/guest.spec.ts` |
| CR-b | ST-26 voice-first-workout | ui-slice | ST-24 (+ `web/src/data/port.ts` written before the wave) | `web/src/pages/{Workout,SessionSummary}.tsx`, `web/src/components/workout/**`, `web/src/vision/voice.ts`, `web/src/hooks/useWorkoutSettings.ts`, `web/e2e/workout-flow.spec.ts`, `web/e2e/workout-camera.spec.ts`, `web/e2e/helpers/fakeSpeech.ts` |

Wave CR-a items share no files: ST-22 is `src/modules/auth/` + infra, ST-23 is `shared/coach/` + two coach re-export
files, ST-24 is `web/src/voice/`. Main agent keeps `src/app.ts`, `src/config.ts`, `src/lib/errors.ts`,
`src/plugins/*`, `docs/PLAN.md`, `docs/DECISIONS.md`, `package.json`/lockfiles.
Wave CR-b: before it starts the coordinator writes `web/src/data/port.ts` (the `WorkoutDataPort` interface:
`getSession`, `logSet`, `nextSet`, `complete`, `summarise`) and `web/src/voice/index.ts` is already public from ST-24.
ST-25 owns hooks, auth, storage and every page except Workout and SessionSummary; ST-26 owns `pages/Workout.tsx`,
`pages/SessionSummary.tsx`, `components/workout/**`, `vision/voice.ts` and `hooks/useWorkoutSettings.ts`. The guest
workout e2e (`e2e/guest.spec.ts`) is ST-25's; ST-26's e2e runs signed in. After both land, the coordinator runs the
full suite once (both touched e2e helpers).

#### Checklist
- [ ] CR-1.1 email start: 202 same body, code + link, 10 min, single use, hashed, newest wins, limits — slice auth-passwordless — test test/auth-email.test.ts:sends one email with a code and a link and answers the same for any email
- [ ] CR-1.2 email verify: code or link, creates account, CODE_INVALID, 5 wrong burn, FR-43 modes — slice auth-passwordless — test test/auth-email.test.ts:signs in an existing user and creates a new one with the code
- [ ] CR-1.3 no passwords: register/login 404, password_hash nullable — slices auth-passwordless (data), guest-mode-and-login-ui (removal) — test test/auth.test.ts:returns 404 for the removed password routes
- [ ] CR-1.4 90-day sliding refresh cookie, rotation, hashed, family revocation, logout — slice auth-passwordless — test test/auth-session.test.ts:rotates the refresh cookie and revokes the family on reuse
- [ ] CR-1.5 DELETE /me { code }, revokes refresh tokens — slices auth-passwordless, guest-mode-and-login-ui (UI) — test test/auth-email.test.ts:deletes the account with a fresh email code
- [ ] CR-1.6 mail adapter console/smtp/resend, console refused in production — slice auth-passwordless — test test/mailer.test.ts:refuses the console transport in production
- [ ] CR-1.7 guest workout in the browser with shared rules + guardrails, no coach API — slices guest-coach-shared, guest-mode-and-login-ui — test web/e2e/guest.spec.ts:does a starter workout as a guest without any API call but config
- [ ] CR-1.8 plan, history, resume, model coach need sign-in; sign-in offer — slice guest-mode-and-login-ui — test web/src/pages/History.test.tsx:offers sign-in to a guest
- [ ] CR-1.9 one-time idempotent import on first sign-in, server wins, guest data cleared — slice guest-mode-and-login-ui — test test/import.test.ts:imports guest data once and keeps server profile fields
- [ ] CR-1.10 one tap: camera + mic, spoken checklist, auto 3-2-1 — slice voice-first-workout — test web/e2e/workout-flow.spec.ts:starts the set by itself after one tap
- [ ] CR-1.11 auto-end: target, "stop"/"done", 3 s still after ≥ 1 rep — slice voice-first-workout — test web/src/components/workout/setEngine.test.ts:ends the set after 3 s without movement only after a rep
- [ ] CR-1.12 spoken post-set dialog with captions and buttons — slices voice-dialog-core, voice-first-workout — test web/e2e/workout-flow.spec.ts:runs the post-set conversation by voice
- [ ] CR-1.13 fixed English grammar, one re-prompt, 2 × 8 s silence → tap — slice voice-dialog-core — test web/src/voice/grammar.test.ts:understands numbers, effort words and pain phrases
- [ ] CR-1.14 voice input on by default, note before first start, mic with camera — slice voice-first-workout — test web/src/components/workout/VoiceInput.test.tsx:is on by default and shows the vendor note before the first start
- [ ] CR-1.15 summary bullets read aloud — slice voice-first-workout — test web/src/pages/SessionSummary.test.tsx:reads the bullets aloud after the last set
- [ ] CR-1.16 one English message table — slice voice-dialog-core — test web/src/voice/messages.test.ts:takes every dialog string from the English table
- [ ] CR-1.18 pick an exercise and start, no plan/profile/login — slice guest-mode-and-login-ui — test web/e2e/guest.spec.ts:starts a chosen exercise from home without signing in
- [ ] CR-1.19 registration open by default in every profile — slice auth-passwordless — test test/deployment.test.ts:defaults registration to open in every profile
- [ ] CR-1.17 online only, no service worker; EC-8 queue kept — no slice (nothing to build) — test web/src/vision/pendingSets.test.ts:keeps offline sets and retries

### CR-2 Pulsewise name, public landing page, About / Privacy / Disclaimer / Credits

Source: docs/CHANGE-REQUESTS.md CR-2 (Ankur, 2026-12-08; he asked for the valid items to be built and the stale ones
dropped: "If those are stale or older ones, you can ignore those"). Every screen it touches is ✅ built (last commit
`3bc2789`); the items land as one new screen card, ST-27, built straight away. Decisions: D-48.

#### Item map
| Item | Rule (short) | Touches (state) | Slice |
|---|---|---|---|
| CR-2.1 | Name Pulsewise: APP_NAME default, shell, Login, titles, meta/OG tags, sign-in email, README, docs | ST-01/ST-22 config + mail ✅, ST-11 compose ✅, ST-12/ST-25 Login ✅, shell ✅ | ST-27 |
| CR-2.2 | Public landing at `/` for guests (adjusted: no login wall exists since CR-1.7; "Request an invite" dropped, CR-1.19); guest picker moves to `/start`; Continue for returning guests | ST-14/ST-25 Today ✅ | ST-27 |
| CR-2.3 | Public About, Privacy, Disclaimer, Credits; footer links; licence text file | new | ST-27 |
| CR-2.4 | Spec-audit re-run and Live proposal | — | **deferred**: Ankur's own review step |
| CR-2.5 | No-account demo | ST-25/ST-26 guest mode ✅ | **deferred (superseded)**: guest mode (CR-1.7, CR-1.18) already is it |

#### Conflicts with SPEC.md
- **FR-48:** the `APP_NAME` default changes from "Health" to "Pulsewise" (CR-2.1). SPEC.md itself is left as written.
- **UI-3:** a guest's Today moves from `/` to `/start`; `/` is the landing page for guests (CR-2.2). Signed-in users
  keep Today at `/`.

#### Retrofit now (done in this change)
1. Name: `src/config.ts`, compose files, `.env.example`, `web/src/brand.ts`, `web/index.html`; tests asserting the
   old name updated (test/auth.test.ts config default, router/Login tests, mailer/health test inputs).
2. Routes `/`, `/start`, `/about`, `/privacy`, `/disclaimer`, `/credits` with tab titles from route handles; guest
   "Today" links go to `/start` (nav, Login "Continue without signing in", Workout leave, Session summary back).
3. Shared safety text `web/src/content/safety.ts` (Onboarding + Disclaimer); footer in the shell and on sign-in.
4. Generated `public/licenses/third-party.txt`; landing image `web/src/assets/rep-counting.png` (from the e2e run).
5. e2e: new `public.spec.ts`; `guest.spec.ts`, `auth.spec.ts`, `settings.spec.ts` follow the landing page.

#### Checklist
- [x] CR-2.1 Pulsewise name everywhere — slice public-pages-and-name — test test/auth.test.ts:names the app Pulsewise by default in the sign-in email
- [x] CR-2.2 public landing page, Start a workout / Continue / Sign in — slice public-pages-and-name — test web/e2e/public.spec.ts:shows a new visitor what the app does, the privacy line and the way in, with no account call
- [x] CR-2.3 About, Privacy, Disclaimer, Credits without sign-in — slice public-pages-and-name — test web/e2e/public.spec.ts:opens without signing in and makes no call that needs an account
- [ ] CR-2.4 spec-audit re-run — deferred to Ankur (his review step)
- [ ] CR-2.5 no-account demo — deferred, superseded by guest mode — test web/e2e/guest.spec.ts:does a starter workout as a guest without any API call but config

### CR-4 Phones as extra camera angles

| Item | Status | Where |
|---|---|---|
| CR-4.1 – CR-4.7 | built in one step (new module, no change to built endpoints) | ST-28 |

Trap list: phone and computer clocks differ (`PhoneClock`); a leading phone that goes silent must still pause the set; frames
must never be logged; the proxy in front must allow WebSockets (docs/DEPLOY.md §3).

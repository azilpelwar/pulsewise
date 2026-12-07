# ST-01 · auth · slice
Status: done
Spec ids: FR-1, FR-43, API-1, API-2, DM-1, DM-7, AB-3, AB-4, AB-5, AC-14, NFR-15, EC-11
Goal: As a visitor I can register (subject to the registration mode) and log in, so that my data is mine.
Depends on: —
Risk: 🔴 auth, invite codes, concurrency — tokens and codes users present
Capabilities: api, db

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-01.1 | Given open mode, when POST /api/auth/register with a valid email and 8-char password, then 201 with token and user {id,email,createdAt}, email lower-cased | SPEC.md:366 | test/auth.test.ts › registers a user in open mode |
| ST-01.2 | Given an existing email in any case, when register, then 409 EMAIL_TAKEN | SPEC.md:128 | test/auth.test.ts › rejects a duplicate email case-insensitively |
| ST-01.3 | Given a 7-char or 129-char password or bad email, when register, then 400 VALIDATION_ERROR | SPEC.md:128 | test/auth.test.ts › rejects invalid registration input |
| ST-01.4 | Given a user, when login with right and wrong credentials, then 200 token / 401 INVALID_CREDENTIALS with identical message for unknown email | SPEC.md:367 | test/auth.test.ts › logs in and hides which credential was wrong |
| ST-01.5 | Given invite mode, when register with no code / unknown / expired / used-up code, then 400 INVITE_REQUIRED / 422 INVITE_INVALID ×3; a valid code works and uses increases by 1 | SPEC.md:643 | test/auth.test.ts › enforces invite codes in invite mode |
| ST-01.6 | Given closed mode, when register, then 403 REGISTRATION_CLOSED, and login still works | SPEC.md:643 | test/auth.test.ts › rejects registration but allows login in closed mode |
| ST-01.7 | Given a 1-use code, when 20 registrations race with it, then exactly one 201 | SPEC.md:579 | test/auth.test.ts › redeems a single-use invite exactly once under concurrency |
| ST-01.8 | Given the admin script, when run with --uses 2 --days 3, then it prints a 32-character base32 code once and stores only its sha256 with max_uses 2 and expiry in 3 days | SPEC.md:331 | test/invite-script.test.ts › creates a hashed invite code with uses and expiry |
| ST-01.9 | Given 5 registrations from one IP in an hour, when a 6th, then 429 RATE_LIMITED with retryAfterSeconds | SPEC.md:595 | test/auth.test.ts › limits registrations per IP |
| ST-01.10 | Given 10 login attempts for one email from many IPs in 15 min, when an 11th, then 429; separately 10 attempts from one IP across many emails, then 429 | SPEC.md:596 | test/auth.test.ts › limits login attempts per email and IP |
| ST-01.11 | Given a token, when POST /api/auth/refresh, then 200 new token with exp 1 h and same authTime; expired token, authTime older than 12 h, or a deleted user → 401 | SPEC.md:564 | test/auth.test.ts › refreshes a valid token and rejects an expired one |

## Interfaces
- Endpoints: POST /api/auth/register, /api/auth/login, /api/auth/refresh, GET /api/config (docs/API.md §Public)
- Exports: `authenticate` preHandler (plugins/auth), `hashPassword`, `verifyPassword`, `checkRateLimit(key, limit, windowSec)` (src/lib/rate-limit.ts, used by ST-05)
- Errors: EMAIL_TAKEN, INVALID_CREDENTIALS, INVITE_REQUIRED, INVITE_INVALID, REGISTRATION_CLOSED, RATE_LIMITED

## Data
- migrations/002_users_invites.sql: users, invite_codes, rate_limit_counters

## Files
- Writes (also touched, additive): src/db/pool.ts (createPool, Queryable), src/server.ts, src/routes/config.ts, scripts-app/invite-create.ts, test/rate-limit.test.ts, tsconfig.json, package.json, .env.example, docker-compose.yml
- Writes: src/modules/auth/**, src/lib/rate-limit.ts, scripts-app/invite-create.ts (npm run invite:create), test/auth.test.ts, test/invite-script.test.ts, migrations/002_users_invites.sql
- Shared lines: src/app.ts (routes), src/lib/errors.ts, src/config.ts (REGISTRATION_MODE, JWT_SECRET, APP_NAME), src/plugins/auth.ts
- @covers: auth

## Out of scope
- Password reset, email verification.

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

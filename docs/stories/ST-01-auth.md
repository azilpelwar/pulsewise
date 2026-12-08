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
| ST-01.1 | Superseded by CR-1 (D-46): open-mode sign-up is POST /api/auth/email/start + verify, created:true, email lower-cased (ST-22.6); register is 404 (ST-25.1) | SPEC.md:366 | test/auth-email.test.ts › signs in an existing user and creates a new one with the code |
| ST-01.2 | Superseded by CR-1 (D-46): an existing email in any case signs into the same account, created:false; 409 cannot happen | SPEC.md:128 | test/abuse.test.ts › email is normalised: case and surrounding spaces count as the same account and the same email limit |
| ST-01.3 | Superseded by CR-1 (D-46): no password; invalid email or code input on start/verify is 400 VALIDATION_ERROR (ST-22.3/.8) | SPEC.md:128 | test/auth-email.test.ts › expires codes after 10 minutes and accepts each once |
| ST-01.4 | Superseded by CR-1 (D-46): login is 404; start answers known and unknown email identically (ST-22.1) | SPEC.md:367 | test/auth.test.ts › returns 404 for the removed password routes |
| ST-01.5 | Superseded by CR-1 (D-46): invite mode applies when verify would create an account (ST-22.9) | SPEC.md:643 | test/auth-email.test.ts › applies invite mode when verify would create an account |
| ST-01.6 | Superseded by CR-1 (D-46): closed mode refuses new accounts and still signs in existing ones (ST-22.10) | SPEC.md:643 | test/auth-email.test.ts › refuses new accounts but signs in existing users in closed mode |
| ST-01.7 | Superseded by CR-1 (D-46): a 1-use invite under 20 parallel verifies creates exactly one account (ST-22.11) | SPEC.md:579 | test/auth-email.test.ts › redeems a single-use invite exactly once under concurrency |
| ST-01.8 | Given the admin script, when run with --uses 2 --days 3, then it prints a 32-character base32 code once and stores only its sha256 with max_uses 2 and expiry in 3 days | SPEC.md:331 | test/invite-script.test.ts › creates a hashed invite code with uses and expiry |
| ST-01.9 | Superseded by CR-1 (D-46): sign-up limit is the email start limit, 20 per IP and 5 per email per hour (ST-22.5) | SPEC.md:595 | test/auth-email.test.ts › limits starts per email and per IP |
| ST-01.10 | Superseded by CR-1 (D-46): per-email wrong-code cap 10/day and per-IP verify 30/15 min | SPEC.md:596 | test/abuse.test.ts › per email: after 10 wrong codes the 11th attempt is 429 even from fresh IPs and with the right code |
| ST-01.11 | Superseded by CR-1 (D-46): refresh uses the HttpOnly cookie with a 1 h access token and 90-day sliding expiry (ST-22.13) | SPEC.md:564 | test/auth-session.test.ts › slides the 90-day expiry on every refresh |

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
- Changed by CR-1: email code/link sign-in and cookie refresh added by ST-22; register, login, the Bearer refresh and password delete removed by ST-25, which rewrites rows .1–.4 and .9–.11.
- Password reset, email verification.

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

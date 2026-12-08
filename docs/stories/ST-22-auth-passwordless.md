# ST-22 · auth-passwordless · slice
Status: done
Spec ids: CR-1.19, CR-1.1, CR-1.2, CR-1.3, CR-1.4, CR-1.5, CR-1.6; affects FR-1, FR-43, FR-49, API-19, NFR-15, AB-3, AB-4, AB-5, EC-11, AC-14
Goal: As a visitor I sign in with a code or link sent to my email and stay signed in on this browser for 90 days, without any password.
Depends on: ST-01, ST-11
Risk: 🔴 auth, codes users present, token rotation and revocation, concurrency (invite redemption), new migration
Capabilities: api, db

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-22.1 | Given an email with and one without an account, when POST /api/auth/email/start, then both get 202 with the identical body and exactly one email each holding a 6-digit code and a sign-in link | docs/CHANGE-REQUESTS.md:37 | test/auth-email.test.ts › sends one email with a code and a link and answers the same for any email |
| ST-22.2 | Given a start, then the database holds only an HMAC of the code and a sha256 of the link token, never the plain values | docs/CHANGE-REQUESTS.md:39 | test/auth-email.test.ts › stores only hashes of the code and the link token |
| ST-22.3 | Given a code, when verified after 10 minutes (injected clock) or a second time, then 401 CODE_INVALID | docs/CHANGE-REQUESTS.md:39 | test/auth-email.test.ts › expires codes after 10 minutes and accepts each once |
| ST-22.4 | Given two starts for one email, when the first code is verified, then 401 CODE_INVALID and the second works | docs/CHANGE-REQUESTS.md:39 | test/auth-email.test.ts › invalidates the previous code on a new start |
| ST-22.5 | Given 5 starts for one email in an hour (from many IPs), when a 6th, then 429 RATE_LIMITED with retryAfterSeconds; separately 20 starts from one IP across emails, then the 21st is 429 | docs/CHANGE-REQUESTS.md:40 | test/auth-email.test.ts › limits starts per email and per IP |
| ST-22.6 | Given an existing user, when POST /api/auth/email/verify with the right code, then 200 { token, user, created: false } and a refresh cookie; given a new email in open mode, then 200 with created: true and the account exists | docs/CHANGE-REQUESTS.md:41 | test/auth-email.test.ts › signs in an existing user and creates a new one with the code |
| ST-22.7 | Given the link token from the email, when verify { token }, then the same sign-in as with the code, and the code from that email no longer works | docs/CHANGE-REQUESTS.md:41 | test/auth-email.test.ts › signs in with the link token |
| ST-22.8 | Given a code, when 5 wrong codes are sent, then each is 401 CODE_INVALID and the right code is refused afterwards | docs/CHANGE-REQUESTS.md:42 | test/auth-email.test.ts › burns the code after five wrong attempts |
| ST-22.9 | Given invite mode, when a new email verifies with no invite / an unknown, expired or used-up invite given at start, then 400 INVITE_REQUIRED / 422 INVITE_INVALID; with a valid invite the account is created and uses rise by 1; an existing user needs no invite | docs/CHANGE-REQUESTS.md:42 | test/auth-email.test.ts › applies invite mode when verify would create an account |
| ST-22.10 | Given closed mode, when a new email verifies, then 403 REGISTRATION_CLOSED; an existing user still signs in | docs/CHANGE-REQUESTS.md:43 | test/auth-email.test.ts › refuses new accounts but signs in existing users in closed mode |
| ST-22.11 | Given a 1-use invite and 20 different emails verifying at once, then exactly one account is created | docs/CHANGE-REQUESTS.md:42 | test/auth-email.test.ts › redeems a single-use invite exactly once under concurrency |
| ST-22.12 | Given a verify, then Set-Cookie has HttpOnly, SameSite=Strict, Path=/api/auth, Max-Age 7776000, and Secure only for https requests (COOKIE_SECURE=auto) | docs/CHANGE-REQUESTS.md:47 | test/auth-session.test.ts › sets the refresh cookie with the required attributes |
| ST-22.13 | Given the cookie, when POST /api/auth/refresh, then 200 { token, user } with a JWT exp − iat = 3600, a new cookie, and the stored row's expiry moved to now + 90 days (sliding, injected clock: day 89 works, day 91 without a refresh is 401) | docs/CHANGE-REQUESTS.md:48 | test/auth-session.test.ts › slides the 90-day expiry on every refresh |
| ST-22.14 | Given a rotated refresh token, when it is reused more than 10 s after rotation, then 401 and every token of that login (family) is revoked, including the newest; a reuse within 10 s is 401 without revoking | docs/CHANGE-REQUESTS.md:51 | test/auth-session.test.ts › rotates the refresh cookie and revokes the family on reuse |
| ST-22.15 | Given the refresh_tokens table after sign-ins, then it holds only sha256 hashes | docs/CHANGE-REQUESTS.md:50 | test/auth-session.test.ts › stores refresh tokens hashed |
| ST-22.16 | Given a signed-in browser, when POST /api/auth/logout, then 204, the cookie is cleared, and a refresh with the old cookie is 401 | docs/CHANGE-REQUESTS.md:50 | test/auth-session.test.ts › logs out by revoking the refresh token |
| ST-22.17 | Given a signed-in user, when DELETE /api/me { code } with a fresh code from email/start, then 204, all rows and refresh tokens gone; a wrong code is 401 CODE_INVALID and the account stays; no body is 400 | docs/CHANGE-REQUESTS.md:52 | test/auth-email.test.ts › deletes the account with a fresh email code |
| ST-22.18 | Given MAIL_TRANSPORT=console, then the link and code are logged at info level once; given NODE_ENV=production with console, then the app refuses to start | docs/CHANGE-REQUESTS.md:54 | test/mailer.test.ts › refuses the console transport in production |
| ST-22.19 | Given MAIL_TRANSPORT=resend with a stub server, then one HTTPS POST with the Bearer key and the message; given smtp, then the message reaches the SMTP server (Mailpit in the dev compose) | docs/CHANGE-REQUESTS.md:55 | test/mailer.test.ts › sends through the resend and smtp transports |
| ST-22.20 | Given a request with a forged Host header, then the emailed link starts with PUBLIC_BASE_URL | docs/CHANGE-REQUESTS.md:41 | test/auth-email.test.ts › builds the link from PUBLIC_BASE_URL only |
| ST-22.21 | Given a user created by the old register (with a password hash), when they verify by email, then they sign in as the same user id; new accounts store password_hash NULL | docs/CHANGE-REQUESTS.md:45 | test/auth-email.test.ts › signs in a password-era user by email |
| ST-22.23 | Given each deployment profile's example config and no REGISTRATION_MODE set, then registration is open; invite and closed still work when set | docs/CHANGE-REQUESTS.md:103 | test/deployment.test.ts › defaults registration to open in every profile |
| ST-22.22 | Given a full start/verify/refresh run, then the app log holds no code, link token, JWT or cookie value (console transport line excepted) | docs/CHANGE-REQUESTS.md:54 | test/auth-email.test.ts › keeps codes and tokens out of the logs |

## Interfaces
- Endpoints [CR-1]: POST /api/auth/email/start, POST /api/auth/email/verify, POST /api/auth/refresh (cookie; Bearer kept until ST-25), POST /api/auth/logout, DELETE /api/me { code } (password kept until ST-25) — docs/API.md §Public
- Exports: `Mailer { send(msg): Promise<void> }` (src/modules/auth/mailer/index.ts), `issueLoginCode(client, email, invite?)`, `consumeLoginCode(client, email, code)` (used by DELETE /me), `revokeAllRefreshTokens(client, userId)`
- Errors: CODE_INVALID (401); RATE_LIMITED, INVITE_REQUIRED, INVITE_INVALID, REGISTRATION_CLOSED reused
- Jobs / model calls / media: outbound email only (adapter); no jobs

## Data
- migrations/007_email_login.sql: `email_login_codes`, `refresh_tokens` (new tables), `users.password_hash DROP NOT NULL` (relaxing only, additive-compatible)

## Files
- Writes: src/modules/auth/{email-routes,email-service,email-repo,refresh-service,refresh-repo,cookie}.ts, src/modules/auth/mailer/**, migrations/007_email_login.sql, test/auth-email.test.ts, test/auth-session.test.ts, test/mailer.test.ts, test/helpers/mail.ts, web/e2e/helpers/mailpit.ts, docker-compose.yml, docker-compose.dev.yml, docker-compose.cloud.yml, .env.example, docs/DEPLOY.md
- Shared lines: src/app.ts (routes, @fastify/cookie), src/config.ts (MAIL_*, PUBLIC_BASE_URL, REFRESH_TTL_DAYS, LOGIN_CODE_TTL_MIN, COOKIE_SECURE), src/lib/errors.ts (CODE_INVALID), src/plugins/* (redact), package.json (nodemailer, @fastify/cookie)
- @covers: auth

## Out of scope
- Removing register, login, the Bearer refresh and the password delete (ST-25 cut-over, so the built UI keeps working).
- Any web change (ST-25). Choosing and configuring the production mail account (the human, docs/DEPLOY.md).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows CR-1.1, 1.2, 1.4, 1.5, 1.6 updated honestly; Mailpit shows a real email from `docker compose up`.

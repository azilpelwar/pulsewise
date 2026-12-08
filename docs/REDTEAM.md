# Red team report

## Run 1 (mid-way, 2026-12-07)

- **Attacker:** fresh-context subagent (Claude Opus 5.5) given only the sandbox from `./scripts/attack-sandbox.sh prepare`
  (spec, attack rules, target note). The `claude` CLI is not signed in here, so `attack-sandbox.sh start` was not used.
  Its findings cite only spec lines and HTTP behaviour: no sign of contamination.
- **Target env:** `docker compose -p pwrt up -d` with repo defaults: `REGISTRATION_MODE=open`, `COACH_PROVIDERS=rules`,
  `RATE_LIMIT_MAX=300`, access token 3600 s (no short timers: TTL boundaries out of scope this run).
- **Fresh boot:** images built in 28 s (cached deps), health `{"status":"ok"}` 10 s after `up`, no warnings or errors in
  the app log. `restart app`: back in 2 s, a user registered before the restart logs in after it.
- **Invariants (SQL on the attacked DB):** duplicate set logs 0, users with more than one active plan 0, negative
  coach usage 0, invites over `max_uses` 0.
- **Log scan:** every value in `redteam/findings/sent-secrets.txt` and any JWT: 0 hits in `docker compose logs app`.
- **Result:** 0 FAIL, 3 RISK. Rerun on a fresh DB (`make redteam`): 46 PASS, 2 SKIP (limit probes, run manually by the
  attacker), 1 FAIL `summary bullets 3-5 & source` = 429: the shared probe user had used its 5-per-minute coach quota
  in the earlier areas. Rerun of the conformance area alone a minute later: 24/24 PASS. Not a product failure; the
  probe is left as written.

| probe | expected (SPEC line) | before | after |
|---|---|---|---|
| RISK empty JSON body on no-body POST (`/coach/plan`, `/coach/summary`) | 201 as without the header (FR-28, SPEC.md:258) | 400 VALIDATION_ERROR | 201 (D-43, test/plans.test.ts) |
| RISK rules next-set flagged `clamped:true` for an in-step answer | SPEC.md:458 example 1: increase allowed, `clamped` false | `clamped:true, max_step_reps` when the logged target differed from the plan target | coach gets the server reference target; `clamped:false` (D-43, test/coach-next-set.test.ts) |
| RISK `?limit=101` | "max 100" (api-contract) | 400 VALIDATION_ERROR | accepted: 400 kept (D-43) |

**Skipped / not testable from outside:** provider failover and the global budget (only `rules` configured), invite flow
(`REGISTRATION_MODE=open`), camera, pose, voice and FPS (browser-only), TTL boundaries past 1 h, stored XSS in the
rendered DOM (no browser for the attacker; React renders text only and no `dangerouslySetInnerHTML` exists).

**Load:** `make load` ran on an isolated stack but `load/smoke.js` is still the harness template (it calls `/health`
without the `/api` prefix), so its numbers are meaningless. Adapting it is the `/load-test` step (S27).

## Run 2 (final, 2026-12-07)

- Fresh build of commit f2e06b1, `docker compose -p pwrt up -d`: health in 11 s, no warnings or errors in the app log.
  Same target env and attacker setup as run 1 (fresh-context Opus subagent on the prepared sandbox).
- The attacker added `features.mjs` (prompt injection through every free-text field on next-set and summary; no
  media or upload routes) and `time.mjs` (client timestamps rejected; TTL boundaries SKIP: default timers).
- **Result: 0 FAIL, 3 RISK, 14 SKIP.** The 3 RISK rows are carried from run 1 without a re-test (its register window
  was used up): two are fixed and covered by tests (`test/plans.test.ts` empty JSON body → 201,
  `test/coach-next-set.test.ts` rules answer inside the step → `clamped:false`), the third (`limit>100 → 400`) is
  accepted (D-43). Most SKIPs are the AB-3/AB-4 limits doing their job: the attacker's own IP hit 429 on register
  (`retryAfterSeconds` ≈ 1700) and could not create fresh users for the rest of the window.
- Log scan: 0 of the sent secrets and 0 JWTs in the app log. Invariants (`load/verify.sql`, 9 checks): 0 rows.
- Prompt injection: free-text fields were ignored, outputs stayed in the rules shape and bounds, nothing echoed.

**Still not testable from outside:** hosted-provider chain and global budget, invite flow, camera/pose/voice, token
expiry boundaries.

## Run 3: CR-1 delta (2026-12-08)

- **Not isolated.** The CR-1 probes (`redteam/probes/cr1.mjs`, area `cr1`) were written by the coordinating agent
  from docs/CHANGE-REQUESTS.md and D-46, not by a fresh attacker session, so they share the builder's reading of
  CR-1. A fresh attacker run (`./scripts/attack-sandbox.sh start change-requests`) is still to do before `/release`.
- **Target:** working tree on top of `a2d5716` (CR-1 uncommitted), images built by hand (`pwrt-app`, `pwrt-web`,
  sandbox CA as build secret), `docker compose -p pwrt` from a standalone file in /tmp (same services and env as
  `docker-compose.yml`; Mailpit UI on 127.0.0.1:18025 because :8025 is taken by the dev Mailpit; db on 55433).
  Env as `docker-compose.yml` (`REGISTRATION_MODE=open`, `MAIL_TRANSPORT=smtp` to the stack's Mailpit,
  `COACH_PROVIDERS=rules`, `TRUST_PROXY_HOPS=1`, `COOKIE_SECURE=auto`) plus, per pass:
  - pass 1 (all areas): `EMAIL_START_IP_LIMIT_PER_HOUR=1000 EMAIL_VERIFY_IP_LIMIT_PER_15MIN=1000` (one IP signs in
    ~35 times); `MAILPIT_URL=http://127.0.0.1:18025 ./redteam/run.sh`
  - pass 2a (fresh DB, default limits, `LOGIN_CODE_TTL_MIN=1`): `RUN_LIMIT_PROBES=1 ./redteam/run.sh abuse`
  - pass 2b (fresh DB, default limits, `LOGIN_CODE_TTL_MIN=1`): `RUN_LIMIT_PROBES=1 RUN_TTL_PROBES=1 ./redteam/run.sh cr1`
- **Fresh boot:** `down -v` then `up -d --no-build`: `/api/healthz` exactly `{"status":"ok"}` after 10 s, no
  warn/error lines in the app log. `restart app`: back in 1.3 s; a refresh cookie issued before the restart still
  refreshes (200) and the profile written before it reads back.
- **Log scan** (`docker compose logs app`, 483 lines after pass 1): every sign-in code and link token Mailpit
  received (34 emails) 0 hits, JWTs 0, `pw_refresh=` values 0, warn/error lines 0.
- **Result:** pass 1 101 PASS, 1 FAIL, 7 SKIP (`cr1`: 42/42 PASS); pass 2a 6/6 PASS; pass 2b 3/3 PASS.
  The one FAIL is a probe-order artefact, not a defect: `time` › "client-supplied timestamps not trusted" sends
  `POST /sessions` with the shared user's first plan after `concurrency` regenerated that plan, so the app answers
  422 `PLAN_NOT_ACTIVE` (EC-14, SPEC.md:584) before looking at the timestamps; reproduced by hand (regenerate, then
  POST with the old plan id → 422 PLAN_NOT_ACTIVE), and the `time` area alone passes (201, server `startedAt`,
  `completedAt` null). The probe is left as written. **No defect found; no app change.**

| probe (area `cr1` unless noted) | expected (CR / D line) | result |
|---|---|---|
| start: known vs unknown email | 202, identical body (CR-1.1, docs/CHANGE-REQUESTS.md:37) | PASS 202 `{"sent":true}` both |
| start: sign-in timing oracle (`security`) | known/unknown within 5× (CR-1.1:37) | PASS |
| start: invalid email, email > 254 chars | 400 VALIDATION_ERROR (CR-1.1:37, FR-1) | PASS |
| start: 5 per email per hour | 202 ×5, 6th 429 (CR-1.1:37) | PASS |
| start: per-email limit on the normalised email (case, spaces) | 6th variant 429 (CR-1.1:37) | PASS |
| start: 20 per IP per hour (`abuse` AB-3, pass 2a) | 429 by ~20 (CR-1.1:37) | PASS 429 at #18 (2 starts used by setup) |
| start: per-IP limit with spoofed `X-Forwarded-For` via :8080 (pass 2b) | still 429 by ~20 (CR-1.1:37) | PASS 429 at #20 |
| newest code wins; code single use | old code 401 CODE_INVALID, newest 200, reuse 401 (CR-1.1:37) | PASS |
| code expiry (pass 2b, TTL 1 min) | 401 CODE_INVALID after 62 s (CR-1.1:37) | PASS |
| 5 wrong codes burn the code | 401 ×5, right code then 401 (CR-1.2:41) | PASS |
| per-email daily cap on wrong codes | 10 wrong in 24 h → 429, also for a fresh right code (D-46) | PASS `401,401,401,401,429`, fresh right code 429 RATE_LIMITED |
| verify per IP (code guessing across emails, pass 2b) | 429 by ~30 per 15 min (D-46) | PASS 429 at #30 |
| link token single use; its code dead too; forged token | 200 created:true, then 401; code 401; forged 401 (CR-1.1:37) | PASS |
| `{email, code, token}` together | 400 (CR-1.2:41) | PASS |
| cookie flags on plain-HTTP localhost | `pw_refresh; Max-Age=7776000; Path=/api/auth; HttpOnly; SameSite=Strict`, no Secure (CR-1.4:47) | PASS |
| cookie Secure behind HTTPS proxy (`X-Forwarded-Proto: https`) | Secure (CR-1.4:47) | PASS |
| refresh token not in the verify body; access JWT ≤ 1 h | (CR-1.4:47) | PASS, exp − iat 3600 s |
| CSRF: refresh with text/plain, form-urlencoded, no content type; logout with text/plain | 400, no new cookie (D-46) | PASS 400/400/400, 400 |
| refresh with Bearer only / forged cookie / no cookie (`conformance`) | 401 (CR-1.4:47) | PASS |
| rotation c1 → c2 → c3 | 200, new cookie and token each time (CR-1.4:47) | PASS |
| replay of rotated c1 within 10 s | 401, family kept (D-46 grace) | PASS 401 |
| replay of c1 after 11.5 s | 401 and newest c3 401 (family revoked) (CR-1.4:47) | PASS |
| logout | 204, cookie cleared, refresh then 401 (CR-1.4:47) | PASS |
| POST /auth/register, /auth/login (`cr1`, `abuse`, `conformance`) | 404 (CR-1.3:45) | PASS |
| import without token | 401 (CR-1.9:65) | PASS |
| import mass assignment (`id`, `userId`, `planId`, `source`, `week` in session and top level) | stripped: new id owned by importer, planId null, A untouched (CR-1.9:65) | PASS |
| import: B sends A's client id | separate session for B, A's unchanged, B reading A's 404 (CR-1.9:65) | PASS |
| import replay | same server id, `imported:false` (CR-1.9:65) | PASS |
| import body 268 288 B / 268 289 B | 200 / 413 PAYLOAD_TOO_LARGE (D-46) | PASS |
| import 6 sessions in one call; set not in the session's blocks | 400 / 400 (CR-1.9:65) | PASS |
| import lifetime cap | 10 × 5 → 200, 51st → 422 IMPORT_LIMIT_REACHED, replay of a done batch 200, total 50 (D-46) | PASS |
| DELETE /me `{password}` / `{code:"000000"}` without start / no token / `{token}` | 400 / 401 CODE_INVALID / 401 / 400 (CR-1.5:52) | PASS |
| DELETE /me with another account's fresh code | 401 (CR-1.5:52) | PASS |
| DELETE /me with own fresh code | 204, access token then 401, refresh cookie 401 (CR-1.5:52) | PASS |

**UI on the same stack** (Playwright script against :8080, production build, fake camera and mic, speech APIs
stubbed so nothing reaches a vendor): guest home → "Pick an exercise" (squat defaults 3 × 8) → safety notice →
Workout; voice switch on, vendor note shown; "Start workout" makes one `getUserMedia({audio:true, video:{…}})`;
real Pose Landmarker "ready (GPU)"; spoken "Bodyweight squat, set 1 of 3. Get into position." then checklist
items; the guest made no API call but `POST /api/auth/refresh` (401). With `getUserMedia` refusing audio the app
retries video only and shows the "microphone is blocked" caption message. Sign-in by emailed code with 6 guest
sessions in the browser → import batches `[5, 1]`, guest key cleared, History 6 rows, reload stays signed in with
no extra import, cookie `HttpOnly`/`Strict`/`/api/auth`, no JWT in local or session storage; sign-out clears the
cookie. Emailed link `/login/link#token=…` signs a fresh browser in.

**Skipped / not testable here:** real microphone recognition and real speech output (the voice dialog was not
heard or answered by a person), the auto 3-2-1 and auto-end on a real person (no fixture landmarks in the
production build), production email (Resend/SMTP account: human's step), `REGISTRATION_MODE=invite|closed` on the
stack (API tests only), refresh-token 90-day expiry (not shortenable below 1 day), per-family refresh limit 60/h.

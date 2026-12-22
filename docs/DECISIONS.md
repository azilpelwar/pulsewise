# Decisions

Every interpretation of SPEC.md made while planning and building. Auto-mode calls with options and confidence are
also in `docs/auto/AUTO-DECISIONS.md`.

## Suspicious spec content
None found. `./scripts/spec-scan.sh SPEC.md`: 20 hits, all benign (product URLs, the CSP text, `make eval` and
command names in acceptance criteria).

## D-1 Capabilities
Context: SPEC.md §1 follows the template. Decision: copied as is into `harness.env`: `CAP_UI=yes` (§7, nine screens),
`CAP_API=yes` (§6), `CAP_DB=postgres` (§12), `CAP_AUTH=password` (FR-1), `CAP_LLM=yes` (§8, coach), `CAP_MEDIA='camera
microphone'` (§9 MED-1, MED-2), `CAP_ML=browser` (§8b ML-1), `CAP_JOBS=no`, `CAP_REALTIME=no`. Rules switched on:
`ui.md`, `design-system.md`, `llm.md`, `media.md`, `evals.md`, `abuse.md`.

## D-2 Runtime profile
`APP_PORT=3000`, `WEB_PORT=8080`, `BOOT_TIMEOUT=180` (SPEC.md §16). `HEALTH_PATH=/api/healthz`, `HEALTH_BODY={"status":"ok"}`
(API-17, §16): FR-46's `/api/health` carries a version and live coach data, so it cannot be an exact-body check.
`SPEC_ID_PATTERN` from SPEC.md §0.

## D-3 Repository layout for the shared catalogue (FR-41)
`shared/exercises/` holds one TS module per exercise plus `index.ts`. The API imports it with a relative path
(`../../shared/exercises`, compiled by the root `tsconfig` with `rootDir: "."`). `web/` imports it through the Vite
and TS alias `@shared`. The web Docker build uses the repo root as context. AC-19 compares `GET /api/exercises`
with the catalogue bundled in the web build (both serialise the same module).

## D-4 `/api` prefix in the API itself
FR-48 and §6 say every route is under `/api` in every deployed profile. The API registers all routes under the
`/api` prefix, and nginx proxies `/api/` to it unchanged. Dev (Vite proxy), e2e and fresh-clone all use the same paths,
so no profile rewrites paths.

## D-5 Error codes and statuses not fixed by v1
Added in SPEC.md v2 (`assumed` tags) and docs/API.md: `INVITE_REQUIRED` 400, `INVITE_INVALID` 422 (one message for
unknown, expired, used-up), `REGISTRATION_CLOSED` 403, `SAFETY_NOT_ACCEPTED` 422, `CLEARANCE_REQUIRED` 422,
`PROFILE_REQUIRED` 422, `NO_ACTIVE_PLAN` 404, `SET_EXISTS` 409, `SESSION_COMPLETED` 422, `EXERCISE_STOPPED` 422,
`PLAN_NOT_ACTIVE` 422, `NO_SETS` 422, `PAYLOAD_TOO_LARGE` 413.

## D-6 Token lifetime
SPEC.md v2 first proposed 7-day tokens; `harness/rules/security.md` requires `exp` ≤ 1 h. Decision: 1 h tokens plus
`POST /api/auth/refresh` (valid token → new token), called by the web app every 30 min and before a workout.
Tokens carry `authTime`; refresh is refused 12 h after it and when the user no longer exists. NFR-15 updated. Trade-off: a stolen token lives ≤ 1 h but can be refreshed while valid; no server-side revocation in v1.

## D-7 Template plans and the `source` field (FR-28)
When a model provider answers, `source` is that provider's name. Whenever the plan comes from the built-in template
(every model failed or was invalid twice, or the chain is only `rules`), `source` is `"template"` (FR-28; `rules` is
"no model at all"). Next-set and summary keep `source: "rules"` when rules answers. UI badge: `template` →
"Template", anything else → "Coach model".

## D-8 Next-set clamping reference values (FR-31)
- "Between consecutive sets": the reference is the previous set's target (the target the user just attempted).
- ±20% "rounded, minimum change 1": max step = max(1, round(0.2 × previous target)). Example: 10 → 8..12; 3 → 2..4
  then bounds → 3..4.
- Increase allowed only if RPE ≤ 6 AND pain = none AND no single rule fired on more than 1/3 of reps. Decrease
  required if RPE ≥ 9 OR any rule fired on more than 1/2 of reps: the model's value is kept if it is 1..step below the
  previous target, else it is clamped into that range (`required_decrease`). Otherwise targets stay
  within [previous − step, previous] (no increase).
- `mild_discomfort` → no increase in reps, sets or hold. `pain` → `stop_exercise`.
- Hold: step ±10 s, bounds 10–90. Rest: 30–180. Sets per exercise: 1–5 (the recommendation never schedules a 6th set:
  after set 5 the action is `continue` with no further set, see D-15).
- For a hold set, "reps" for rule fractions = 1-second hold windows (`reps` array entries are the windows).

## D-9 `/api/health` provider fields (FR-46)
`reachable` reflects the last call outcome in this process (`null` before any call); `/api/health` never makes a
provider call itself, so it cannot be used to run up provider cost or to probe the network. `budgetRemaining` is
read from `coach_usage` for providers with a daily cap.

## D-10 What counts as a "hosted" provider (FR-44, FR-45, FR-47)
Each provider entry has `COACH_<NAME>_KIND` (`openai_compatible` | `fake` | `rules`) and `COACH_<NAME>_HOSTED`
(`true` | `false`, default `true` unless the base URL host is `localhost`, `127.0.0.1` or `host.docker.internal`).
Daily caps (FR-44) apply to hosted providers; concurrency default 10 hosted, 2 local (FR-45).

## D-11 Endpoints the UI needs that §6 lists only as "also needed"
`GET /api/coach/status` (FR-47, and the hosted line in the FR-2 notice) and `GET /api/config` (FR-43 register form,
FR-48 app name). Both added to docs/API.md.

## D-12 Invite redemption under concurrency (FR-43, EC-11)
One transaction: `UPDATE invite_codes SET uses = uses + 1 WHERE code_hash = $1 AND uses < max_uses AND expires_at > now()
RETURNING *` (0 rows → 422 `INVITE_INVALID`), then insert the user. A 23505 on email rolls back the use. Codes are
32 random base32 characters (160 bits, ≥ 128 per security.md) shown once by the script; only `sha256(code)` is stored.

## D-13 Rate limits (FR-36, AB-3, AB-4)
Stored in Postgres (`rate_limit_counters`, NFR-11), fixed windows aligned to UTC: coach 30 per clock hour per user
(only plan, next-set and summary count; `retryAfterSeconds` = seconds to the window end);
register 5 per hour per IP; login: every attempt counts, 10 per 15 min per IP and separately per email. `@fastify/rate-limit` (in-memory) also runs as
a coarse global guard (300 req/min per IP), documented as per-instance.

## D-14 Abuse defaults applied (`harness/rules/abuse.md`)
LLM block: no free text reaches any prompt (structured numeric input only), so the scope guard and prompt-extraction
cases have no user channel; output caps (`max_tokens` 800 per call, server-set, no client control of model,
temperature or tokens); per-user quota = FR-36 (30/hour, the spec's value replaces the 50/day default) plus the harness's per-minute default
(`COACH_USER_MINUTE_LIMIT=5`, not ruled out by the spec); global cost
cap = FR-44 request and token caps (the spec's value replaces `LLM_DAILY_BUDGET_USD`). Accounts block: AB-3/AB-4.
Bulk reads: AB-6. Storage: AB-7. Invite codes: AB-5. No payments, messaging, uploads or jobs.

## D-15 Session flow details
- A session copies its plan's blocks at creation (later plan regeneration does not change it).
- `POST /api/coach/next-set` after a block's last planned set still answers (`continue` with targets) so the UI can
  show "Done with this exercise"; the UI decides to move on when `setNumber` = block `sets`.
- A session can be completed with zero sets; `POST /api/coach/summary` then returns 422 `NO_SETS`.

## D-16 Vision e2e on a fake camera (AC-5)
Headless Chromium has no GPU and the MediaPipe model may not run in CI. The Workout e2e uses Chromium's fake camera
(`--use-fake-device-for-media-stream`, small `.y4m` fixture) for the camera path, and a test-only landmark source
(`?landmarkSource=fixture`, enabled only when the web build has `VITE_E2E=1`) that feeds synthetic landmark
sequences into the vision core, so reps, feedback, save and recommendation are asserted. Test names say
"injected landmarks". The real-model path is covered by `make eval` (AC-4) and the manual check (AC-11).

## D-17 Offline sets (NFR-6, EC-8)
A finished set that fails to save is kept in `localStorage` (`pending-sets`, numbers only) and retried when the
browser goes online or the Workout screen opens; `SET_EXISTS` counts as saved.

## D-18 `budgetRemaining` is a number (FR-46, EC-12)
Requests left today for capped (hosted) providers, `0` once either cap is reached, `null` without a cap.

## D-19 Knees-down push-up is a setting (SPEC §17 Q2, product-owner)
`settings.exercise.pushupVariant: "full"|"knees"` (default full). The `pushup` definition gets `variants.knees`, which
swaps body-line joints to shoulder–hip–knee for `hips_sagging`/`hips_piking` and drops ankles from required
landmarks. Toggle in the Workout intro for push-ups and in Settings. The catalogue stays at five exercises.

## D-20 Which session Today shows (product-owner, medium confidence)
Server-computed `progress` on the plan responses: `currentWeek` = min(4, floor(elapsed / 7 days) + 1) (injectable
clock); `todaySessionIndex` = lowest index in that week without a `completed` session (in-progress and deleted ones
do not count); missed sessions are not carried over. Null index: weeks 1–3 show "This week's sessions are done" with
the next week's start date; week 4 shows "Plan complete" with "Create a new plan". Plan opens on `currentWeek`.

## D-21 Tracking-lost edge (FR-13 vs EC-2)
FR-13 says "> 1 s", EC-2 says "≥ 1 s". Decision: strict `> 1 s` (FR-13, matches FR-21 and EC-5); exactly 1.0 s does
not pause. Flag for the owner: EC-2 wording.

## D-22 Logout on 401 only for `UNAUTHENTICATED`
`INVALID_CREDENTIALS` from `DELETE /api/me` is shown as a field error, not a logout.

## D-23 Open questions answered by product-owner (SPEC §17)
Q1 provider/host: provider-agnostic env config, owner picks later (B-1). Q2: setting (D-19). Q3: front-view squat v2.
Q4: both deletes as specified (FR-49). Q5: no WebLLM.

## D-24 Hidden-tab camera release (MED-1)
Tab hidden > 60 s (injectable clock) → stop tracks, cancel loop, release model; returning shows "Start camera" again.

## D-25 No-flash theme script is external because of the CSP
The no-flash theme snippet from `harness/rules/design-system.md` is inline, but the CSP required by NFR-8 has
`script-src 'self' 'wasm-unsafe-eval'` (no `unsafe-inline`, `harness/rules/security.md`), so an inline script would be
blocked. The same code lives in `web/public/theme-init.js` and `web/index.html` loads it with a plain
`<script src="/theme-init.js"></script>` in `<head>` (synchronous, so there is still no flash). nginx sends the CSP and
the other security headers on every response (`web/security-headers.conf`, included in each location because
`add_header` is not inherited into a location that defines its own).

## D-26 Client IP and proxy trust (AB-3, AB-4)
Per-IP limits key on the client address. `TRUST_PROXY_HOPS` (default 0) is how many reverse proxies in front of the
app are trusted to append to `X-Forwarded-For`. docker-compose sets it to 1 (nginx in the web container) and binds the
app port to 127.0.0.1 only, so no client can reach the app without passing nginx and forge the header. Anyone running
the app port exposed must keep 0. IPv6 clients are keyed by their /64 (`ipKey`), since one client usually holds one.

## D-27 Auth details settled while building ST-01
- Register order: validation → mode (closed = 403 before counting) → per-IP limit → invite → email. Every request that
  passes validation and mode counts; validation failures do not.
- Login checks the IP limit, then the email limit; a request blocked on IP is not counted against the email. Login
  uses the same 8–128 password rule as register, so a too-short password is 400, not 401.
- Invite codes are normalised (whitespace removed, upper-cased) before sha256; `inviteCode: null` means missing.
- Refresh is refused when now − authTime > 12 h (exactly 12 h still refreshes) and does not restart the 12 h.
- Token claims `{ sub, authTime, iat, exp }`, HS256 only.
- `rate_limit_counters`: each call deletes older windows of its key, and about 1 call in 100 sweeps windows older than
  a day for all keys.
- Not handled yet (for the deployment slice, ST-11): refusing the dev JWT_SECRET in production, and shipping the
  invite script in the production image (today it runs through tsx locally against DATABASE_URL).

## D-28 Exercise catalogue and vision core conventions (ST-03, ST-09)
- One `Keyframe` type (`shared/exercises/types.ts`: torsoLean, hip, knee, shoulder, elbow, degrees) feeds both the
  catalogue and `buildGhost`. One anchor vocabulary `AnchorJoint = 'hip' | 'wrist' | 'ankle'`: squat and lunge anchor
  at the hip, push-up at the wrist, bridge and plank at the ankle. Landmarks are named in MediaPipe snake_case
  (`LANDMARK_INDEX` maps all 33).
- Keyframe values SPEC does not give are chosen here: push-up elbow 170 top / 80 bottom, torso 90; plank torso 90,
  hip/knee 180; lunge bottom knee 90, hip 100, torso 10; bridge top hip 185 (reflex values for knees bent away from the
  head side). The squat values are SPEC's.
- Body line and shoulder–hip–knee angles are signed, 0–360° relative to the facing side (180 straight, > 180 piking or
  over-arching), so the > 195 rules can fire.
- Side view: a required-landmark list is satisfied when one full side is visible (the far side is usually below 0.5
  visibility). Calibration uses the visible side(s).
- Distance (setup item 3): the larger of the vertical extent as a fraction of frame height and the horizontal extent as
  a fraction of frame width must be 0.5–0.9, so horizontal exercises are framed by length on any aspect ratio.
- One Euro defaults minCutoff 1.0, beta 8, dCutoff 1.0; lighting threshold 0.2 mean luma; stillness tolerance 0.02 of
  body height for calibration; a second person pauses counting immediately.

## D-29 Profile and safety details (ST-02)
- Safety answer keys: heartCondition, chestPain, dizziness, boneJointProblem, bloodPressureMedication, otherReason,
  pregnant. Each POST stores a new row; the latest is current.
- PUT /api/me/profile replaces all fields (omitted height/weight become null); omitted `settings` keeps stored ones. The
  8 KB settings cap is measured on the request before unknown keys are stripped.
- DELETE /api/me: 10 password attempts per user per 15 minutes (429, beyond SPEC's 400/401, so a stolen token cannot
  brute-force the password). Deleting removes the users row; every user-owned table must cascade, and a test fails if
  one does not. A deleted account's token gets 401 on every /me route.

## D-30 Coach provider chain details (ST-04)
- Only invalid output is retried (2 attempts); timeouts and errors move to the next provider. `rules` is always last and
  answers directly if it ever throws. A caller abort or overall deadline skips to rules.
- `CoachAnswer = { result, source, kind }`; callers map by kind (rules → plan source "template", D-7). The names rules,
  fake and template are reserved; `fake` is refused in production.
- Next-set model numbers are only sanity-checked (integers 0–1000); FR-31 bounds are applied by ST-08's clamp so its
  clamp flags see the raw values. Plan output keeps strict bounds (4 weeks, daysPerWeek sessions, block counts).
- Output text must be plain (no `<`, `>`, control, zero-width or bidi characters) and passes an injection-phrase filter.
- The rules provider weighs how often a form rule fired (> 1/2 of reps decreases, > 1/3 blocks an increase), and
  `rulesMessageFor` lets ST-08 pick the message after clamping.
- Provider scope (local or hosted) is inferred from the base URL host; base URLs with credentials are refused. Token
  usage of invalid answers is reported so ST-05 can charge it.

## D-31 Coach limits (ST-05)
- Concurrency slots are per process: N app instances allow up to N × MAX_CONCURRENCY calls per provider. Daily caps
  and per-user limits are in Postgres, so they hold across instances. A slot is taken before the daily reservation,
  so a call that finds no slot is never charged.
- Daily caps apply to every provider except local ones and rules (broader than FR-44's "hosted"; a local model behind
  a non-loopback host name is treated as hosted and capped, which errs on the safe side). Each attempt, including
  invalid-output retries, counts one request; tokens are added after the call, including invalid answers. A reply
  without `usage` is charged an estimate (input characters / 4 + 800). Token use can overshoot the cap by at most the
  calls in flight.
- Per-user limits check the minute window, then the hour; both count the rejected call.
- Routes reach the coach only through `app.coachCall(userId, use, fn)`; the raw chain is private, and a test fails if
  code outside src/modules/coach references it.
- COACH_SLOT_WAIT_MS must be below COACH_TIMEOUT_MS (the per-attempt timeout includes the slot wait).
- /api/coach/status requires a token; /api/health returns null budgets if the budget read fails.

## D-32 Rep counting and set flow (ST-10)
- A rep counts on bottom → top. Exercises start at the top unless the catalogue says `startsAt: 'bottom'` (bridge), so
  a squat started crouched gets no phantom rep. `alternating: true` (lunge) counts per side; the front leg is the
  ankle further toward the toes.
- A partial rep needs 3 frames below `up` to open and 3 above to close, with its minimum within 30° of `down`. On a
  partial frame the "Not quite deep enough" cue is offered first and the shallow_rep cue is not spoken.
- Rule durations are strict (> minDurationMs); each violation fires once and re-arms when it clears. Hold rules are
  evaluated only after the hold has started. jerky_movement uses the body-line velocity for holds.
- Hold timer needs 3 good frames to start or resume; a break of exactly 1000 ms keeps it running (D-21).
- Cue pacing: stop cues interrupt and ignore the limits; rep numbers do not use the cue slot; dropped cues are not
  queued. Reps wholly inside a pause are not counted.
- `toSetLogBody` produces the docs/API.md set-log body (holdSeconds 0 for rep sets, avgRepMs 0 with no reps).

## D-33 Plans and deployment (ST-06, ST-11)
- Plans: every plan is validated before it is stored. Week-over-week targets are repaired to ±20% per exercise and
  session, then clamped to FR-31 bounds; structural faults (session or block counts, unknown exercise, wrong target
  kind) fall back to the rules template (FR-28 "rejects or repairs"; card ST-06.2's "repaired into bounds" is met by
  reject-and-template for numbers the chain already refuses). PROFILE_REQUIRED means no saved profile; safety is
  enforced at session start. Writes lock the user row, so two concurrent requests leave exactly one active plan. A
  request whose client disconnected stores nothing.
- Production refuses JWT_SECRET that is unset, under 32 characters, a dev placeholder, or the committed compose
  secret when PUBLIC_ORIGIN is a public https origin. Compose interpolates PUBLIC_ORIGIN and REGISTRATION_MODE.
- HTTPS: the API redirects (308 to PUBLIC_ORIGIN, never the Host header) and sends HSTS only for a non-local https
  origin, with trusted proxy hops > 0 and X-Forwarded-Proto http. nginx does the same from a PUBLIC_ORIGIN template.
- Cloud compose: no db service, app not published at all, web on loopback for the host proxy, TRUST_PROXY_HOPS 2.
- The invite script ships compiled: `docker compose -f docker-compose.cloud.yml exec app node dist/scripts-app/invite-create.js`.
- `make -f Makefile.local smoke URL=…` wraps the harness smoke script with a workaround for its doubled health path
  (`/api/api/healthz`, a harness bug reported to the owner) and adds the Permissions-Policy check.

## D-34 Auth screens (ST-12)
- The token is kept in memory and sessionStorage (`pulsewise.session`: token, signedInAt, refreshedAt). It refreshes
  every 30 minutes and when the tab becomes visible again, until 12 h after sign-in (tracked client-side). Logout
  happens only on UNAUTHENTICATED for the token the request was sent with (D-22), and is broadcast to other tabs.
- Return paths after login must be same-origin app paths; signed-in users visiting /login or /register go to Today.
- Unknown routes show a not-found view to everyone.
- The primary button darkens on hover instead of fading, which kept white-on-accent below AA contrast.

## D-35 Sessions and set logs (ST-07)
- Set logs are idempotent on (session, exercise, setNumber): the first write wins and every retry gets 409 SET_EXISTS,
  which the client treats as saved, also after the session is completed. A new set on a completed session is 422.
- A set must belong to one of the session's blocks and not exceed its set count (400 VALIDATION_ERROR with a path);
  target kind and rule ids must match the exercise. The web client clamps its set-log body to the server limits
  (avgRepMs ≤ 60000, holdSeconds ≤ 600, counts ≤ 200), so a valid set is never refused.
- Sessions start only from the active plan in one INSERT … SELECT, so a concurrent plan regeneration cannot race it.
  Starting the same plan day twice creates a second session. Deleting a plan or a user cascades to sessions and sets.

## D-36 Onboarding, settings and the UI kit (ST-13, ST-20)
- Onboarding resumes at the profile step once safety is accepted; going back requires re-accepting (a new safety
  row). If /api/coach/status fails, the safety step blocks with a retry so the data-sharing disclosure is never skipped.
- One React Query cache per API call (`hooks/useProfile.ts`: profile, save, safety, coach status, exercises, delete).
- Kit additions: Checkbox, RadioGroup, Range; Dialog gets per-instance title ids and `dismissible` (off while a
  request runs); DataTable's scroll region is keyboard-focusable; DescriptionList markup is valid. A form may show one
  summary alert instead of one per radio group (`announceError={false}`).
- The "last coach source" lives in memory for the tab and is cleared on logout.

## D-37 Next-set and summary coach (ST-08)
- A pain answer never calls the coach and never counts toward limits: it returns stop_exercise (source rules) with no
  targets or rest, stored on the set. Later sets of that exercise in the session get 422 EXERCISE_STOPPED, whether the
  stop was stored or only the pain answer was logged.
- The step reference is the session block's target for set 1 and the previous set's stored (clamped) target after
  that, never the target the client logged. The form-rule share is computed on the server from the reps (highest
  per-rule count / reps, or / hold seconds for holds), not from the client's topFormIssue.
- Bounds are applied last, so no step rule can push a value outside 3–20 reps, 10–90 s hold, 30–180 s rest; at the
  floor, required_decrease and bounds_reps can both be flagged with no change. A model stop without pain is ignored
  and flagged model_stop_ignored. The message is re-selected after any clamp.
- A completed session's stored summary is returned without a new coach call; an in-progress one regenerates. Summary
  input is the latest 40 sets. An aborted request stores nothing.

## D-38 Today screen (ST-14)
- The next week starts at plan createdAt + 7n days, shown in the browser's local time.
- Start and Generate are guarded against double clicks; a stale plan (PLAN_NOT_ACTIVE or 404) is refetched, and
  SAFETY_NOT_ACCEPTED sends the user back to onboarding.

## D-39 Plan screen and workout camera (ST-15, ST-16)
- Plan: weeks are toggle chips (aria-pressed) opening on the current week; today is marked with a "Today" chip, not
  colour alone; Regenerate is the primary action behind a confirm dialog and shows a toast on success.
- The pose model (pose_landmarker_lite, versioned URL, pinned SHA-256) is fetched at build time by
  web/scripts/copy-mediapipe.mjs, never committed; the committed manifest pins the hashed names (`--check` fails if it
  would change). Only the non-module WASM ships. Docker web builds need network (or the optional `pose_model` secret).
- The camera is released on every exit: unmount, route change, Stop, 60 s hidden (re-checked on return), a track
  ending, model load failure, or 30 consecutive frame errors. GPU delegate falls back to CPU.
- The CSP e2e runs against a production build (vite preview with the nginx CSP parsed from security-headers.conf);
  zod's one-time `Function('')` probe at page load is the only CSP report and is harmless.

## D-40 Clip eval format and runner (ST-21)
- Context: AC-3/AC-4 ask for a labelled clip set and a runner "through the real pose model". The spec fixes no file format.
- Decision: labels in `evals/ground-truth/clips/<name>.json` (human-owned), landmarks in `evals/landmarks/<name>.json`
  extracted once by `evals/tools/extract_landmarks.py` (MediaPipe Pose, Python, CPU). `t` is in seconds; a labelled rep
  or rule occurrence matches a detection within 1 s. `make eval` is defined in Makefile.local because the root recipe
  hides failures (`2>/dev/null || echo`); `EVAL_CLIPS_DIR`, `EVAL_LANDMARKS_DIR`, `EVAL_RESULTS_DIR` redirect it.
  Synthetic clips (`model: "synthetic"`) are `excluded` from NFR-4/NFR-5 scoring; `synth-clips.ts` refuses any
  `ground-truth` path. `make coach-check`'s `schemaValidRate` counts only invalid-output fallbacks; timeouts and
  limit fallbacks are reported separately (`CoachAnswer.fallbackReasons`, added to the adapter). `ollama-check` calls
  `fetch` outside `src/modules/coach/providers/`: it is a dev tool, not app code.
- Trade-off: the Python CPU model is not the in-browser WASM model, so AC-4 stays `partial` until a browser-run eval exists.

## D-41 Session summary and history screens (ST-18, ST-19)
- Summary table is one row per exercise (sets, reps or hold seconds, partials, top issue, status: Completed / Mild
  discomfort / Pain reported / Stopped). Delete lives on the summary too (confirm dialog), then returns to `/history`.
- History: per-row ghost Delete button instead of a row menu (simpler, keyboard reachable); the date cell links to the
  summary (no whole-row click); extra Session (week/day) column; dates in the viewer's local time from
  `completedAt ?? startedAt` (list sorted by `startedAt` desc); pager only when total > 20; when a delete empties the
  last page it steps back a page; previous page stays visible while the next loads.
- 429 messages use `planErrorMessage(err, noun)`.

## D-42 Workout set flow (ST-17)
- Offline set queue is per user: `localStorage` key `pending-sets:<jwt sub>` (`anonymous` with no token); the old
  shared key is ignored. Logout keeps entries under their owner; nobody else can see or send them.
- Retries: on open, on `online`, on "Retry now", and on a 5 s → 5 min backoff timer while sets wait. 400/404/413/422
  drop the set with a visible message; 409 SET_EXISTS counts as saved. Finish waits for an in-flight flush and blocks
  while sets are unsaved; a dropped set shows a message and a second press finishes.
- A queued or dropped set with a pain answer stops that exercise locally (also after reload) and shows the stop message.
- No next-set call after the last set of an exercise. Setup cues are text only.
- Voice input starts only from a click on its toggle in the current visit; recognition stops on `network` and
  permission errors and backs off (1 s → 30 s) on `no-speech`/`aborted`. Kit `Toggle` gained an optional `disabled`.
- The fixture e2e expects the plan to start with squat because the landmark fixture only performs squats.

## D-43 Mid-way red team fixes (2026-12-07)
- An empty body with `content-type: application/json` is treated as no body (custom JSON parser in `src/app.ts`
  wrapping Fastify's own); malformed JSON is still 400 VALIDATION_ERROR.
- `POST /coach/next-set` gives the coach the same reference target the guardrails step from (previous stored
  recommendation, else the plan block), not the client-logged target, so an answer inside the step is not flagged
  `clamped`. The client-logged target is still stored with the set.
- `limit` above 100 stays a 400 VALIDATION_ERROR (explicit, matches the validation of every other field) instead of
  silently clamping.

## D-44 Hardening: edge cases, security audit, load test (2026-12-07)
- Query integers (`limit`, `offset`) must be plain digits: `0x10`, `1e2`, ` 2`, empty → 400.
- `POST /coach/plan` with a token of a deleted account → 401 UNAUTHENTICATED (was 422 PROFILE_REQUIRED).
- Tokens whose `sub` is not a UUID → 401. JSON bodies with NUL characters or nesting > 32 levels → 400.
- New limits beyond the spec (harness abuse.md defaults): session list 120/min per user and per IP
  (`LIST_USER_MINUTE_LIMIT`, `LIST_IP_MINUTE_LIMIT`), session starts 20/hour per user (`SESSION_START_HOURLY_LIMIT`;
  e2e raises it because history.spec seeds 25 sessions). `/api/health` is under the global limit; `/healthz` is not.
- The compose default secret is refused when `TRUST_PROXY_HOPS >= 2` or registration is not open; compose publishes
  web on 127.0.0.1:8080 so a LAN client cannot spoof `X-Forwarded-For` through the tunnel profile.
- `lockUser` uses `FOR NO KEY UPDATE` (a plain `FOR UPDATE` deadlocked with session inserts' foreign-key locks);
  session start retries up to 3 times on deadlock.
- Edge choices: passwords are never trimmed; `weightKg` rounds half away from zero to 2 decimals; the same plan
  session can be started twice; `GET /exercises` ignores paging; `displayName` length counts UTF-16 units (zod).
- Accepted risks: tokens are not revocable before their 1 h expiry (refresh up to 12 h after login); anyone can
  lock an email out of login for 15 minutes with 10 bad passwords (AB-4 as written).

## D-45 Spec-audit fixes (2026-12-07)
- EC-1: the Pose Landmarker runs with `numPoses: 2` and the detector exposes every pose (`detectAll`), so a second
  person fails setup item 1 and pauses counting. The extra pose costs some inference time on slow machines.
- Leaving the Workout screen stops the camera before navigating: the router can render the next screen before the
  workout screen unmounts, and the camera must not stay live in between (found as a flaky e2e).

## D-46 CR-1: passwordless email sign-in, guest mode, voice-first workout (2026-12-08, plan only)
Context: CR-1 (docs/CHANGE-REQUESTS.md) was confirmed by the human in chat on 2026-12-08. It leaves details open;
these are the readings used for ST-22–ST-26 (docs/PLAN.md §CR-1).

Decision — sign-in and sessions (ST-22, ST-25):
- **Order: additive first, cut-over second.** ST-22 adds email start/verify, the cookie refresh, logout and
  `DELETE /me { code }` while register, login, the Bearer refresh and `DELETE /me { password }` keep working, so the
  built UI and every e2e spec stay green. ST-25 removes the password paths together with the new login UI and moves
  every test helper, red-team probe and load seed to the email flow. CR-1.3 is complete only after ST-25.
- **Codes and links.** Code: 6 digits from `crypto.randomInt`, stored as HMAC-SHA256(`JWT_SECRET`-derived key,
  email + code) so a database dump cannot brute-force 10^6 values offline. Link token: 32 random bytes (base64url),
  stored as sha256. Both compared in constant time. One row per start; a new start marks earlier unconsumed rows of
  that email consumed. The code and the link of one email are the same row: using either consumes both.
  Attempts are counted on the newest row; the 5th wrong code consumes it.
- **Start never reveals accounts.** Start always sends a code (in every registration mode) and answers 202
  `{ "sent": true }`. FR-43 is checked at verify, only when verify would create an account (verify needs the code,
  so revealing the mode there leaks nothing). The invite code given at start is stored as its hash on the code row
  and redeemed atomically at verify (same transaction as the user insert, as D-12).
- **Verify answer:** 200 `{ token, user, created }` for both sign-in and new account (one status keeps the client
  simple; `created` drives the onboarding redirect).
- **Limits** (beyond CR-1.1): verify 30 per 15 min per IP (code guessing across emails); `/auth/refresh` 60 per hour
  per IP; `/me/import` 30 per hour per user. All in the Postgres counters (D-13).
- **Link URL** is `PUBLIC_BASE_URL` + `/login/link#token=<token>` (default `http://localhost:8080`). Never from the
  Host header (host-header injection). The token is in the fragment so it never reaches server logs or Referer.
- **Refresh cookie:** name `pw_refresh`, `HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age=7776000`; `Secure`
  when the request is HTTPS (`X-Forwarded-Proto` from the trusted proxy) or `COOKIE_SECURE=true`;
  `COOKIE_SECURE=auto` (default) leaves it off on plain-HTTP localhost. 90 days sliding: every refresh rotates the
  token and sets `expires_at = now() + REFRESH_TTL_DAYS`; no absolute cap (the CR asks for long sessions). D-6's
  12 h `authTime` cap is dropped. `@fastify/cookie` is added for parsing and signing headers (new dependency).
- **Rotation and families.** Each verify starts a family (`family_id`). Refresh locks the row (`FOR UPDATE`), marks
  it rotated and inserts the successor. A rotated token presented again more than 10 s after rotation revokes the
  whole family (theft signal); within 10 s it is a benign two-tab race and gets 401 without revocation. The web app
  also makes refresh single-flight across tabs (Web Locks API, fallback BroadcastChannel). Logout revokes the
  family of the presented token (this browser only). Account deletion deletes every token (cascade) and is
  therefore immediate for refresh; issued access JWTs still live ≤ 1 h (accepted, as D-44).
- **CSRF:** refresh and logout need the SameSite=Strict cookie and a JSON `content-type` (forces a CORS preflight);
  the app has no CORS allowance, so cross-site calls cannot succeed.
- **Access token storage:** memory only (no sessionStorage any more); a reload gets a new one from the cookie.
- **DELETE /me { code }:** the same email code as sign-in (requested with `POST /auth/email/start` for the user's
  own email); a link token is not accepted there. A wrong code is 401 `CODE_INVALID` like verify; the web client logs
  out only on 401 `UNAUTHENTICATED`, not on `CODE_INVALID`.
- **Mail transport.** `MAIL_TRANSPORT=console|smtp|resend`. `console` is refused at startup when
  `NODE_ENV=production`; tests and `npm run dev` may use it. Because the Docker image runs with
  `NODE_ENV=production`, `docker-compose.yml` adds Mailpit (loopback 1025 SMTP, 8025 web UI) and defaults to `smtp`,
  so a fresh clone can sign in by reading the code at http://localhost:8025. `docker-compose.dev.yml` gets the same
  Mailpit for e2e (Playwright reads codes from Mailpit's HTTP API). Cloud compose has no default transport. SMTP uses
  `nodemailer` (new dependency: mature, no native build, avoids writing an SMTP client); `resend` uses plain
  `fetch`. API tests inject an in-process outbox through `buildApp({ mailer })`; it is not an env-selectable
  transport. Logs redact `code`, `token`, `cookie`, `set-cookie`; only the console transport prints the code.
- `users.password_hash` becomes nullable (relaxing a constraint, additive-compatible); existing hashes stay unread.
  The `INVALID_CREDENTIALS` code disappears with the password routes.

Decision — guest mode and import (ST-23, ST-25):
- **Guest starter session** (`shared/coach/starter.ts`, no plan): squat 2 × 8, glute bridge 2 × 10, plank 2 × 20 s,
  rest 60 s, inside every FR-31 bound; the same for every guest. Safety acceptance (FR-2/FR-3) is still required first.
- Guest data is one `localStorage` key `pulsewise.guest.v1` (versioned JSON: profile, safety, voice settings,
  sessions with set logs and the shared-rules recommendation). Kept: the latest 50 sessions; older ones are dropped
  with a visible note. Guests use the bundled catalogue (`@shared/exercises`) and call no API except `GET /api/config`
  and one refresh probe at load (401 = guest).
- Shared coach logic (`rulesNextSet`, `rulesMessageFor`, `rulesSummary`, `clampRecommendation`, bounds) moves to
  `shared/coach/`; the API re-exports it, so the server's behaviour and tests do not change. The guest summary uses
  the shared `rulesSummary` too (CR-1.7 names only next-set; a guest still needs a summary).
- A guest's unfinished session is not resumable (CR-1.8); on reload Today offers a fresh starter session.
- **Import** `POST /api/me/import`: ≤ 5 sessions per call (the client sends batches; keeps each body ≤ 1 MB route
  limit), first call carries profile and safety. Sessions keep their browser UUID as `client_id`
  (`UNIQUE (user_id, client_id)`): a repeat returns the existing server id and adds nothing. Sets are validated with
  the API-12 schema and inserted without a stored recommendation (the guest's recommendation is not trusted server
  data). Profile: only fields that are null on the server are filled. Safety: imported only when the server has none,
  validated like `POST /me/safety`. Imported sessions have `plan_id`, `week`, `session_index` null and `source`
  `guest_import`; they show in History and Summary but never count toward plan progress. The browser clears the
  guest key only after every batch succeeded. A link opened in another browser signs that browser in; guest data in
  the first browser is imported when that browser next signs in.
- `/register` redirects to `/login` (one flow both creates and signs in); `/login/link` is a new route.

Decision — voice-first workout (ST-24, ST-26):
- **Auto start:** after the setup checklist passes, holding the start position for 1 s triggers a spoken "3, 2, 1";
  FR-14 calibration (2 s still) runs inside the countdown. Moving during the countdown restarts it with "Hold still".
- **Auto end "stops moving":** for rep exercises, after ≥ 1 counted rep the primary angle stays within ±10° and no
  rep phase changes for 3 s. For holds (plank), the hold condition failing for 3 s after ≥ 1 s held ends the set
  (shorter breaks keep FR-21's pause). Before the first rep nothing auto-ends except FR-23's 10 s out-of-frame
  confirmation, which stays.
- **Grammar (English, fixed, no model):** RPE: digits or words 1–10, also inside short phrases ("about a six");
  two different numbers or out-of-range → not understood. Effort words: easy 3, moderate 5, hard 7, very hard 9,
  max 10 (longest phrase matched first). Pain, longest phrase first so "no pain" never reads as "pain": none = no,
  none, no pain, nope, fine, all good; mild_discomfort = a bit sore, a little, sore, mild, slight; pain = it hurts,
  hurts, pain, sharp. A bare "yes" to "Any pain?" gets one clarifying question "Mild discomfort or pain?" rather than
  a guess. Next step: yes / another / again / one more → next set; next / skip / next exercise → next exercise;
  no / stop / stop here / finish / that's it → finish the workout. "stop" / "done" / "end set" during a set end it;
  FR-26's words (pause, resume, too easy, too hard, pain) keep working. "repeat" repeats the last prompt and does
  not count as a miss. "skip" during RPE or pain is not understood (both are required by API-12).
- **Misses:** one re-prompt after a not-understood answer or 8 s of silence; after the second miss the dialog stops
  speaking and waits on screen for a tap, while still accepting a late spoken answer.
- Recognition is paused while the app speaks (no self-hearing) and resumes after `end`.
- **Mic:** one `getUserMedia({ video, audio })` on "Start workout" when voice input is on; if the mic is denied the
  workout continues with captions and buttons and a message. Voice input defaults on for new and existing profiles
  that never set it; a user who turned it off keeps it off.
- The FR-26 vendor-processing note shows on the Workout intro before the first start and is remembered per profile
  (guests: per browser) once acknowledged; Settings still shows it.
- Summary read aloud (CR-1.15) happens on the Session summary screen when reached from a finished workout (not when
  opened from History).
- Every dialog string lives in `web/src/voice/messages.en.ts`, keyed; the existing cue strings stay where they are.

Trade-off: no absolute session lifetime means a stolen cookie works until used by both parties (reuse revokes it) or
90 days idle; long sessions were asked for. Mailpit adds an image to the default compose. Guest data is lost if the
browser storage is cleared before sign-in. The grammar misses unusual phrasings, which then fall back to buttons.

## D-47 CR-1 build decisions (2026-12-08)

Context: decisions taken while building ST-22 to ST-26, fixing the review findings and running the CR-1 red-team
delta. The change request itself is D-46.

Decision:
- **Guest experience.** A guest's whole Settings screen is the sign-in prompt; guest voice settings change in the
  Workout side panel. Guest onboarding is 2 steps (safety notice, readiness), no profile. Guest defaults come from
  `STARTER_SESSION` (squat 3×8, plank 2×20 s); other exercises get 2×8 or 2×20 s. The guest key holds at most 50
  sessions; older ones are dropped with a muted note on Today and History.
- **Sign-in start.** The code row is committed before the email is sent (no pool client held during SMTP). A failed
  send invalidates the new code and revives the one it replaced, unless a newer start exists.
- **Wrong-code cap is atomic.** The `{email, code}` verify takes the per-email advisory lock inside its transaction,
  counts failures there, and a replayed used code counts as a failure. Found by 30 parallel wrong codes all getting
  401. Limits as built: 10 wrong codes per email per 24 h (then 429 even for a right code), a code burns after 5
  wrong tries, 30 verifies per 15 min per IP.
- **Refresh.** Bearer refresh is removed entirely (no cookie → 401). Limits: 600/h per IP (shared NATs) plus 60/h per
  refresh-token family, checked inside the rotate transaction so a 429 leaves the cookie valid.
- **First refresh fails without a 401** (offline, 5xx, 429): the app shows "Reconnecting" with backoff (2 s to 60 s,
  Retry-After up to 5 min, retry on `online`) and never turns a signed-in user into a guest (keeps D-22, EC-8).
  Trade-off: a real guest offline on first load sees Reconnecting; the app is online-only anyway (NFR-6).
- **Import.** At most 50 imported sessions per account, lifetime; re-sent client ids are not counted; over the cap
  the whole batch gets 422 `IMPORT_LIMIT_REACHED`. Body limit 268 KB (5 × 50 KB + settings). Settings merge by
  top-level key within 8 KB. A re-sent, already-imported session gets its missing sets and is completed if the
  browser now says so. After import the browser removes only what was moved (same set ids and status), so another
  tab's writes survive. Permanent refusals (4xx other than 401/429) are not retried automatically; the user picks
  Try again or Discard.
- **Workout data port is pinned** when Workout mounts; a guest workout that ends after another tab signed in is
  imported, then its server summary opens.
- **A reported pain is never dropped.** Pain without an effort answer saves the set with RPE 10. "Stop"/"finish"
  mid-questions saves the counted reps with RPE 10 and pain `none` for unanswered questions.
- **Speech fallback timer** restarts on `start`/`boundary` events and waits while the engine still reports speaking,
  so recognition does not hear the app's own prompt.
- **e2e** signs in through Mailpit with raised limits in `playwright.config.ts`.
- **Audit readings.** CR-1.14 delivered (voice on by default, can be turned off, vendor note, mic asked with the
  camera); recognition accuracy stays under FR-26 and MED-2 as `partial` until a real-microphone check. UI-6 is
  `partial` (the set dialog needs a real person on the production build). CR-1.6 is `partial` until a production
  email account sends a real sign-in email. In Chrome, blocking the combined camera+mic prompt blocks both, so the
  camera-only fallback works only when the mic alone is refused.
- `harness.env` still says `CAP_AUTH=password`; it is the human-owned project profile, so it is left for Ankur to
  change to `magic-link`.

Trade-off: every limit above is a guess at fair use, set by env var through `src/config.ts`.

## D-48 CR-2: Pulsewise name, landing page, public pages (2026-12-08)
Context: CR-2 (docs/CHANGE-REQUESTS.md) came from Ankur with "Check which of these change requests are valid to do.
If those are stale or older ones, you can ignore those." Parts of it were written before CR-1 (login wall,
invites, a separate demo).

Decision:
- **CR-2.1 name: valid.** "Pulsewise" in every place a person sees: `APP_NAME` default (config, compose, `.env.example`),
  shell brand (`web/src/brand.ts`, also the fallback for Login before `/api/config` answers), tab titles, meta
  description + Open Graph tags, sign-in email, README, docs. Kept: the hostname `health.zilpelwar.com`, the
  `/api/health` route and "health" as an English word, SPEC.md (third-party spec, left as written; the CR overrides
  FR-48's default), the dated red-team findings and the verbatim CR quotes. No `og:image`: Open Graph needs an
  absolute URL, which differs per deployment (`PUBLIC_ORIGIN` is not known at build time).
- **CR-2.2 landing: valid, adjusted.** No login wall exists since CR-1.7, so "replacing the login wall" reads as
  "a public landing page for visitors who are not signed in at `/`". "Request an invite" is **dropped**: registration
  is open to everyone (CR-1.19, Ankur: "open to everyone"); "Sign in" stays. The primary action is "Start a workout"
  into the existing guest flow, which **moves to `/start`** (rather than putting the landing above the picker: that
  would give one screen two primary actions). Guest "Today" links (nav, Login's "Continue without signing in",
  Workout leave, Session summary back) go to `/start`; sign out and account delete land on `/`. A browser with
  guest workouts gets "Continue" (to `/start`) as the primary action with a count. Signed-in users keep Today at
  `/`; `/start` sends them there.
- **Landing image.** No stock photo and no person: it is the app's own Workout screen from the e2e run
  `workout-flow.spec.ts › runs a full set with injected landmarks` (Chrome's fake camera + the recorded squat
  landmarks, skeleton and rep count 3), copied to `web/src/assets/rep-counting.png` so Vite serves it under a hashed
  name from the app's origin (CSP `img-src 'self'` holds). Alt text and caption say how it was made. Re-copy it from
  `.harness/screenshots/workout-flow-counting.png` when the Workout screen changes.
- **CR-2.3 public pages: valid.** Credits is its own page (`/credits`), not a section of About, so the footer can
  link it like the others. Privacy is written from migrations/*.sql, the guest store, `deleteUser`, the coach input
  schemas (numbers and enums only) and the logger redaction list; it states no retention period the code does not
  enforce (codes 10 min, refresh 90 days sliding, counters and expired rows removed by opportunistic clean-up, logs
  depend on hosting). The Disclaimer imports the same `SAFETY_POINTS` constant as Onboarding step 1.
- **Licences.** The MediaPipe notice uses the copyright line in `@mediapipe/tasks-vision`'s own sources
  ("Copyright 2022-2023 The MediaPipe Authors"; the package LICENSE is the plain Apache 2.0 text with no filled-in
  line). Apache 2.0 §4 asks for the licence and NOTICE to travel with the work, and OFL/MIT ask for their texts, so
  the build generates `public/licenses/third-party.txt` from node_modules (runtime dependencies of `web/` and their
  dependencies, gitignored, ~1.4 MB because MediaPipe's NOTICE lists its WASM dependencies). Line Awesome's licence
  text is not in node_modules; the file names it with a link. No new dependency.
- **Tab titles** come from route `handle.title`, set by one `DocumentTitle` component the router passes to
  `AuthRoot` (so screens rendered outside the data router, as in unit tests, need nothing).
- **CR-2.4 audit: not built here** (Ankur's own review). **CR-2.5 demo: deferred, superseded** by guest mode
  (CR-1.7, CR-1.18), which already gives camera, pose tracking and rep counting with no account.

Trade-off: `/` means two different screens depending on sign-in; links to "Today" for guests must use `/start`
(`useHomePath()`). The privacy page is hand-written and must be updated when the schema or the coach inputs change.

## D-49 One owner for generated web assets (2026-12-08)
- Context: `npm run build` ran `copy-mediapipe.mjs` and `third-party-licenses.mjs` itself, then `vite build` ran both
  again from the Vite plugin, so every build hashed the model and WASM and walked node_modules twice.
- Decision: the Vite plugin (`generatedAssets` in `web/vite.config.ts`) is the only caller during a build or dev
  server, memoised so it runs once per Vite invocation. `npm run build` is `tsc -b && vite build`. This covers every
  path that needs the files: `vite` (dev, Playwright), `npm run build` (Docker), and the CSP e2e's bare `vite build`.
  `tsc -b` needs only the committed manifest, not the generated files.
- Trade-off: running `tsc -b` alone no longer refreshes `public/`; nothing relies on that.


## D-50 CR-3: free spoken answers read by a hosted model, phrase rules stay in charge (2026-12-09)
- Context: Ankur asked whether an in-browser or free model would do, or whether a hosted LLM is needed, and wanted the
  open app protected from abuse and the model swappable.
- In-browser assessed and not chosen (sources checked 2026-12-09): Chrome's built-in Prompt API is still "being
  developed" for web pages, desktop only (no Android or iOS), and needs > 4 GB VRAM, 16 GB RAM and 22 GB free disk
  (developer.chrome.com/docs/ai/prompt-api). WebLLM / Transformers.js need WebGPU, which reached Safari only with iOS
  26, is not in Firefox for Android, and covers only some Android GPUs (web.dev, Nov 2025). The smallest usable model
  (Qwen2.5-0.5B q4f16 MLC) is a ~290 MB download before the first workout; 1.5B is ~1 GB. It would share the GPU
  with the pose model in the real-time loop. Small models are weak at the nuanced pain phrasing this feature exists
  for (unmeasured; the eval set in evals/candidates/understand.json would measure it).
- Decision: a small hosted (or local Ollama in development) OpenAI-compatible model, called server-side with the
  transcript text only, through the existing provider chain with its own order `COACH_UNDERSTAND_PROVIDERS`
  (default `COACH_PROVIDERS`) so the model is swapped by config. Signed-in users only; guests keep the phrase rules
  (no endpoint they can reach). Output is enums only (`.strict()`), so the endpoint cannot be used as a chatbot
  (AB-2 still holds for output; the input now carries ≤ 200 characters of free text, CR-3 replaces that part of AB-2).
- Safety readings: the rules read first; the more cautious pain reading wins and the model can never lower one; a
  model pain reading counts from confidence 0.3 (cautious), every other field from 0.6; the browser waits 2.5 s at
  most. FR-31 is unchanged: any pain stops the exercise in code.
- Abuse: separate per-user hour (120) and day (400) windows and a per-IP minute window (30) in Postgres, not counted
  toward FR-36 (three questions per set would exhaust 30/hour in ~10 sets); the provider's FR-44 daily request and
  token caps are shared with the coach and bound the spend (daily cap × 30 ≈ monthly ceiling); kill switch
  `COACH_UNDERSTAND_ENABLED=no`. No separate monthly cap was added: the daily caps already bound it and live in
  `coach_usage`.
- Not stored: the pain location is shown and carried in the conversation result but not saved on the set log (needs
  a migration and the guest store; follow-up). The transcript is never stored or logged.
- Trade-off: a signed-in user's free answers wait up to 2.5 s for the model (short answers the rules understand never
  wait); the landing privacy line now mentions the text of spoken answers.

## D-51 CR-4: phones as extra cameras, body points over a server relay (2026-12-22)
- Context: Ankur wants a second and third angle from phones that join by QR code, at most two.
- **Points, not video.** Each phone runs the pose model itself and sends 33 points (x, y, visibility) up to 20 times a second.
  The promise "Video never leaves your browser" stays true, and the computer runs one model, not three. The user sees each
  phone's skeleton, not its picture.
- **WebSocket relay, not WebRTC.** WebRTC needs a signalling channel anyway, and a TURN server whenever phone and computer
  cannot reach each other (phone on mobile data, guest Wi-Fi). The data is small (about 8 KB/s per phone), so the app's own
  server passes it on. Cost: a little delay through the server, and it needs the reverse proxy to allow WebSockets.
- **One app instance.** Links, places and token hashes are in Postgres (`camera_links`, `camera_link_phones`), so a restart
  loses only connections and both ends reconnect. The open sockets live in the process: with several app instances both ends
  must reach the same one. Every profile today runs one. The socket caps are per process for the same reason.
- **Tokens instead of accounts** (guests work out too). Three separate 256-bit tokens (host, join, phone), stored as SHA-256,
  sent in the first socket message. The join token is after `#` in the address, which browsers do not send to servers. The
  socket needs no Origin check: it uses no cookie, so another site cannot act for the user.
- **One camera counts at a time**; views are not merged into 3D. Fusing them would need the cameras calibrated against each
  other. Joint angles read the same from either side, so a count can move from one camera to another. During a set the lead
  changes only when it loses the person (0.4 s) or goes silent (0.7 s) and another camera has had a clear side view for 0.3 s.
  The ghost is measured in the leading picture, so it disappears after a change until the next set.
- **Front-view thresholds are starting values, not tuned on real people**: `knees_caving` when the knees are closer than 0.8 of
  the ankle distance at the bottom for 0.1 s; `leaning_sideways` above 10 degrees from how the user stood in calibration for
  0.3 s. Both are `warn`. Never judged from behind. Push-up, bridge and plank have no front rules: a phone is a second side view.
- New dependencies: `@fastify/websocket` (with `@types/ws`), Fastify's own plugin over `ws`; `uqr` in `web/` (no
  dependencies) to draw the QR code in the browser, so the link is not given to a QR service.
- CSP stays `connect-src 'self'`: it covers same-origin `wss:` in Chrome, Firefox and Safari since WebKit's fix of April 2022
  (bugs.webkit.org 235873).
- `harness.env` still says `CAP_REALTIME=no` (human-owned profile).

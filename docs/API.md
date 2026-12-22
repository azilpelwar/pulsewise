# API contract

Derived from SPEC.md §5–§6 (v2). The API mounts every route under `/api` in every profile (D-4), so the paths below
are written with the prefix. JSON only. Auth: `Authorization: Bearer <token>` (HS256 JWT, `exp` 1 h, D-6).

> **[CR-1] Passwordless sign-in (D-46).** Sign-in is by an emailed 6-digit code or link (`/api/auth/email/start`,
> `/api/auth/email/verify`); the access JWT (1 h, kept in memory) is renewed from a 90-day sliding `HttpOnly` refresh
> cookie. `POST /api/auth/register` and `POST /api/auth/login` are **removed [CR-1.3]** (404 since ST-25). Without an
> account the web app runs in guest mode (CR-1.7): data stays in the browser and is moved once by `POST /api/me/import`.

Conventions (harness defaults, SPEC.md §6):
- Error shape: `{ "error": { "code": "VALIDATION_ERROR", "message": "…", "details": [] } }`.
- Every authenticated route: no/invalid/expired token → 401 `UNAUTHENTICATED`.
- Another user's resource, or a random valid UUID → 404 `NOT_FOUND`. Malformed UUID in a path → 400 `VALIDATION_ERROR`.
- Unknown body fields are stripped. Body limit 100 KB globally; `POST /api/sessions/:id/sets` 50 KB (AB-7).
- Ids are UUIDs; timestamps ISO 8601 UTC strings; lists `?limit` (default 20, 1–100) and `?offset` (≥ 0), ordered
  newest first, response `{ items, total, limit, offset }`.
- Request bodies: an empty body with `content-type: application/json` counts as no body (so no-body POSTs such as
  `/api/coach/plan` work with clients that always send the header). A JSON body containing a NUL character (`\u0000`)
  in any string or key, or nested deeper than 32 levels, is 400 `VALIDATION_ERROR`.
- Query integers (`limit`, `offset`) must be plain decimal digits: `0x10`, `1e2`, ` 2`, `+5`, `2.0` are 400, not coerced.
- Tokens: the JWT `sub` must be a UUID; a validly signed token with any other subject is 401 `UNAUTHENTICATED`.
- Global limit: 300 requests per minute per IP (`RATE_LIMIT_MAX`) on every route except `GET /api/healthz`.
- 429 `RATE_LIMITED` body adds `"retryAfterSeconds": <int>` inside `error.details[0]` and sets `Retry-After`.

Enums:
- `experience`: `beginner` | `returning` · `goal`: `general_fitness` | `strength` | `mobility`
- `pain`: `none` | `mild_discomfort` | `pain` · `exerciseId`: `squat` | `pushup` | `lunge` | `glute_bridge` | `plank`
- Session `status`: `in_progress` | `completed` · Recommendation `action`: `continue` | `stop_exercise`
- Readiness answer keys (FR-3): `heartCondition`, `chestPain`, `dizziness`, `boneJointProblem`, `bloodPressureMedication`,
  `otherReason`, `pregnant`.

---

## Public

### GET /api/healthz (API-17)
Liveness. No DB or provider call, exempt from the global rate limit (container healthchecks). 200 exactly `{"status":"ok"}`.

### GET /api/health (API-16, FR-46)
Reads today's coach budgets from Postgres, so it is under the global per-IP rate limit (unlike `/api/healthz`).
200
```json
{ "status": "ok", "version": "dev",
  "coach": [
    { "name": "local", "kind": "openai_compatible", "model": "llama3.1:8b", "reachable": true, "lastLatencyMs": 840, "budgetRemaining": null },
    { "name": "rules", "kind": "rules", "model": null, "reachable": true, "lastLatencyMs": 0, "budgetRemaining": null } ] }
```
`reachable`: last call outcome in this process (`null` before any call, D-9). `budgetRemaining`: requests left today
(UTC) for providers with a daily cap, `0` once either the request or the token cap is reached, `null` for providers
without a cap (local, rules). `fake` (tests only) is capped like a hosted provider (EC-12, D-18). Never URLs, tokens or keys (AC-20).

### GET /api/config (D-11)
200 `{ "appName": "Pulsewise", "registrationMode": "open" | "invite" | "closed" }`. `appName` defaults to "Pulsewise" (`APP_NAME`) [CR-2.1].

### POST /api/auth/register (API-1) and POST /api/auth/login (API-2) — removed [CR-1.3]
404 `NOT_FOUND` (`{ "error": { "code": "NOT_FOUND", "message": "Not found", "details": [] } }`) in every registration
mode since the ST-25 cut-over. One email flow (`/api/auth/email/start` + `/api/auth/email/verify`) signs in or creates
the account; invite and closed modes apply when it would create one.

### POST /api/auth/refresh (D-6, NFR-15) — changed [CR-1.4]
Cookie only (CR-1.4): no body, no `Authorization` header;
needs the `pw_refresh` cookie and `content-type: application/json`. 200
`{ "token": "<new jwt>", "user": { "id", "email", "createdAt" } }` and a new `Set-Cookie` (the old refresh token is
rotated; expiry slides to now + 90 days). 401 `UNAUTHENTICATED` when the cookie is missing, unknown, expired or
revoked; a rotated token reused more than 10 s after its rotation also revokes every token of that login (D-46).
429 `RATE_LIMITED`: 600 per hour per IP (`AUTH_REFRESH_IP_LIMIT_PER_HOUR`; every call with a cookie counts, high
enough for a shared NAT where every page load of every signed-in user refreshes) and 60 per hour per login, i.e.
refresh-token family (`AUTH_REFRESH_FAMILY_LIMIT_PER_HOUR`); a refused call does not rotate the cookie. 400 `VALIDATION_ERROR` when the cookie is sent
without a JSON `content-type`. When both a cookie and an `Authorization` header are sent, the cookie form answers.
The web app calls it at load (401 = guest), every 30 minutes and before a
workout, single-flight across tabs.

The password-era Bearer form (D-6) is gone: a request with only `Authorization: Bearer <token>` and no cookie is
401 `UNAUTHENTICATED`.

### POST /api/auth/email/start [CR-1.1]
Public. Request `{ "email": string ≤254 valid, "inviteCode"?: string ≤64 | null }`.
202 `{ "sent": true }` — the same status and body whether or not the email has an account, in every registration
mode. Sends one email with a 6-digit code and a link `<PUBLIC_BASE_URL>/login/link#token=<token>`. Code and link
expire after 10 minutes (`LOGIN_CODE_TTL_MIN`), are single use (using one consumes both), and are stored only as
hashes; a new start invalidates the previous code for that email. The invite code (if any) is kept, hashed, for verify.
Errors: 400 `VALIDATION_ERROR` · 429 `RATE_LIMITED` (5 starts per email per hour, 20 per IP per hour; every
attempt counts) · 500 `INTERNAL` when the mail transport fails (generic message). The code row is committed before
the email is sent (a slow mail server holds no database connection); when sending fails the new code is invalidated
and the code it replaced is valid again (unless another start replaced it meanwhile), so an earlier email still works.

### POST /api/auth/email/verify [CR-1.2]
Public. Request `{ "email": string, "code": "6 digits" }` or `{ "token": string ≤128 }` (from the link; exactly one form).
200 `{ "token": "<jwt>", "user": { "id", "email", "createdAt" }, "created": false | true }` and
`Set-Cookie: pw_refresh=<token>; HttpOnly; SameSite=Strict; Path=/api/auth; Max-Age=7776000` (+ `Secure` on HTTPS).
The account is created on the first verify for an email (`created: true`, email stored lower-case).
Errors: 400 `VALIDATION_ERROR` · 401 `CODE_INVALID` (wrong, expired, used or superseded code or link; one message;
the 5th wrong code burns the code) · when an account would be created: 400 `INVITE_REQUIRED` (mode `invite`, no code
at start), 422 `INVITE_INVALID` (unknown, expired or used up), 403 `REGISTRATION_CLOSED` (mode `closed`) · 429
`RATE_LIMITED` (30 per 15 min per IP). Invite use and user insert are one transaction (D-12).

### POST /api/auth/logout [CR-1.4]
Needs the `pw_refresh` cookie and `content-type: application/json`; no body. 204, the refresh token's whole login
(family) revoked and the cookie cleared (`Max-Age=0`). Without a valid cookie still 204 (idempotent). 400
`VALIDATION_ERROR` without a JSON `content-type`.

---

## Me

### GET /api/me/profile (API-3)
200
```json
{ "displayName": "Ana", "experience": "beginner", "goal": "general_fitness", "daysPerWeek": 3, "sessionMinutes": 30,
  "heightCm": null, "weightKg": null, "settings": {}, "safetyAcceptedAt": "2026-12-07T10:00:00.000Z",
  "onboardingComplete": true }
```
Before the first PUT every profile field is `null`, `settings` is `{}`. `onboardingComplete` = safety accepted and a
profile saved.

### PUT /api/me/profile (API-4, FR-4, FR-25)
Request (all required except the optional ones): `displayName` 1–50 (trimmed), `experience`, `goal`,
`daysPerWeek` int 2–5, `sessionMinutes` int 15–60, `heightCm` int 120–220 or null (optional), `weightKg` number
35–250 or null (optional), `settings` object (optional; ≤ 8 KB serialised; known keys below, unknown keys stripped).
200 the full profile (GET shape). Omitted `settings` keeps the stored settings. Errors 400, 401.

`settings` keys (all optional): `voice: { muted: boolean, volume: number 0–1, voiceName: string ≤100 | null,
speakReps: boolean }`, `camera: { mirror: boolean }`, `voiceInput: { enabled: boolean }`,
`developer: { modelVariant: "lite"|"full", showOverlay: boolean }`, `exercise: { pushupVariant: "full"|"knees" }`
(knees variant moves the push-up body-line anchor from ankle to knee, D-19).

### POST /api/me/safety (API-5, FR-2, FR-3)
Request `{ "accepted": true, "answers": { "heartCondition", "chestPain", "dizziness", "boneJointProblem", "bloodPressureMedication", "otherReason", "pregnant": boolean (all 7 required) }, "clearanceAcknowledged": boolean (optional, default false) }`.
200 `{ "safetyAcceptedAt": "…", "anyYes": false, "clearanceAcknowledged": false }`.
Errors: 400 (`accepted` not `true`, missing key, non-boolean) · 422 `CLEARANCE_REQUIRED` (any answer true and
`clearanceAcknowledged` not true) · 401. Each call stores a new row; the latest is current.

### DELETE /api/me (API-19, FR-49) — body changed [CR-1.5]
Request `{ "code": "6 digits" }`, a fresh code from `POST /api/auth/email/start` for the user's own email. 204, every row owned by the user deleted (cascade), every refresh token revoked, cookie cleared.
Errors 400 `VALIDATION_ERROR` (no code), 401 `UNAUTHENTICATED` (no token), 401 `CODE_INVALID`, 429 `RATE_LIMITED`.
The password form `{ "password" }` is gone: it is 400 `VALIDATION_ERROR` (the account stays).

### POST /api/me/import [CR-1.9]
User. Uploads browser (guest) data once after the first sign-in (CR-1.9); the web app sends it in batches of at most
5 sessions and about 250 KB (the first batch carries `profile`, `safety` and `settings`) and then removes from the
browser only what was moved. Request:
`{ "profile"?: <PUT /me/profile body>, "safety"?: <POST /me/safety body>, "settings"?: <PUT /me/profile settings,
≤ 8 KB>, "sessions": [ ≤ 5 × { "clientId": uuid, "status": "in_progress" | "completed", "startedAt", "completedAt"?,
"blocks", "summary"?: { "bullets" }, "sets": [ ≤ 25 × <POST /sessions/:id/sets body> + "clientId": uuid ] } ] }`;
body ≤ 268 KB (5 × 50 KB + 12 KB), else 413 `PAYLOAD_TOO_LARGE`.
200 `{ "sessions": [{ "clientId", "id", "imported": true | false }], "profileFieldsFilled": ["displayName", …],
"safetyImported": true | false }`. Idempotent: a session whose `clientId` was already imported for this user is not
added again (`imported: false`, its server `id`); sets it did not have yet are added (same `(exercise, setNumber)`
skip rule), and an imported `in_progress` session sent again as `completed` is completed (another tab finished the
guest workout after the first import). Server profile fields that are already set win; only null ones are filled.
Settings (`settings` and `profile.settings`, the profile's winning) fill only top-level keys the account's profile does
not have, and only while the merged settings stay within 8 KB (a key that would not fit is left out); without a
profile on either side they are not stored. Imported sessions have `planId`, `week` and `sessionIndex` `null` and never
count toward plan progress. At most 50 imported sessions per account in total (the guest store's own cap); a batch
that would go over is refused whole.
Errors 400 `VALIDATION_ERROR` (same limits as the live endpoints), 401, 413 `PAYLOAD_TOO_LARGE`, 422
`CLEARANCE_REQUIRED`, 422 `IMPORT_LIMIT_REACHED` (`details: [{ "limit": 50, "imported": <n> }]`), 429 `RATE_LIMITED`
(30 per hour per user).

---

## Exercises

### GET /api/exercises (API-6, FR-5, FR-6, FR-41)
200 `{ "items": [ExerciseDefinition × 5] }` in FR-5 order, served from `shared/exercises/`.
```json
{ "id": "squat", "name": "Bodyweight squat", "view": "side", "mode": "reps",
  "primaryAngle": { "joints": ["hip","knee","ankle"], "down": 100, "up": 160 },
  "requiredLandmarks": ["left_shoulder", "…"], "anchor": "hip",
  "keyframes": { "top": { "knee": 175, "hip": 175, "torsoLean": 5, "shoulder": 0, "elbow": 180 }, "bottom": { "knee": 90, "hip": 80, "torsoLean": 40, "shoulder": 90, "elbow": 180 } },
  "formPoints": ["Keep your chest up", "Heels stay down", "Knees track over toes"],
  "rules": [ { "id": "forward_lean", "name": "Excessive forward lean", "metric": "torso_from_vertical", "op": ">", "threshold": 50, "phase": "bottom", "minDurationMs": 0, "severity": "warn", "cue": "Chest up" } ] }
```
Plank has `"mode": "hold"` and `"hold": { "metric": "body_line", "min": 160, "max": 195 }` instead of up/down.
`anchor` is `"hip" | "wrist" | "ankle"` (the ghost joint pinned to the user). A keyframe is `{ torsoLean?, hip?, knee?, shoulder?, elbow? }` in degrees (forward-kinematics angles; push-up, plank and bridge torso ≈ 90). `requiredLandmarks` are MediaPipe names (all 33 are valid); left/right entries mean "at least one full side visible".
Optional flags read by the web counter: `"alternating": true` (lunge only: each rep belongs to the leg in front, counted per side) and `"startsAt": "top" | "bottom"` (glute bridge `"bottom"`: the first rep may start at the bottom; absent on the others = `"top"`). Push-up also has `variants.knees` `{ bodyLineJoints, requiredLandmarks }` (knees-down, D-19).
`frontRules` (squat and lunge only, same shape as `rules`) [CR-4.5]: rules judged on a camera facing the user, `knees_caving` (metric `knee_ankle_width_ratio`, squat) and `leaning_sideways` (metric `side_lean`). Their ids are accepted wherever a rule id is (set logs, summaries).
The `all`-exercise `jerky_movement` rule (`primary_angle_velocity > 250`, `stop`) is included in every exercise's rules.

---

## Plans

### GET /api/plans/active (API-7, FR-27)
200 Plan:
```json
{ "id": "uuid", "source": "template", "goal": "general_fitness", "createdAt": "…",
  "progress": { "currentWeek": 1, "todaySessionIndex": 0 },
  "weeks": [ { "week": 1, "sessions": [ { "index": 0, "blocks": [
    { "exerciseId": "squat", "sets": 2, "targetReps": 8, "restSeconds": 60 },
    { "exerciseId": "plank", "sets": 2, "targetSeconds": 20, "restSeconds": 60 } ] } ] } ] }
```
`source`: the model provider that answered (`local`, `hosted`, `fake`, …), or `"template"` when the plan came from
the built-in template (every model failed or returned invalid output twice, or only `rules` is configured) (FR-28, D-7).
`progress` (D-20): `currentWeek` = min(4, floor((now − createdAt) / 7 days) + 1); `todaySessionIndex` = lowest session
`index` in that week with no `completed` session for (plan, week, index), or `null` when the week is done. A block has exactly one of `targetReps` (reps exercises) or
`targetSeconds` (plank). Errors: 404 `NO_ACTIVE_PLAN`, 401.

### POST /api/coach/plan (API-8, FR-28, LLM-1)
No body. Uses the stored profile. 201 Plan (as above), now the active plan; the previous active plan becomes
inactive (kept). The coach answer is validated and week-over-week targets are repaired into ±20% (D-33); an
unusable answer becomes the template plan. The user row is locked (`FOR NO KEY UPDATE`) while the plan is replaced; a token whose account was deleted gets 401 `UNAUTHENTICATED`, not `PROFILE_REQUIRED`. Concurrent calls leave exactly one active plan (EC-10). Errors: 422 `PROFILE_REQUIRED` (no saved
profile), 429 `RATE_LIMITED` (FR-36), 401 (also for a deleted account). Counts toward the per-user coach limit.

---

## Sessions

### POST /api/sessions (API-9)
Request `{ "planId": uuid, "week": int 1–4, "sessionIndex": int ≥ 0 }`.
201 `{ "id", "planId", "week", "sessionIndex", "status": "in_progress", "blocks": [...copied from the plan...],
"startedAt", "completedAt": null }`.
Errors: 400 · 404 (plan not the user's, or week/sessionIndex not in it) · 422 `SAFETY_NOT_ACCEPTED` ·
422 `PLAN_NOT_ACTIVE` (EC-14) · 401 · 429 `RATE_LIMITED` (20 starts per hour per user, `SESSION_START_HOURLY_LIMIT`, fixed UTC clock hour).

### GET /api/sessions (API-10)
`?limit&offset`. Limited to 120 requests per minute per user and, separately, 120 per minute per IP (`LIST_USER_MINUTE_LIMIT`, `LIST_IP_MINUTE_LIMIT`); over either limit: 429 `RATE_LIMITED` with `retryAfterSeconds`. 200 `{ "items": [SessionListItem], "total", "limit", "offset" }`, newest `startedAt` first.
SessionListItem: `{ "id", "week", "sessionIndex", "status", "startedAt", "completedAt", "exerciseIds": [], "setCount", "totalReps", "totalHoldSeconds" }`.
`exerciseIds` are the session's planned exercises (from its copied blocks, in order, no repeats); `setCount`, `totalReps` (sum of `repsDone`) and `totalHoldSeconds` (sum of `holdSeconds`) count the logged sets. `limit` 1–100 and `offset` ≥ 0, plain digits only, else 400.

### GET /api/sessions/:id (API-11)
200 Session + `"sets": [SetLog]` (ordered by `createdAt`) + `"summary": { "bullets": [], "source" } | null`.
A session imported from guest mode (`POST /api/me/import`, CR-1.9) has `planId`, `week` and `sessionIndex` `null`
(also in `GET /api/sessions` items); it lists, loads, completes and deletes like any other session.

### POST /api/sessions/:id/sets (API-12, FR-22, FR-29)
Request:
```json
{ "exerciseId": "squat", "setNumber": 1, "targetReps": 10, "repsDone": 9, "repsLeft": null, "repsRight": null,
  "partialReps": 1, "holdSeconds": 0, "avgRepMs": 2100, "topFormIssue": "shallow_rep",
  "reps": [ { "durationMs": 2050, "minAngle": 92.5, "maxAngle": 171.0, "rules": ["shallow_rep"] } ],
  "rpe": 6, "pain": "none" }
```
Limits: `setNumber` 1–5; exactly one of `targetReps` 3–20 / `targetSeconds` 10–90 matching the exercise mode;
`repsDone`, `partialReps`, `repsLeft`, `repsRight` 0–200; `holdSeconds` 0–600; `avgRepMs` 0–60000; angles 0–360;
`reps` ≤ 200 items, each `rules` ≤ 12 known rule ids of that exercise; `topFormIssue` a rule id of that exercise or
null; `rpe` int 1–10; body ≤ 50 KB (413 `PAYLOAD_TOO_LARGE` above).
The web client builds this body with `toSetLogBody(summary, { setNumber, target…, rpe, pain })` (`web/src/vision/core/setSummary.ts`): `holdSeconds` is 0 for reps exercises, `avgRepMs` 0 when the set has no reps, `reps` items carry only `durationMs`, `minAngle`, `maxAngle`, `rules` (no `side`). The client clamps to the limits above (`avgRepMs` ≤ 60000, `holdSeconds` ≤ 600, `repsDone`/`partialReps`/`repsLeft`/`repsRight` ≤ 200, `reps` ≤ 200 items) so the API always accepts the body.
201 SetLog = request fields + `{ "id", "sessionId", "createdAt", "recommendation": null }`. `repsLeft`/`repsRight` are `null` when omitted; only the target key that was sent (`targetReps` or `targetSeconds`) is present. Unknown fields are dropped.
A set is saved once per (session, exercise, `setNumber`): a retry gets 409 `SET_EXISTS` and the first write is kept, so the client treats 409 as saved (D-17). On a completed session a retry of an already saved set still gets 409 `SET_EXISTS` (so the client counts it saved, EC-9); a new set gets 422 `SESSION_COMPLETED`. An `exerciseId` that is not in the session's blocks, or a `setNumber` above that block's `sets`, is 400 `VALIDATION_ERROR` with `details[].path` `/exerciseId` or `/setNumber`.
Errors: 400 · 404 · 409 `SET_EXISTS` (same session, exercise, set number) · 422 `SESSION_COMPLETED` · 401.

### POST /api/sessions/:id/complete (API-13)
200 Session with `status: "completed"`, `completedAt`. Repeat calls return the same session unchanged (idempotent).

### DELETE /api/sessions/:id (API-18, FR-49)
204; set logs deleted with it. 404 for others' sessions.

---

## Coach

`POST /api/coach/plan`, `/next-set` and `/summary` count toward the per-user limit (30 per fixed UTC clock hour,
`COACH_USER_HOURLY_LIMIT`, stored in Postgres; `retryAfterSeconds` = seconds until the hour ends) and return
`source`. `GET /api/coach/status` does not count. A next-set request whose set logged `pain: "pain"` is the exception:
it is answered by code (source `rules`), never calls the coach, never counts toward any limit and so is never 429.

### POST /api/coach/next-set (API-14, FR-30, FR-31, LLM-2)
Request `{ "sessionId": uuid, "exerciseId", "setNumber": int 1–5 }` — the set just logged.
200
```json
{ "action": "continue", "targetReps": 11, "restSeconds": 60, "message": "Nice control. One more rep next set.",
  "clamped": false, "clampedBy": [], "source": "rules" }
```
Plank answers `targetSeconds` instead of `targetReps`. Pain → `{ "action": "stop_exercise", "message": "<fixed rest
message>", "clamped": true, "clampedBy": ["pain_stop"], "source": … }` with no targets and no `restSeconds`.
Always `clamped` = `clampedBy.length > 0`. The step reference is never the client-logged target: set 1 steps from the
session's plan block target; a later set from the previous set's stored recommendation target, else the plan block
target. The form-rule share is computed server-side from the logged `reps` (highest per-rule count over total reps or
hold windows); the client's `topFormIssue` is not used for it. A model `stop_exercise` without a pain answer is not
honoured (it becomes "no change", `model_stop_ignored`). If the request is aborted during the coach call nothing is stored. The
message is the model's when nothing was clamped, else re-selected from the final numbers. The recommendation is
stored on the set log (`recommendation`: this same body). Errors: 400 · 404 (session or that set not found) · 422 `EXERCISE_STOPPED` (an earlier set of
this exercise in this session got `stop_exercise` or logged `pain`) · 429 · 401.

Clamp rule names (`clampedBy`): `pain_stop`, `mild_discomfort_no_increase`, `max_step_reps`, `max_step_hold`,
`bounds_reps`, `bounds_hold`, `bounds_rest`, `bounds_sets`, `no_increase_conditions`, `required_decrease`, `model_stop_ignored`.

### POST /api/coach/summary (API-15, FR-32, LLM-3)
Request `{ "sessionId": uuid }`. 200 `{ "bullets": [3–5 strings ≤ 160 chars], "source" }`, stored on the session.
While the session is in progress a repeat call regenerates and replaces the stored summary (sets may have been added);
once it is `completed` the stored summary is final and is returned without a coach call (it does not count toward the
limit). A session with a stored summary also returns it in `GET /api/sessions/:id`. Errors: 422 `NO_SETS`, 404, 429, 401.

### POST /api/coach/understand [CR-3.1–CR-3.5]
User (401 without a token; guests never call it). Reads one spoken answer to a post-set question. Request
`{ "question": "rpe" | "pain" | "painDetail" | "next", "transcript": string, "exerciseId"?: FR-5 id }`; control and
invisible characters are replaced by spaces and trimmed, then 1–200 characters are required (400 otherwise).
200
```json
{ "effort": null, "pain": "pain", "painLocation": "knee", "side": "left", "next": null, "command": null,
  "confidence": 0.85, "source": "hosted" }
```
`effort` int 1–10 · `pain` `none|mild_discomfort|pain` · `painLocation` one of `neck, shoulder, upper_back,
lower_back, chest, arm, elbow, wrist, hand, hip, groin, thigh, hamstring, knee, calf, shin, ankle, foot, abdomen,
head, other` · `side` `left|right|both` · `next` `nextSet|nextExercise|finish` · `command` `repeat|stop|skip` · each
or `null`. When the feature is off (`COACH_UNDERSTAND_ENABLED=no` or rules only), the model fails, times out or
answers outside the schema, the answer is all `null` with `confidence: 0` and `source: "rules"`: the browser's
phrase rules decide. Limits (not the coach limit above): `COACH_UNDERSTAND_IP_MINUTE_LIMIT` (30 per IP per minute),
`COACH_UNDERSTAND_USER_HOURLY_LIMIT` (120), `COACH_UNDERSTAND_USER_DAILY_LIMIT` (400 per UTC day); over → 429
`RATE_LIMITED` with `Retry-After`. A refused-by-kill-switch call counts toward nothing. Errors: 400 · 401 · 429.

### GET /api/coach/status (D-11, FR-47)
User (401 without a token). Never counts toward the coach limits. 200 `{ "runsOn": "local" | "hosted" | "rules", "label": "Built-in rules" | "Local model" | "Hosted model (<label>)",
"sendsDataToProvider": boolean }`. `runsOn`: first provider in the chain whose last call did not fail (`reachable`
`null` = unknown counts as reachable) and still has budget today. `sendsDataToProvider`: true whenever any hosted provider is configured in
`COACH_PROVIDERS`, reachable or not (FR-2 disclosure). Both are extensions to the spec (D-11).
[CR-3.6] Also `"understandsSpeech": boolean` (understanding is on and its chain has a model provider; the browser
calls `/coach/understand` only then) and `"sendsTranscriptToProvider": boolean` (true when one of those providers
is hosted: the disclosure for spoken-answer text).

---

## Camera links [CR-4]

Phones as extra cameras. No account: each end proves itself with its own token. Limits are per IP (IPv6: per /64).

### POST /api/camera-links [CR-4.1]
No body. 201
```json
{ "hostToken": "43 characters", "joinToken": "43 characters", "maxPhones": 2, "expiresAt": "2026-12-22T19:00:00.000Z" }
```
The link lives `CAMERA_LINK_TTL_MINUTES` (180). The QR code holds `<origin>/camera#<joinToken>`. Errors: 429 `RATE_LIMITED`
(`CAMERA_LINK_CREATE_IP_LIMIT_PER_HOUR`, 30).

### POST /api/camera-links/join [CR-4.1, CR-4.2]
Body `{ "joinToken": string }` (43 base64url characters). 201 `{ "phoneToken": "43 characters", "slot": 1 | 2, "expiresAt": "…" }`.
Errors: 400 `VALIDATION_ERROR`, 404 `NOT_FOUND` (unknown, expired or ended), 409 `CAMERA_LINK_FULL` (two phones already),
429 `RATE_LIMITED` (`CAMERA_LINK_JOIN_IP_LIMIT_PER_HOUR`, 60).

### GET /api/camera-links/socket (WebSocket) [CR-4.3, CR-4.7]
JSON text messages, at most 4 KB. The first must be a hello within `CAMERA_LINK_HELLO_TIMEOUT_MS` (5000). Types are in
`shared/camera-link.ts`.

| Direction | Message |
|---|---|
| host → server | `{ "t": "hello", "role": "host", "token" }` · `{ "t": "status", "phase": "idle" \| "setup" \| "calibrating" \| "counting" \| "ended" }` · `{ "t": "remove", "slot" }` · `{ "t": "end" }` |
| phone → server | `{ "t": "hello", "role": "phone", "token" }` · `{ "t": "frame", "ts", "a", "n", "b", "p" }` · `{ "t": "leave" }` |
| server → host | `{ "t": "ready", "role": "host", "phones": [{ "slot", "online" }] }` · `{ "t": "phones", "phones" }` · `{ "t": "frame", "slot", "ts", "a", "n", "b", "p" }` |
| server → phone | `{ "t": "ready", "role": "phone", "slot", "hostOnline", "phase" }` · `{ "t": "host", "online" }` · `{ "t": "status", "phase" }` |

A frame: `ts` phone clock in ms, `a` width / height, `n` people seen (0-2), `b` brightness in thousandths or null, `p` 99
integers (x, y, visibility of 33 landmarks, thousandths) or null. Frames are passed to that link's host only, never stored.

Close codes: 4400 message not in the protocol · 4401 unknown or expired token · 4403 removed by the workout · 4408 no hello ·
4409 the same token connected again · 4410 the workout ended or the link expired · 4429 too many connections or messages. More
than 40 messages a second (burst 60) are dropped. Connections: `CAMERA_LINK_MAX_SOCKETS_PER_IP` (20) and
`CAMERA_LINK_MAX_SOCKETS` (600).

## Error codes
`VALIDATION_ERROR` 400 · `INVITE_REQUIRED` 400 · `UNAUTHENTICATED` 401 · `INVALID_CREDENTIALS` 401 · `CODE_INVALID` 401 ·
`REGISTRATION_CLOSED` 403 · `NOT_FOUND` 404 · `NO_ACTIVE_PLAN` 404 · `EMAIL_TAKEN` 409 · `SET_EXISTS` 409 ·
`PAYLOAD_TOO_LARGE` 413 · `INVITE_INVALID` 422 · `CLEARANCE_REQUIRED` 422 · `PROFILE_REQUIRED` 422 ·
`SAFETY_NOT_ACCEPTED` 422 · `PLAN_NOT_ACTIVE` 422 · `SESSION_COMPLETED` 422 · `EXERCISE_STOPPED` 422 · `NO_SETS` 422 · `IMPORT_LIMIT_REACHED` 422 ·
`RATE_LIMITED` 429 · `INTERNAL` 500.

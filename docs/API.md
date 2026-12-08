# API contract

Derived from SPEC.md §5–§6 (v2). The API mounts every route under `/api` in every profile (D-4), so the paths below
are written with the prefix. JSON only. Auth: `Authorization: Bearer <token>` (HS256 JWT, `exp` 1 h, D-6).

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
200 `{ "appName": "Health", "registrationMode": "open" | "invite" | "closed" }`.

### POST /api/auth/register (API-1, FR-1, FR-43)
Request `{ "email": string ≤254 valid, "password": string 8–128, "inviteCode"?: string ≤64 | null }` (empty, whitespace-only
or `null` = missing; codes are matched case-insensitively with whitespace ignored).
201 `{ "token": "<jwt>", "user": { "id": "uuid", "email": "a@b.com", "createdAt": "…" } }` (email stored lower-case).
Errors: 400 `VALIDATION_ERROR` · 400 `INVITE_REQUIRED` (mode `invite`, no code) · 422 `INVITE_INVALID` (unknown, expired
or used up; one message) · 403 `REGISTRATION_CLOSED` (mode `closed`) · 409 `EMAIL_TAKEN` · 429 `RATE_LIMITED`
(5 per hour per IP, AB-3).
The token carries `authTime` (first login); refresh is refused after 12 h from `authTime` (D-6). Check order: validation → mode (`closed` → 403) → per-IP
limit (every attempt that reaches it counts) → invite → email uniqueness; the invite use and the user insert are one transaction, so a failed insert does not burn a use (D-12).

### POST /api/auth/login (API-2)
Request `{ "email", "password" }` (same limits; any length password over 128 → 400). 200 `{ "token", "user" }`.
Errors: 400 · 401 `INVALID_CREDENTIALS` (same message for unknown email and wrong password) · 429 `RATE_LIMITED`
(every attempt counts: 10 per 15 min per IP and, separately, 10 per 15 min per email, AB-4). Works in every registration mode.

### POST /api/auth/refresh (D-6, NFR-15)
Authenticated, no body. 200 `{ "token": "<new jwt>" }` with a fresh 1 h expiry and the same `authTime`. 401 `UNAUTHENTICATED` when the
token is invalid or expired, more than 12 h have passed since `authTime`, or the user no longer exists. The web app calls it every 30 minutes and before starting a workout.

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

### DELETE /api/me (API-19, FR-49)
Request `{ "password" }`. 204, every row owned by the user deleted (cascade). Errors 400, 401 `INVALID_CREDENTIALS`, 429 `RATE_LIMITED` (10 attempts per user per 15 min).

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

### GET /api/coach/status (D-11, FR-47)
User (401 without a token). Never counts toward the coach limits. 200 `{ "runsOn": "local" | "hosted" | "rules", "label": "Built-in rules" | "Local model" | "Hosted model (<label>)",
"sendsDataToProvider": boolean }`. `runsOn`: first provider in the chain whose last call did not fail (`reachable`
`null` = unknown counts as reachable) and still has budget today. `sendsDataToProvider`: true whenever any hosted provider is configured in
`COACH_PROVIDERS`, reachable or not (FR-2 disclosure). Both are extensions to the spec (D-11).

---

## Error codes
`VALIDATION_ERROR` 400 · `INVITE_REQUIRED` 400 · `UNAUTHENTICATED` 401 · `INVALID_CREDENTIALS` 401 ·
`REGISTRATION_CLOSED` 403 · `NOT_FOUND` 404 · `NO_ACTIVE_PLAN` 404 · `EMAIL_TAKEN` 409 · `SET_EXISTS` 409 ·
`PAYLOAD_TOO_LARGE` 413 · `INVITE_INVALID` 422 · `CLEARANCE_REQUIRED` 422 · `PROFILE_REQUIRED` 422 ·
`SAFETY_NOT_ACCEPTED` 422 · `PLAN_NOT_ACTIVE` 422 · `SESSION_COMPLETED` 422 · `EXERCISE_STOPPED` 422 · `NO_SETS` 422 ·
`RATE_LIMITED` 429 · `INTERNAL` 500.

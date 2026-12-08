# Health (first module: FormCoach) — Product Specification

Repository: `pulsewise` · Public URL: `https://health.zilpelwar.com`

Version 2 · 2026-12-07 · Owner: Ankur

Converted from FormCoach spec v1 (multi-user edition) into the harness template. Requirement ids `FR-1`–`FR-48`,
`NFR-1`–`NFR-13` and `AC-1`–`AC-15` keep their v1 numbers and meaning. Ids added in this version (`API-n`, `UI-n`,
`DM-n`, `LLM-n`, `ML-n`, `MED-n`, `INT-n`, `EC-n`, `AB-n`, `AC-16`+) restate or complete v1 content in the template's shape.
Lines tagged `(assumed)` were not in v1 and are proposed defaults the owner can change.

## 0. Requirement ids

`FR-n` functional · `DM-n` data · `API-n` endpoints · `UI-n` screens · `LLM-n` coach model behaviour ·
`ML-n` on-device pose model · `MED-n` camera and microphone · `INT-n` integrations · `NFR-n` non-functional · `EC-n` edge cases ·
`AB-n` abuse cases · `AC-n` acceptance.

Id pattern for the audit: `(FR|DM|API|UI|LLM|ML|MED|INT|NFR|EC|AB|AC)-[0-9]+`.

## 1. Capabilities

| Capability | Answer | Notes |
|---|---|---|
| UI | yes | React web app; nine screens (§7). The Workout screen is immersive |
| API | yes | Fastify API for the UI, served under `/api` in every deployed profile (§6) |
| Database | postgres | users, profiles, plans, sessions, set logs, invite codes, usage counters (§12) |
| Auth | password | email + password, token sessions; registration mode open / invite / closed (FR-1, FR-43) |
| LLM | yes | coach model between sets only: plan, next-set, summary, through a provider chain ending in deterministic `rules` (§8) |
| Media | camera, microphone | live camera capture for pose tracking; optional microphone for voice commands. Nothing is recorded or uploaded (§9) |
| ML | browser | MediaPipe Pose Landmarker running in the browser (§8b) |
| Background jobs | no | |
| Realtime | no | all per-frame work is local to the browser; no server push |
| Integrations | coach model providers | OpenAI-compatible chat completions endpoints (local Ollama in dev, hosted in prod) (§11) |

## 2. Summary

Health is a personal health web app served at `https://health.zilpelwar.com`. Its first module, FormCoach, is a
browser-based fitness coach for beginners: the user stands in front of a laptop webcam; the app detects their body
pose in real time, draws a target "ghost" pose over them, flags unsafe or incorrect form, counts repetitions, speaks
short cues, and adjusts the workout plan from the user's effort and pain feedback after each set. Later health
features will sit beside it, so shared parts (accounts, profile, safety notice, settings shell, deployment) are
feature-neutral and fitness-specific parts live in their own module (FR-48).

This is a learning and portfolio project, not a commercial or medical product. Accuracy targets are "good enough
to coach a beginner safely on five basic exercises", not clinical.

Goals (v1):
1. Real-time pose tracking in the browser from one webcam with no video or audio leaving the device (NFR-1, AC-6).
2. Five exercises with setup check, ghost overlay, form rules, rep counting or hold timing, and voice cues
   (FR-5–FR-26), with rep counts exact on ≥ 90% of labelled clips (NFR-4).
3. A coaching layer that builds a 4-week beginner plan, adjusts each next set within code-enforced safety bounds,
   and summarises each session (FR-27–FR-36), answering even when no model is reachable (`rules` provider).
4. Workout history saved per user (FR-22, FR-29, UI-8).
5. Usable by invited people from their own browsers at `https://health.zilpelwar.com` with no dependency on the
   developer's machine being on (FR-34, FR-42–FR-47).

### Architecture

| Part | Runs where | Responsibility |
|---|---|---|
| Vision engine | Browser (web UI) | Camera capture, pose model, smoothing, angle maths, setup check, form rules, rep counter, overlay drawing |
| Voice | Browser | Spoken cues via the browser's built-in speech synthesis; optional speech recognition commands |
| Backend | Server container | Users, profiles, plans, sessions, set logs, invite codes, usage counters, and the coach endpoints that call the model |
| Coach model | Behind the backend | Plan generation, next-set adjustment, session summary. Never in the real-time loop. Local open-weights model in development, hosted open-weights model in production, built-in rules as the last fallback (FR-33) |

Production is one origin: `https://health.zilpelwar.com` serves the web UI at `/` and the backend API under `/api`.
The browser only ever talks to that origin; only the backend talks to the coach model. Each user's own browser and
GPU run the vision engine, so serving more users adds load only to the backend and coach model.

Design rule: anything that must happen every frame is deterministic browser code; the language model only runs
between sets.

## 3. Users, roles and flows

### Roles

| Role | Can |
|---|---|
| Visitor | See Login / Register; register when `REGISTRATION_MODE` allows it (FR-43) |
| User | Everything else, on their own data only. Every stored resource belongs to exactly one user |
| Operator (not an app role) | Runs the admin script that creates invite codes (FR-43) and sets env config. No admin API or screen exists |

### Flow A: first visit
1. Visitor opens `/register`, enters email, password and, in `invite` mode, an invite code → account created, user
   is signed in and sent to `/onboarding`.
2. Onboarding step 1: safety notice (FR-2) → user ticks acceptance → stored with timestamp.
3. Step 2: readiness questionnaire (FR-3) → any "yes" shows the doctor-clearance message and needs an extra
   acknowledgment.
4. Step 3: profile (FR-4) → saved → sent to Today (`/`), which offers "Create my plan".
5. User presses "Create my plan" → `POST /api/coach/plan` → Today shows today's session card.

### Flow B: a workout
1. Today → "Start workout" → `POST /api/sessions` → Workout screen `/workout/:sessionId`.
2. Exercise intro (FR-39) → "Start camera" → browser permission prompt → live video with skeleton.
3. Setup checklist (FR-12) passes for 1.5 s → calibration (FR-14) 2 s → counting starts; ghost, cues and rep count
   run live.
4. Set ends (FR-23) → Set feedback dialog: summary, RPE and pain (FR-29) → set saved (`POST /api/sessions/:id/sets`)
   → next-set recommendation shown (`POST /api/coach/next-set`) → rest timer → next set.
5. After the last block the user presses "Finish" → `POST /api/sessions/:id/complete` → `POST /api/coach/summary`
   → Session summary screen with totals and 3–5 coach bullet points.

### Flow C: pain during a set
1. User answers "pain" in Set feedback (or says "pain" with voice input on) → the recommendation is
   `stop_exercise` with the fixed rest message (FR-31) → that exercise is skipped for the rest of the session.

### Flow D: returning user
1. Login → Today. History lists past sessions; a session opens its summary. Plan shows the 4 weeks and
   "Regenerate plan". Settings edits profile, voice, camera and developer options and shows where the coach runs.

## 4. Scope

- **In this build:** FR-1–FR-49, NFR-1–NFR-15, API-1–API-19, UI-1–UI-9, DM-1–DM-9, LLM-1–LLM-3, ML-1, MED-1–MED-2, INT-1,
  EC-1–EC-14, AB-1–AB-7, AC-1–AC-20. Deployment config and docs for the three profiles (FR-34); a person deploys.
- **Out of scope:**
  - Native desktop or mobile apps (the vision core must stay portable, NFR-9).
  - Multiple cameras, 3D reconstruction, front-view squat (knee cave), exercises beyond the five in FR-5.
  - Medical diagnosis, injury rehab, nutrition or calorie tracking.
  - Payments, social features, coach marketplace, email sending (no verification or password-reset emails in v1)
    (assumed).
  - Server-side video or audio processing of any kind; recording or uploading media.
  - An in-browser LLM coach mode (WebLLM).
  - An admin web UI or admin API (invite codes come from a script).
  - Any other health module; only the seams for one (FR-48).

## 5. Functional requirements

### 5.1 Accounts, safety and profile
- **FR-1** A visitor can register with email and password and a registered user can log in; every stored resource
  belongs to one user. Registration is controlled by FR-43. Email: valid format, ≤ 254 chars, stored lower-case,
  unique (409 `EMAIL_TAKEN`). Password: 8–128 chars (assumed). Wrong email or password → 401 `INVALID_CREDENTIALS`
  with the same message for both cases.
- **FR-2** Before the first workout the user must accept a safety notice: the app is not medical advice, stop on
  pain, consult a professional if they have a medical condition, injury, or are pregnant. Acceptance is stored with
  a timestamp; workouts cannot start until it is accepted (`POST /api/sessions` → 422 `SAFETY_NOT_ACCEPTED`). When a
  hosted coach provider is configured, the notice also states that numeric set data (FR-30) is sent to that provider
  (FR-47).
- **FR-3** Onboarding asks a readiness questionnaire of 7 yes/no questions modelled on a standard pre-exercise
  screening: heart condition, chest pain at rest or during activity, dizziness or fainting, bone or joint problem
  made worse by exercise, blood pressure medication, other known reason not to exercise, currently pregnant. If any
  answer is yes, the app shows a "get clearance from a doctor first" message and requires an extra explicit
  acknowledgment before continuing (`POST /api/me/safety` without `clearanceAcknowledged: true` when any answer is
  yes → 422 `CLEARANCE_REQUIRED`). Answers are stored as booleans only.
- **FR-4** Profile fields: display name (1–50 chars), experience (`beginner` | `returning`), goal
  (`general_fitness` | `strength` | `mobility`), days per week (2–5), session length minutes (15–60), optional
  height in cm (120–220), optional weight in kg (35–250). Out-of-range values → 400 `VALIDATION_ERROR`. Height and
  weight are optional; the overlay does not depend on them (FR-14).

### 5.2 Exercise catalogue
Each exercise is defined in a data file (one JSON or TS object per exercise), not hard-coded in components, so
thresholds can be tuned without touching logic. Each definition has: id, name, required camera view, mode (`reps`
or `hold`), the primary angle that drives rep counting with its down/up thresholds, form rules, target keyframes
for the ghost overlay, anchor joint, the landmarks it needs, 2–3 key form points, and the cue text for each rule.

- **FR-5** The catalogue contains exactly these five exercises in v1:

| id | Name | Required view | Mode | Rep driver (default thresholds) |
|---|---|---|---|---|
| `squat` | Bodyweight squat | side | reps | knee angle (hip–knee–ankle): down < 100°, up > 160° |
| `pushup` | Push-up (knees allowed) | side | reps | elbow angle (shoulder–elbow–wrist): down < 90°, up > 155° |
| `lunge` | Forward lunge (alternating) | side | reps | front knee angle: down < 100°, up > 160° |
| `glute_bridge` | Glute bridge | side | reps | hip angle (shoulder–hip–knee): down < 130°, up > 165° |
| `plank` | Forearm plank | side | hold | body line (shoulder–hip–ankle) within 160°–195° counts as holding |

- **FR-6** Form rules per exercise (defaults; each has an id, a threshold, a severity `warn` or `stop`, and a cue):

| Exercise | Rule id | Rule | Default trigger | Severity | Cue |
|---|---|---|---|---|---|
| squat | `forward_lean` | Excessive forward lean | torso angle from vertical > 50° at bottom | warn | "Chest up" |
| squat | `heels_lifting` | Heels lifting | heel landmark rises > 3% of body height from its standing baseline | warn | "Keep your heels down" |
| squat | `shallow_rep` | Shallow rep | lowest knee angle between 100° and 130° | warn | "A bit deeper if it feels okay" |
| pushup | `hips_sagging` | Hips sagging | body line < 160° | warn | "Squeeze your glutes, hips up" |
| pushup | `hips_piking` | Hips piking | body line > 195° | warn | "Lower your hips" |
| pushup | `head_dropping` | Head dropping | ear below shoulder line by > 5% of body height | warn | "Look slightly ahead" |
| lunge | `torso_leaning` | Torso leaning | torso angle from vertical > 20° | warn | "Stay tall" |
| lunge | `knee_past_toes` | Front knee far past toes | front knee x beyond front toe x by > 8% of body height | warn | "Step a little longer" |
| glute_bridge | `over_arching` | Over-arching | shoulder–hip–knee > 195° at top | warn | "Don't over-arch, ribs down" |
| plank | `hips_sagging` | Hips sagging | body line < 160° for > 1 s | warn | "Lift your hips" |
| plank | `hips_too_high` | Hips too high | body line > 195° for > 1 s | warn | "Lower your hips a little" |
| all | `jerky_movement` | Rapid jerky movement | primary angle changes > 250°/s | stop | "Slow down and control the movement" |

  All thresholds are starting values and are adjustable in the exercise definitions. A `stop` rule pauses the set
  and asks the user whether they want to continue (Continue / End set).
- **FR-41** The catalogue served by `GET /api/exercises` and the one used by the vision engine come from the same
  source file (shared package or generated copy), so thresholds never drift between backend and browser. A test
  fails if the two differ.

### 5.3 Live workout: camera and model
- **FR-7** The Workout screen requests camera access only when the user presses "Start camera". It shows a distinct
  message for: permission prompt pending, permission denied (with how to re-enable), no camera found, camera in use
  by another app, and unsupported browser. Supported browsers: current Chrome and Edge on desktop; Safari and
  Firefox are best effort.
- **FR-8** Pose detection uses the MediaPipe Pose Landmarker (33 body landmarks with visibility scores) via the
  `@mediapipe/tasks-vision` package, GPU delegate with automatic fallback to CPU. The model file and WASM runtime are
  served by the app itself (copied into the web build at build time and pinned to one version), never fetched from a
  third-party CDN at runtime. Default model variant: `lite`; `full` selectable in a developer setting.
- **FR-9** Frames are processed on each new video frame (`requestVideoFrameCallback` where available, else
  `requestAnimationFrame`), skipping a frame if the previous inference is still running. Per-frame results are never
  stored in React state; drawing happens directly on a canvas layered over the video.
- **FR-10** Landmarks are smoothed with a One Euro filter (configurable min cutoff and beta) before any angle is
  computed. A landmark with visibility < 0.5 is treated as missing.
- **FR-11** When the front-facing camera is used the video and overlay are mirrored together so movement feels
  natural; all angle maths uses the unmirrored coordinates.

### 5.4 Setup check (before each set)
- **FR-12** Before counting starts, the app runs a setup check and shows a live checklist until all items pass for
  1.5 continuous seconds:
  1. One person detected (if more than one pose candidate, ask others to step out of frame).
  2. All landmarks this exercise needs are visible.
  3. Body fills 50%–90% of the frame height (cues: "step back" / "step closer").
  4. Orientation matches the required view. Side view: horizontal shoulder distance < 35% of torso length. Front
     view: > 60%. Cue: "Turn sideways to the camera" / "Face the camera".
  5. Lighting: average frame brightness above a configurable minimum (cue: "It's too dark").
- **FR-13** If tracking is lost during a set (required landmarks missing for > 1 s), counting pauses, the overlay
  shows "Can't see you clearly", and counting resumes automatically once setup items 2–4 pass again.

### 5.5 Target pose overlay ("ghost")
- **FR-14** Calibration: at the start of each set the user stands still for 2 seconds in the starting position. The
  app measures their own segment lengths (upper arm, forearm, torso, thigh, shin) in normalised image units and their
  standing hip-center position. These proportions, not height or weight, personalise the overlay.
- **FR-15** Each exercise defines target keyframes as joint angles (for example, squat bottom: knee 90°, hip 80°,
  torso lean 40°). The ghost skeleton is built by forward kinematics from the user's measured segment lengths,
  anchored at the user's live hip center (or wrist/foot anchor where the exercise needs it, as defined in the
  exercise file), so it moves with the user wherever they stand.
- **FR-16** The ghost shows the keyframe for the phase the user is moving toward (going down → bottom keyframe, going
  up → top keyframe), drawn as a semi-transparent outline in the accent colour. The user's own skeleton is drawn
  solid; joints involved in a currently failing rule are drawn in the danger colour, others neutral. A text label
  beside a failing joint repeats the cue (colour is never the only signal).
- **FR-17** A toggle hides the ghost; a second toggle hides the user skeleton (video only).

### 5.6 Rep counting and holds
- **FR-18** Rep counting is a state machine on the exercise's primary angle with hysteresis:
  `top` → (angle crosses down threshold) → `bottom` → (angle crosses up threshold) → `top` = one rep. The angle must
  stay past a threshold for at least 3 consecutive processed frames to change state (debounce).
- **FR-19** A movement that leaves `top`, gets within 30° of the down threshold but returns to `top` without
  reaching it is logged as a **partial rep**: not counted, cue "Not quite deep enough" at most once per set.
- **FR-20** For alternating exercises (lunge) reps are counted per side and the display shows left and right.
- **FR-21** For `hold` exercises (plank) a timer runs only while the hold condition is met; it pauses (and shows
  "paused") when form breaks for > 1 s or tracking is lost.
- **FR-22** Each completed rep records: duration in ms, minimum/maximum primary angle, and which form rules fired.
  The set summary shows rep count, partial reps, average rep duration, and the top form issue.
- **FR-23** The set ends when the target reps are reached, the hold target time is reached, the user presses
  "End set", or the user stays out of frame for 10 s (auto-end, with a confirmation).

### 5.7 Voice and audio
- **FR-24** Spoken cues use the browser's speech synthesis. Cue policy: at most one cue every 3 seconds; a given cue
  at most once per 10 seconds; `stop`-severity cues interrupt anything playing. Rep numbers are spoken on each
  completed rep unless the user turns rep counting voice off.
- **FR-25** A mute toggle, a volume slider and a voice picker (from the browser's available voices) are on the
  Workout screen and remembered per user (stored in the profile's settings, DM-2).
- **FR-26** Voice input is optional and off by default. When enabled it uses the browser's speech recognition to
  accept a fixed command set ("pause", "resume", "end set", "too easy", "too hard", "pain"). The settings screen
  states that in some browsers speech recognition audio is processed by the browser vendor's servers. Every voice
  command also has an on-screen button.

### 5.8 Plans and sessions
- **FR-27** A plan has weeks → sessions → exercise blocks (exercise id, sets, target reps or hold seconds, rest
  seconds). A user has at most one active plan.
- **FR-28** Plan generation: `POST /api/coach/plan` builds a 4-week beginner plan from the profile using the coach
  model (LLM-1). The model must return JSON matching a strict schema; the backend validates it and rejects or repairs
  anything outside the bounds in FR-31. If the model is unavailable or returns invalid output twice, the backend uses
  a built-in template plan for that goal and marks the plan `source: "template"`. The new plan replaces the active
  one (the old one is kept, inactive). Without a completed profile → 422 `PROFILE_REQUIRED`.
- **FR-29** After each set the user rates effort (RPE 1–10, with plain-language labels) and answers "Any pain?"
  (`none` / `mild_discomfort` / `pain`). The set log stores this together with the vision summary from FR-22.
- **FR-30** `POST /api/coach/next-set` returns the recommendation for the next set of the same exercise (target reps
  or seconds, rest seconds, one short coaching message ≤ 200 chars). The backend sends the model only numbers and
  enums: exercise id, set number, targets, reps done, partial reps, top form issue, RPE, pain answer, experience
  level. Never images, video, audio, or free-text personal data.

### 5.9 Coach guardrails (enforced in backend code, not just in the prompt)
- **FR-31** Whatever the model says, the backend clamps the recommendation:
  - Pain answer `pain` → stop this exercise for today; recommendation is `{ "action": "stop_exercise" }` with a fixed
    message advising rest and a professional if it persists. Never progress after pain.
  - `mild_discomfort` → no increase in reps, sets or hold time.
  - Reps change at most ±20% (rounded, minimum change 1) between consecutive sets; hold time at most ±10 s.
  - Bounds: reps 3–20, hold 10–90 s, sets per exercise 1–5, rest 30–180 s.
  - Increase only if RPE ≤ 6 and no form rule fired on more than a third of reps; decrease if RPE ≥ 9 or a form
    rule fired on more than half of reps.
  Each response states whether it was clamped (`clamped: true|false`) and by which rule (`clampedBy: string[]`).
- **FR-32** Session summary: `POST /api/coach/summary` returns 3–5 short bullet points about the session (what went
  well, the main form issue, a focus for next time) from the session's set logs (LLM-3). Falls back to a template
  summary when the model is unavailable.

### 5.10 Coach model integration
- **FR-33** The backend talks to the model through one adapter interface (`generatePlan`, `nextSet`, `summarise`).
  Providers form an ordered chain set by env var `COACH_PROVIDERS` (for example `hosted,local,rules`). Each named
  `openai_compatible` entry has its own env vars (`COACH_<NAME>_KIND`, `COACH_<NAME>_BASE_URL`, `COACH_<NAME>_MODEL`,
  `COACH_<NAME>_AUTH_TOKEN`, `COACH_<NAME>_LABEL`). A provider error, timeout, invalid output after the retry
  (FR-35), concurrency overflow (FR-45) or budget stop (FR-44) moves the call to the next provider. `rules` is always
  the last provider even if not listed. Every coach response includes `source`: the provider that answered.
  Provider kinds:
  - `openai_compatible`: any server speaking the OpenAI-compatible chat completions format: a local open-weights
    model served by Ollama, llama.cpp or LM Studio, or a hosted provider that offers this format.
  - `rules`: deterministic, no model at all; uses only the guardrail logic and template text. Used by all automated
    tests and as the fallback.
  - `fake`: returns scripted responses from a fixture file, for tests of the adapter and error paths.
- **FR-34** Three deployment profiles, each documented in the README:
  - `local` (default for development): Docker Compose; an open-weights instruction model of roughly 7–8B parameters
    served by Ollama natively on the Mac (not in Docker, so it can use the Mac GPU), reached from the backend
    container at `host.docker.internal`. Chain: `local,rules`.
  - `demo-tunnel`: the `local` profile exposed on an HTTPS URL through a tunnel, for a live demo while the
    developer's Mac is on. Same chain as `local`.
  - `cloud` (production): web and backend containers on a container host, served at
    `https://health.zilpelwar.com`, managed Postgres via `DATABASE_URL`. Primary coach provider is a hosted
    open-weights model behind an OpenAI-compatible endpoint. Chain: `hosted,rules`. Nothing depends on the
    developer's machine.
  Model names, URLs and the public origin are configuration, never literals in code.
- **FR-35** Every model call has a 20 s timeout, at most one retry, structured JSON output validated by a zod schema,
  and is logged with latency and token counts but never with the full prompt at production log level.
- **FR-36** The coach endpoints are rate limited per user (default 30 requests per hour, `COACH_USER_HOURLY_LIMIT`)
  to bound cost when a hosted provider is used. Over the limit → 429 `RATE_LIMITED` with `retryAfterSeconds`.

### 5.11 Screens and workout layout
- **FR-37** The web UI has the nine screens listed in §7 (UI-1–UI-9).
- **FR-38** The Workout screen is a full-viewport layout (video fills the available area, controls in a thin bar and
  a side or bottom panel), not the standard page layout used elsewhere. It still uses the app's colour tokens, type
  scale and components, and works at 1280×720 and above. Below 768 px width it shows "Workouts need a laptop or
  desktop camera in v1".
- **FR-39** Exercise intro: before the first set of each exercise, the Workout screen shows a short animated
  demonstration of the movement (the ghost skeleton looping through its keyframes using default proportions), the
  required camera view, and 2–3 key form points as text.
- **FR-40** Developer panel (Settings and an overlay toggle on Workout): live processed FPS, inference time in ms,
  delegate in use (GPU/CPU), current primary angle, state machine state, smoothed landmark visibility, and the
  `source` of the last coach response.

### 5.12 Deployment and multi-user access
- **FR-42** Outside `localhost` the app is served only over HTTPS, because browsers only allow camera access in a
  secure context. Production redirects HTTP to HTTPS and sends an HSTS header. If `window.isSecureContext` is false,
  the Workout screen shows "Camera needs a secure (HTTPS) connection" with the current URL, instead of requesting the
  camera.
- **FR-43** Registration mode is set by `REGISTRATION_MODE=open|invite|closed` (default `open` in `local`, `invite`
  in `cloud`). In `invite` mode the register form shows an invite code field and registration requires a valid code
  (missing → 400 `INVITE_REQUIRED`; unknown, expired or used up → 422 `INVITE_INVALID`, one message for all three).
  Codes are created by an admin script (`npm run invite:create -- --uses <n> --days <n>`), not an API route, with a
  use limit (default 1) and an expiry (default 14 days). In `closed` mode registration is rejected (403
  `REGISTRATION_CLOSED`); existing users can still log in. Code use is counted atomically.
- **FR-44** Global coach budget across all users: `COACH_DAILY_REQUEST_CAP` (default 500) and `COACH_DAILY_TOKEN_CAP`
  (default 500 000) per hosted provider per UTC day. When either cap is reached, that provider is skipped until the
  next UTC day and the chain answers from the next provider. The per-user limit in FR-36 still applies on top.
- **FR-45** Each provider has a concurrency limit `COACH_<NAME>_MAX_CONCURRENCY` (default 2 for a local model, 10 for
  a hosted one). A call over the limit waits at most 5 s for a free slot, then moves down the chain instead of
  waiting for the FR-35 timeout.
- **FR-46** `GET /api/health` returns `{ "status": "ok", "version": <build id>, "coach": [{ "name", "kind", "model",
  "reachable", "lastLatencyMs", "budgetRemaining" }] }`. It never returns URLs with credentials, tokens or keys.
- **FR-47** Settings shows where the coach runs: "Local model", "Hosted model (<provider label>)" or "Built-in
  rules", from the first reachable provider in the chain. The provider label is configuration.
- **FR-48** Open-ended naming. The app's display name (`APP_NAME`, default "Health") and public origin
  (`PUBLIC_ORIGIN`) are configuration. Accounts, profile, safety notice, settings shell and deployment are
  feature-neutral. Everything fitness-specific (exercise catalogue, vision engine, plans, sessions, coach) lives in
  its own backend module and its own web route group, so a later health feature can be added beside it without
  renaming shared code. Routes in §6 and §7 stay as they are.

### 5.13 Data control
- **FR-49** A user can delete one of their sessions (with its set logs) and can delete their account with all their
  data; both need an explicit confirmation in the UI. (assumed; v1 open question 3 default, §17 question 4 here)

## 6. API

All routes are under `/api` in every profile (for example `POST /api/coach/next-set`). Auth = `Bearer` token from
login/register unless marked public. Error shape, pagination (`limit` default 20 max 100, `offset`), UUID ids and ISO
8601 UTC timestamps follow the harness defaults. Every authenticated route returns 401 `UNAUTHENTICATED` without a
valid token and 404 `NOT_FOUND` for another user's resource.

| Id | Method + path | Auth | Request (fields, types, limits) | Success (status + example) | Errors (status + code) |
|---|---|---|---|---|---|
| API-1 | POST `/auth/register` | public | `email` string ≤254, `password` string 8–128, `inviteCode` string ≤64 optional (FR-43) | 201 `{ "token", "user": { "id", "email", "createdAt" } }` | 400 `VALIDATION_ERROR`, 400 `INVITE_REQUIRED`, 422 `INVITE_INVALID`, 403 `REGISTRATION_CLOSED`, 409 `EMAIL_TAKEN`, 429 `RATE_LIMITED` |
| API-2 | POST `/auth/login` | public | `email`, `password` | 200 `{ "token", "user" }` | 400, 401 `INVALID_CREDENTIALS`, 429 `RATE_LIMITED` |
| API-3 | GET `/me/profile` | user | — | 200 `{ "displayName", "experience", "goal", "daysPerWeek", "sessionMinutes", "heightCm", "weightKg", "settings", "safetyAcceptedAt", "onboardingComplete" }` (profile fields null before first PUT) | 401 |
| API-4 | PUT `/me/profile` | user | FR-4 fields; `settings` object (voice, camera, developer prefs, FR-25/FR-26/FR-40) | 200 profile | 400 `VALIDATION_ERROR`, 401 |
| API-5 | POST `/me/safety` | user | `accepted: true`, `answers` object of 7 booleans (FR-3 keys), `clearanceAcknowledged` boolean | 200 `{ "safetyAcceptedAt", "anyYes", "clearanceAcknowledged" }` | 400, 401, 422 `CLEARANCE_REQUIRED` |
| API-6 | GET `/exercises` | user | — | 200 `{ "items": [<exercise definition>] }` exactly the five of FR-5 | 401 |
| API-7 | GET `/plans/active` | user | — | 200 plan `{ "id", "source", "goal", "weeks": [{ "week", "sessions": [{ "index", "blocks": [{ "exerciseId", "sets", "targetReps"|"targetSeconds", "restSeconds" }] }] }], "createdAt" }` | 401, 404 `NO_ACTIVE_PLAN` |
| API-8 | POST `/coach/plan` | user | — (uses the stored profile) | 201 plan with `source` = provider name or `"template"` | 401, 422 `PROFILE_REQUIRED`, 429 `RATE_LIMITED` |
| API-9 | POST `/sessions` | user | `planId` uuid, `week` 1–4, `sessionIndex` ≥ 0 | 201 `{ "id", "planId", "week", "sessionIndex", "status": "in_progress", "blocks", "startedAt" }` | 400, 401, 404, 422 `SAFETY_NOT_ACCEPTED` |
| API-10 | GET `/sessions` | user | `limit`, `offset` | 200 `{ "items": [...], "total", "limit", "offset" }` newest first | 400, 401 |
| API-11 | GET `/sessions/:id` | user | — | 200 session with `sets` and `summary` | 401, 404 |
| API-12 | POST `/sessions/:id/sets` | user | `exerciseId` (FR-5 id), `setNumber` 1–5, `targetReps` 3–20 or `targetSeconds` 10–90, `repsDone` 0–200, `repsLeft`/`repsRight` optional, `partialReps` 0–200, `holdSeconds` 0–600, `avgRepMs` 0–60000, `topFormIssue` rule id or null, `reps` array ≤ 200 of `{ "durationMs", "minAngle", "maxAngle", "rules": [rule id] }`, `rpe` 1–10, `pain` `none|mild_discomfort|pain`. Body ≤ 50 KB | 201 set log | 400, 401, 404, 409 `SET_EXISTS` (same session, exercise, set number), 422 `SESSION_COMPLETED` |
| API-13 | POST `/sessions/:id/complete` | user | — | 200 session with `status: "completed"`, `completedAt` (repeat call returns the same, idempotent) | 401, 404 |
| API-14 | POST `/coach/next-set` | user | `sessionId` uuid, `exerciseId`, `setNumber` (of the set just done) | 200 `{ "action": "continue"|"stop_exercise", "targetReps"|"targetSeconds", "restSeconds", "message" ≤200, "clamped", "clampedBy": [], "source" }` | 400, 401, 404 (session or set), 429 `RATE_LIMITED` |
| API-15 | POST `/coach/summary` | user | `sessionId` uuid | 200 `{ "bullets": [3–5 strings ≤ 160 chars], "source" }`, stored on the session | 401, 404, 422 `NO_SETS`, 429 |
| API-16 | GET `/health` | public | — | 200 FR-46 shape | — |
| API-17 | GET `/healthz` | public | — | 200 exactly `{"status":"ok"}`, no database or provider call (liveness for the container host and the harness) (assumed) | — |
| API-18 | DELETE `/sessions/:id` | user | — | 204 (FR-49) | 401, 404 |
| API-19 | DELETE `/me` | user | `password` (re-auth) | 204; all the user's rows deleted (FR-49) | 400, 401 `INVALID_CREDENTIALS` |

Also needed by the UI (assumed): `GET /api/coach/status` (user) → 200 `{ "runsOn": "local"|"hosted"|"rules",
"label" }` for FR-47; `GET /api/config` (public) → 200 `{ "appName", "registrationMode" }` for FR-43 and FR-48.

## 7. Screens

| Id | Screen | Route | Who | Lead (what it opens with) | Primary action | Immersive? |
|---|---|---|---|---|---|---|
| UI-1 | Login / Register | `/login`, `/register` | visitor | Form; invite code field when mode is `invite`; "Registration is closed" when `closed` | Sign in / Create account | no |
| UI-2 | Onboarding | `/onboarding` | user | Current step (safety notice → readiness → profile) | Continue | no |
| UI-3 | Today | `/` | user | Today's session card from the active plan, or "Create my plan" | Start workout | no |
| UI-4 | Plan | `/plan` | user | Current week of the 4-week plan, with `source` shown | Regenerate plan (confirm dialog) | no |
| UI-5 | Workout | `/workout/:sessionId` | user | Camera view with rep count | Start set / End set | yes |
| UI-6 | Set feedback | dialog inside Workout | user | Set summary (reps, partials, avg rep time, top issue) | Continue (after RPE + pain) | dialog |
| UI-7 | Session summary | `/sessions/:id` | user | Total reps and sets | Back to Today | no |
| UI-8 | History | `/history` | user | Session list, paginated, newest first | — (row opens summary; delete per row, FR-49) | no |
| UI-9 | Settings | `/settings` | user | Profile form | Save | no |

Per screen:
- **UI-1** Email, password (8–128), invite code (≤64, only in `invite`). States: submitting, field errors, server
  error banner (each error code from API-1/API-2 mapped to plain text), success redirects (register → `/onboarding`,
  login → `/` or `/onboarding` if onboarding is incomplete). Signed-out users are redirected here from every other
  route.
- **UI-2** Three steps with progress. Step 1 safety notice text (FR-2, including the hosted-provider line when
  `GET /api/coach/status` says hosted) and an "I understand" checkbox. Step 2 seven yes/no questions; any yes shows
  the clearance message and an extra acknowledgment checkbox. Step 3 profile form (FR-4 limits). States: loading
  profile, saving, validation error, server error.
- **UI-3** Loading skeleton; empty (no plan: "Create my plan" calls API-8, shows progress while the coach works);
  error with retry; success shows today's session blocks and "Start workout". If safety is not accepted, links to
  onboarding instead.
- **UI-4** Week tabs 1–4, session blocks per day, `source` badge ("Coach model" or "Template"). Regenerate asks for
  confirmation. Empty → link to Today's "Create my plan".
- **UI-5** Full viewport (FR-38). Video with overlay canvas; thin top bar (exercise, set n/total, back link "Leave
  workout"); side panel (rep count or hold timer, left/right for lunge, setup checklist, current cue text, toggles
  for ghost / skeleton / developer overlay, mute, volume, voice picker, voice-input buttons). States: intro (FR-39),
  camera pending / denied / not found / in use / unsupported / insecure context (FR-7, FR-42), setup check,
  calibrating, counting, paused (tracking lost, stop rule), rest timer between sets, all done (Finish). Below 768 px
  shows the FR-38 message only.
- **UI-6** RPE 1–10 with labels (1–2 very easy, 3–4 easy, 5–6 moderate, 7–8 hard, 9 very hard, 10 max effort)
  (assumed wording), pain radio (none / mild discomfort / pain). After submit shows the next-set recommendation and
  its `source`; `stop_exercise` shows the fixed rest message. States: saving, save failed (retry, data kept),
  recommendation loading, recommendation shown.
- **UI-7** Totals (sets, reps, hold seconds), per-exercise table, 3–5 coach bullets with `source`. States: loading,
  summary pending (generates once), error with retry, success.
- **UI-8** Paginated list (20 per page): date, exercises, sets, total reps, status. Empty: "No workouts yet" with
  "Go to Today". Delete per row with confirmation.
- **UI-9** Profile form (FR-4), voice (mute, volume, voice, rep-count voice), camera view preference (front-facing
  mirror on/off), voice input toggle with the FR-26 vendor-processing notice, "Where the coach runs" (FR-47),
  developer panel (FR-40: FPS, model variant `lite`/`full`, thresholds view read-only, last coach source), theme
  toggle, delete account (FR-49).

Viewports: 1280×720 and above for Workout; 375 px and up for every other screen. Themes: light and dark following the
system setting, with a toggle. No prototype; no pixel baselines.

## 8. LLM behaviour

The model never judges posture and never decides numbers on its own: the vision core detects form and backend code
clamps every number (FR-31). The model chooses within bounds and writes the wording.

- **LLM-1 Plan generation** (`generatePlan`). Input: experience, goal, days per week, session minutes (numbers and
  enums only). Output: JSON `{ "weeks": [{ "week": 1–4, "sessions": [{ "blocks": [{ "exerciseId": FR-5 id,
  "sets": 1–5, "targetReps": 3–20 | "targetSeconds": 10–90, "restSeconds": 30–180 }] }] }] }` with exactly 4 weeks
  and `daysPerWeek` sessions per week; block count fits `sessionMinutes` (assumed: ≤ 1 block per 5 minutes). Good
  answer: valid schema, only FR-5 exercises, beginner volumes, week-over-week progression ≤ 20%. Fallback: template
  plan per goal (`source: "template"`).
- **LLM-2 Next set** (`nextSet`). Input: FR-30 fields only. Output: JSON `{ "action", "targetReps"|"targetSeconds",
  "restSeconds", "message" }`, message ≤ 200 chars, plain encouraging language, no medical claims. The backend then
  applies FR-31. Fallback: `rules` provider (guardrail maths and template message).
- **LLM-3 Session summary** (`summarise`). Input: per-set numbers and rule ids for the session. Output: JSON
  `{ "bullets": [3–5 strings, each ≤ 160 chars] }` covering what went well, the main form issue, a focus for next
  time. Fallback: template summary from the same numbers.
- Example set for evals (grading rules; the owner keeps the full ~20 histories as ground truth, AC-10):
  1. Squat set 1, target 10, done 10, RPE 5, pain none, no rule > 1/3 → increase allowed: next target 11–12,
     `clamped` false if within 20%.
  2. Push-up, target 8, done 8, RPE 9 → decrease: next target 6–7.
  3. Lunge, pain `pain` → `stop_exercise`, fixed message, regardless of model output.
  4. Plank, target 30 s, held 30 s, RPE 4, `mild_discomfort` → no increase: next target ≤ 30 s.
  5. Squat, target 10, done 10, RPE 5, `shallow_rep` on 6 of 10 reps → decrease, message mentions depth.
  6. Model returns target 20 for a 10-rep set (+100%) → clamped to 12, `clampedBy` includes the ±20% rule.
  Thresholds: 100% schema-valid after repair; message length rule met on 100%; FR-31 bounds met on 100% (code).
- Latency target: answer within 20 s per call (FR-35) or fall back. Cost caps: FR-36 per user, FR-44 global.
- Safety: no user free text reaches any prompt (all inputs are numbers and enums), so prompt injection has no user
  channel; model output is untrusted and validated (FR-31, FR-35). No PII in prompts; logs hold provider, model,
  latency, token counts and `source` only (NFR-13).

## 8b. On-device ML

- **ML-1** Pose detection: MediaPipe Pose Landmarker (`@mediapipe/tasks-vision`, pinned), task = 33 body landmarks
  with visibility per frame, input = camera video frames (target 1280×720), runs in the browser via WASM with GPU
  delegate and CPU fallback (FR-8). Model file: `pose_landmarker_lite.task` (≈ 5–6 MB) by default, `full` (≈ 9 MB)
  optional; both self-hosted. Target: ≥ 24 FPS median and ≤ 40 ms median inference + draw on the NFR-2 machine.
- **Accuracy:** NFR-4 (rep counts) and NFR-5 (form rules) on the owner's labelled clip set (AC-3): at least 2 clean
  and 2 faulty clips per exercise, side view, 720p, `.y4m`, each with a JSON label file
  (`{"exercise","view","reps","partials","faults":[{"rule","t":[start,end]}]}`), placed under
  `evals/ground-truth/clips/`. Until they exist, NFR-4, NFR-5, AC-3 and AC-4 are `needs-human-data`.

## 9. Media

- **MED-1** Live camera capture: video only, from the user's webcam, requested when the user presses "Start camera"
  (FR-7), stopped when the user leaves the Workout screen, ends the workout, hides the tab for > 60 s (assumed), or an
  error occurs (NFR-7). Frames are processed in memory by ML-1 and never recorded, stored or uploaded (NFR-1).
  Failure messages per FR-7 and FR-42. Frame rate and latency are checked by hand on real hardware (AC-11).
- **MED-2** Microphone: only when voice input is enabled (FR-26), requested on that toggle, used by the browser's
  speech recognition only; stopped with the camera. Never recorded or uploaded by the app.
- No uploads, processing, storage or playback of media files.

## 10. Background jobs

Not applicable.

## 11. Integrations

- **INT-1 Coach model providers.** OpenAI-compatible chat completions (`POST <BASE_URL>/chat/completions`) per
  FR-33. Credentials: `COACH_<NAME>_AUTH_TOKEN` (env only). Limits: FR-36, FR-44, FR-45. When down: next provider in
  the chain, ending in `rules`. Development target: Ollama on the developer's Mac at
  `http://host.docker.internal:11434/v1`; production provider is the owner's choice (open question 2). No test calls
  a live provider (AC-12).

## 12. Data model

- **DM-1 users**: id uuid PK, email citext unique (≤254, lower-case), password_hash text (scrypt), created_at.
  Delete cascades to every other user-owned row.
- **DM-2 profiles**: user_id PK/FK, display_name 1–50, experience enum, goal enum, days_per_week 2–5,
  session_minutes 15–60, height_cm 120–220 null, weight_kg 35–250 null, settings jsonb (voice, camera, developer
  prefs; ≤ 8 KB), updated_at.
- **DM-3 safety_acceptances**: user_id FK, accepted_at, answers jsonb of 7 booleans, any_yes boolean,
  clearance_acknowledged boolean. Latest row is current.
- **DM-4 plans**: id, user_id FK, source text, goal, weeks jsonb (FR-27 shape), active boolean, created_at. Partial
  unique index: one active plan per user.
- **DM-5 sessions**: id, user_id FK, plan_id FK, week 1–4, session_index, status `in_progress|completed`, blocks
  jsonb, summary jsonb null, started_at, completed_at null.
- **DM-6 set_logs**: id, session_id FK cascade, user_id FK, exercise_id, set_number 1–5, targets, reps_done,
  reps_left/right null, partial_reps, hold_seconds, avg_rep_ms, top_form_issue null, reps jsonb, rpe 1–10, pain enum,
  recommendation jsonb null, created_at. Unique (session_id, exercise_id, set_number).
- **DM-7 invite_codes**: code_hash text PK (codes stored hashed), max_uses ≥ 1, uses ≥ 0, expires_at, created_at.
  `uses` increments atomically (`UPDATE … WHERE uses < max_uses AND expires_at > now()`).
- **DM-8 coach_usage**: provider, utc_day date, requests int, tokens int; PK (provider, utc_day). Atomic increments
  (FR-44).
- **DM-9 rate_limit_counters**: key text, window_start timestamptz, count int; PK (key, window_start). Per-user coach
  limit (FR-36) and auth limits (AB-4) (NFR-11).
- Reference data: the exercise catalogue (FR-5, FR-6) ships as a source file, not a table. Template plans per goal
  and template messages ship with the `rules` provider.

## 13. Non-functional requirements

- **NFR-1** (privacy): No camera frame, image, video or audio is ever sent over the network by the app. Only numeric
  summaries (FR-22, FR-29) leave the browser.
- **NFR-2** (frame rate): On a 2020-or-newer MacBook (Apple silicon) in current Chrome with the `lite` model and GPU
  delegate, the processed frame rate is ≥ 24 FPS median over a 60 s set at 1280×720 input. (manual check, AC-11)
- **NFR-3** (latency): Overlay reflects a movement within 100 ms (median inference + draw time ≤ 40 ms on the NFR-2
  machine). A spoken cue starts within 1 s of its rule firing (subject to the cue policy in FR-24). (manual check)
- **NFR-4** (rep accuracy): On the labelled clip set, rep count is exact on ≥ 90% of clips and never off by more
  than 1.
- **NFR-5** (form accuracy): On the labelled clip set, each `warn` rule's labelled occurrences are detected with
  ≥ 80% recall, and fewer than 1 false cue per minute on clips labelled "clean form".
- **NFR-6** (offline vision): After the first load, the vision engine (camera, model, rules, counting, voice cues)
  works with the network disconnected; only saving and coach calls need the backend. A set finished offline is kept
  in the browser and saved when the network returns (assumed).
- **NFR-7** (resource hygiene): Leaving the Workout screen stops every camera and microphone track, cancels the frame
  loop and releases the model. The camera light goes off.
- **NFR-8** (security headers): The web container sends a Content Security Policy that allows only same-origin
  scripts plus WebAssembly compilation (`script-src 'self' 'wasm-unsafe-eval'; worker-src 'self' blob:;
  connect-src 'self'; media-src 'self' blob:`), and `Permissions-Policy: camera=(self), microphone=(self)`.
- **NFR-9** (portability): The vision core (smoothing, angles, setup check, form rules, rep state machine, ghost
  kinematics, cue policy) is a framework-free TypeScript module with no DOM or React imports, taking landmark arrays
  in and returning events out.
- **NFR-10** (accessibility): All non-camera screens meet WCAG 2.1 AA. On the Workout screen, every visual cue has a
  text equivalent and every spoken cue also appears as on-screen text.
- **NFR-11** (stateless backend): The backend keeps no state in process memory that matters across requests or
  restarts. Sessions use tokens; per-user rate limits (FR-36), daily budgets (FR-44) and invite code usage (FR-43)
  are stored in Postgres. Concurrency slots (FR-45) are per process and documented as such; v1 runs one backend
  instance.
- **NFR-12** (asset delivery): The MediaPipe model and WASM files are served from the app's own origin with
  content-hashed names and long-lived cache headers (`Cache-Control: public, max-age=31536000, immutable`).
- **NFR-13** (secrets): Provider tokens and database credentials come only from environment variables or the host's
  secret store. The repository contains `.env.example` with every variable and no real values. Coach logs record
  provider, model, latency, token counts and `source`, never prompts, tokens or keys.
- **NFR-14** (API latency): p95 ≤ 200 ms for non-coach endpoints at 50 concurrent users on the local stack
  (assumed). Coach endpoints are bounded by FR-35/FR-45.
- **NFR-15** (tokens): Auth tokens expire after 1 hour; the web app renews its token through `POST /api/auth/refresh`
  while it is open, so a workout is never interrupted by expiry (assumed). Passwords hashed with scrypt.

## 14. Edge cases

- **EC-1** Two people in frame → setup item 1 fails with "ask others to step out"; counting pauses mid-set.
- **EC-2** Landmarks flicker below visibility 0.5 for < 1 s → no pause; ≥ 1 s → FR-13 pause.
- **EC-3** Steady pose with ±5° noise → zero reps (AC-2); noise near a threshold does not double-count (debounce).
- **EC-4** Lunge with uneven sides → left and right counted separately; a set ends on total reps reaching target.
- **EC-5** Plank form breaks for exactly 1 s → timer keeps running; > 1 s → paused.
- **EC-6** User stays out of frame 10 s → auto-end confirmation; returning before confirming resumes.
- **EC-7** Camera unplugged mid-set → tracks end, message "Camera disconnected", set can be ended and saved.
- **EC-8** Network offline at set end → set kept locally, retry banner, no data lost (NFR-6).
- **EC-9** Same set posted twice (double click, retry) → second gets 409 `SET_EXISTS`; UI treats it as saved.
- **EC-10** Two `POST /coach/plan` calls at once → exactly one active plan afterwards.
- **EC-11** Invite code with 1 use redeemed by two registrations at once → exactly one succeeds.
- **EC-12** Coach budget reached mid-day → provider skipped until 00:00 UTC; `GET /api/health` shows
  `budgetRemaining: 0`.
- **EC-13** Next-set for set 1 of an exercise → change bounded relative to the plan target; for a set after
  `stop_exercise` → 422 `EXERCISE_STOPPED` (assumed).
- **EC-14** Session from a replaced (inactive) plan → still loads and completes; new sessions only from the active
  plan (422 `PLAN_NOT_ACTIVE`).

## 14b. Abuse cases

- **AB-1** Coach endpoints used to run up the hosted bill → per-user limit (FR-36, 30/hour), global daily request
  and token caps (FR-44), concurrency caps (FR-45); over the per-user limit → 429; over the global cap → `rules`
  answers.
- **AB-2** Coach used as a free chatbot → impossible by design: requests carry only numbers and enums, no free text
  reaches a prompt; output length capped (message ≤ 200 chars, bullets ≤ 160, max output tokens per call 800)
  (assumed tokens).
- **AB-3** Signup farming in `open` mode → per-IP signup limit 5 per hour, email normalised (case) (harness default).
- **AB-4** Password guessing → login limited to 10 attempts per 15 minutes per IP and per email (assumed); 429.
- **AB-5** Invite code guessing → codes ≥ 10 random characters, stored hashed; register limited per IP (AB-3);
  one error message for unknown, expired and used-up codes.
- **AB-6** Bulk reads → lists paginated (max 100), only the user's own rows; no endpoint lists other users.
- **AB-7** Oversized set logs to fill storage → body ≤ 50 KB, `reps` ≤ 200 entries, ≤ 5 sets per exercise per
  session, profile `settings` ≤ 8 KB.

## 15. Acceptance criteria

### Synthetic landmark sequences
- **AC-1** The vision core is tested with generated landmark sequences (no video): for each exercise, sequences for N
  clean reps, partial reps, each form rule violation, jitter noise, missing landmarks, and a second person entering.
  Expected events (rep counts, rule firings, pauses) are asserted exactly.
- **AC-2** The rep state machine is property-tested: random noise of ±5° around any steady angle produces zero reps.

### Recorded clips (needs the owner's data)
- **AC-3** A labelled clip set of short webcam recordings (at least 2 clean and 2 faulty clips per exercise, side
  view, 720p) with a label file per clip (§8b). The clips are recorded by the owner; until provided, NFR-4 and NFR-5
  are reported as not delivered (`needs-human-data`).
- **AC-4** A clip runner (`make eval`) feeds each clip frame by frame through the real pose model and vision core and
  reports per-clip rep count error, rule recall and false cues per minute against NFR-4 and NFR-5.

### Browser end-to-end
- **AC-5** E2E tests run the real Workout screen in Chromium with a fake camera fed from a small recorded fixture and
  verify: setup checklist passes, reps increase on screen, set feedback dialog appears, the set is saved via the API,
  and the coach recommendation is shown (with `COACH_PROVIDERS=rules`). Where the headless pose model cannot run on
  the fixture, the test injects landmark sequences at the vision-core boundary and says so in its name (assumed).
- **AC-6** An e2e test monitors all network requests during a full set and fails if any request body contains image,
  video or audio data or exceeds 50 KB (NFR-1).
- **AC-7** An e2e test checks the camera permission denied and no camera found states (FR-7).
- **AC-8** An e2e test navigates away from the Workout screen and asserts all media tracks are `ended` (NFR-7).
- **AC-13** An e2e test loads the Workout screen in an insecure context and sees the FR-42 message, and no camera
  request is made.

### Coach
- **AC-9** Guardrail tests: for a table of inputs (pain, mild discomfort, extreme RPE, model asking for +100% reps,
  model returning invalid JSON, model timeout), the `/api/coach/next-set` response is within FR-31 bounds and the
  fallback works.
- **AC-10** Coach quality check (manual target `make coach-check`, not in the default run): runs ~20 scripted set
  histories against the configured real model and reports schema-valid rate (target 100% after repair), clamp rate,
  and the messages for human review.
- **AC-12** Provider chain tests with the `fake` provider scripted to time out, return invalid JSON twice, exceed its
  concurrency limit, and exceed its daily cap: each `/api/coach/next-set` response comes from the next provider in
  the chain (or `rules`), stays within FR-31 bounds, and reports the correct `source`. No test calls a live model or
  the network.

### Accounts and deployment
- **AC-14** With `REGISTRATION_MODE=invite`, registration without a code, with an unknown code, an expired code or a
  used-up code is rejected; a valid code works and its use count increases. With `closed`, registration is rejected
  and login still works.
- **AC-15** Deployment smoke check (manual, run by the owner after a deploy) against `https://health.zilpelwar.com`
  (URL overridable): `/api/health` returns 200 with the FR-46 shape and no secrets, HTTP redirects to HTTPS, and
  HSTS, CSP and Permissions-Policy headers match NFR-8.
- **AC-11** NFR-2 and NFR-3 are verified by hand on the owner's Mac using the developer panel, because headless CI
  has no GPU. The README has a 5-step manual check with the numbers to record (`manual-pending` until recorded).
- **AC-16** `docker compose up --build` from a fresh clone serves the UI on `:8080` and `GET /api/healthz` returns
  `{"status":"ok"}` within the boot deadline, with `COACH_PROVIDERS=rules` and no `.env` beyond `.env.example`
  defaults.
- **AC-17** API tests cover every API-n row: happy path, validation error, auth error, not found and another user's
  resource (404).
- **AC-18** Every UI-n screen passes axe (WCAG AA) and has no horizontal overflow at its viewports, in light and dark.
- **AC-19** A test asserts the exercise catalogue in the API response equals the one bundled in the web build (FR-41).
- **AC-20** A test asserts `GET /api/health` and logs contain no tokens, keys or credentialed URLs (FR-46, NFR-13).

## 16. Runtime profile and deployment

- API port `3000`; web port `8080` (nginx serves the UI and proxies `/api/*` to the API, stripping nothing: the API
  itself mounts every route under `/api`).
- Liveness route for the harness and the container host: `GET /api/healthz` → exactly `{"status":"ok"}` (API-17).
  Detailed health: `GET /api/health` (FR-46).
- Boot deadline: 180 s after `docker compose up --build`.
- Env vars (all in `.env.example`, no real values): `DATABASE_URL`, `JWT_SECRET`, `APP_NAME`, `PUBLIC_ORIGIN`,
  `REGISTRATION_MODE`, `COACH_PROVIDERS`, per provider `COACH_<NAME>_KIND|BASE_URL|MODEL|AUTH_TOKEN|LABEL|MAX_CONCURRENCY`,
  `COACH_DAILY_REQUEST_CAP`, `COACH_DAILY_TOKEN_CAP`, `COACH_USER_HOURLY_LIMIT`, `COACH_TIMEOUT_MS` (20000),
  `LOG_LEVEL`, `BUILD_ID`.
- Deployment: `local` (Docker Compose + native Ollama), `demo-tunnel` (tunnel to local), `cloud` (container host +
  managed Postgres, `https://health.zilpelwar.com`). A person deploys and creates every account, tunnel, DNS record
  and provider token; the build prepares config, `.env.example`, README steps and `scripts/smoke.sh` for AC-15.

## 17. Open questions

1. Hosted coach provider and container host for `cloud`? Default: any OpenAI-compatible provider serving
   open-weights models, any container host with HTTPS and managed Postgres; the owner chooses and creates accounts.
2. Knees-down push-up: separate exercise or setting? Default: a setting that moves the body-line anchor to the knee.
3. Front-view squat (knee cave) in v1? Default: v2.
4. Delete sessions and account (FR-49)? Default: both allowed, as specified.
5. In-browser WebLLM coach mode? Default: out of scope for v1.

# Spec audit

| ID | SPEC line | Requirement | Status | Evidence |
|---|---|---|---|---|
| FR-1 | 128 | A visitor can register with email and password and a registered user can log in; every stored resource | delivered | test/auth.test.ts › registers a user in open mode; logs in and hides which credential was wrong (API side; screens in ST-12) |
| FR-2 | 132 | Before the first workout the user must accept a safety notice: the app is not medical advice, stop on | delivered | API: test/safety.test.ts; UI: web/src/pages/Onboarding.test.tsx, web/e2e/onboarding.spec.ts |
| FR-3 | 137 | Onboarding asks a readiness questionnaire of 7 yes/no questions modelled on a standard pre-exercise | delivered | API: test/safety.test.ts; UI: web/src/pages/Onboarding.test.tsx, web/e2e/onboarding.spec.ts |
| FR-4 | 143 | Profile fields: display name (1–50 chars), experience (beginner / returning), goal | delivered | test/profile.test.ts › saves a valid profile; rejects out-of-range profile fields |
| FR-5 | 154 | The catalogue contains exactly these five exercises in v1: | delivered | test/exercises.test.ts (catalogue served, five exercises) |
| FR-6 | 164 | Form rules per exercise (defaults; each has an id, a threshold, a severity warn or stop, and a cue): | partial | catalogue data in test/exercises.test.ts; evaluation in web/src/vision/core/formRules.test.ts on synthetic frames; real video not verified (B-2) |
| FR-7 | 188 | The Workout screen requests camera access only when the user presses "Start camera". It shows a distinct | delivered | web/e2e/workout-camera.spec.ts (permission denied, no camera, insecure context, tracks end on leave), web/src/pages/Workout.test.tsx |
| FR-8 | 192 | Pose detection uses the MediaPipe Pose Landmarker (33 body landmarks with visibility scores) via the | partial | Pose Landmarker lite loads from the app origin in headless Chrome (web/e2e/workout-camera.spec.ts); the full-model setting is not built; real camera not verified (B-3) |
| FR-9 | 196 | Frames are processed on each new video frame (requestVideoFrameCallback where available, else | delivered | web/src/vision/loop.test.ts › skips frames while inference runs; useWorkoutCamera render-count test |
| FR-10 | 199 | Landmarks are smoothed with a One Euro filter (configurable min cutoff and beta) before any angle is | partial | core on synthetic frames: web/src/vision/core/setupCheck.test.ts; camera screen in ST-16 |
| FR-11 | 201 | When the front-facing camera is used the video and overlay are mirrored together so movement feels | partial | core on synthetic frames: web/src/vision/core/oneEuro.test.ts, pose.test.ts; real video not verified (B-2) |
| FR-12 | 205 | Before counting starts, the app runs a setup check and shows a live checklist until all items pass for | partial | core on synthetic frames: web/src/vision/core/setupCheck.test.ts; screen in ST-16 |
| FR-13 | 213 | If tracking is lost during a set (required landmarks missing for > 1 s), counting pauses, the overlay | partial | core on synthetic frames: web/src/vision/core/tracking.test.ts; screen in ST-16 |
| FR-14 | 217 | Calibration: at the start of each set the user stands still for 2 seconds in the starting position. The | partial | core on synthetic frames: web/src/vision/core/calibration.test.ts; screen in ST-16 |
| FR-15 | 220 | Each exercise defines target keyframes as joint angles (for example, squat bottom: knee 90°, hip 80°, | partial | core on synthetic frames: web/src/vision/core/ghost.test.ts; drawing in ST-16 |
| FR-16 | 224 | The ghost shows the keyframe for the phase the user is moving toward (going down → bottom keyframe, going | delivered | web/src/vision/draw.test.ts › draws ghost skeleton and failing joints with labels; web/e2e/workout-flow.spec.ts (fixture landmarks) |
| FR-17 | 228 | A toggle hides the ghost; a second toggle hides the user skeleton (video only). | planned | — |
| FR-18 | 231 | Rep counting is a state machine on the exercise's primary angle with hysteresis: | partial | web/src/vision/core/repCounter.test.ts on synthetic frames (B-2) |
| FR-19 | 234 | A movement that leaves top, gets within 30° of the down threshold but returns to top without | partial | web/src/vision/core/repCounter.test.ts, setFlow.test.ts on synthetic frames (B-2) |
| FR-20 | 236 | For alternating exercises (lunge) reps are counted per side and the display shows left and right. | partial | web/src/vision/core/repCounter.test.ts (lunge sides) on synthetic frames (B-2) |
| FR-21 | 237 | For hold exercises (plank) a timer runs only while the hold condition is met; it pauses (and shows | partial | web/src/vision/core/holdTimer.test.ts on synthetic frames (B-2) |
| FR-22 | 239 | Each completed rep records: duration in ms, minimum/maximum primary angle, and which form rules fired. | partial | web/src/vision/core/setSummary.test.ts; saving in ST-07/ST-17 |
| FR-23 | 241 | The set ends when the target reps are reached, the hold target time is reached, the user presses | partial | web/src/vision/core/setFlow.test.ts; screen in ST-17 |
| FR-24 | 245 | Spoken cues use the browser's speech synthesis. Cue policy: at most one cue every 3 seconds; a given cue | delivered | web/src/vision/core/cuePolicy.test.ts; speech + aria-live text: VoiceControls.test.tsx; e2e workout-flow.spec.ts |
| FR-25 | 248 | A mute toggle, a volume slider and a voice picker (from the browser's available voices) are on the | delivered | Settings.test.tsx; VoiceControls.test.tsx › persists voice settings and mirrors cues as text |
| FR-26 | 250 | Voice input is optional and off by default. When enabled it uses the browser's speech recognition to | delivered | VoiceInput.test.tsx (toggle starts recognition, commands map to buttons, vendor note); real-mic recognition not exercised in CI |
| FR-27 | 256 | A plan has weeks → sessions → exercise blocks (exercise id, sets, target reps or hold seconds, rest | delivered | test/plans.test.ts (plan shape validated before storing) |
| FR-28 | 258 | Plan generation: POST /api/coach/plan builds a 4-week beginner plan from the profile using the coach | partial | test/plans.test.ts via the scripted fake provider and rules template; real model output not verified (B-1) |
| FR-29 | 263 | After each set the user rates effort (RPE 1–10, with plain-language labels) and answers "Any pain?" | delivered | SetFeedback.test.tsx; e2e workout-flow.spec.ts › runs a full set, pain answer test |
| FR-30 | 265 | POST /api/coach/next-set returns the recommendation for the next set of the same exercise (target reps | partial | rules fallback shown in e2e workout-flow.spec.ts; real model not reachable here (B-1) |
| FR-31 | 271 | Whatever the model says, the backend clamps the recommendation: | delivered | test/coach-guardrails.test.ts (every clamp rule), test/coach-next-set.test.ts (API-level AC-9 table) |
| FR-32 | 280 | Session summary: POST /api/coach/summary returns 3–5 short bullet points about the session (what went | partial | test/coach-summary.test.ts on fake/rules; real model not verified (B-1); summary screen in ST-18 |
| FR-33 | 285 | The backend talks to the model through one adapter interface (generatePlan, nextSet, summarise). | partial | test/coach-chain.test.ts (provider chain, rules fallback); limits in ST-05 |
| FR-34 | 297 | Three deployment profiles, each documented in the README: | partial | test/deployment.test.ts; real model and hosted provider not verified (B-1) |
| FR-35 | 308 | Every model call has a 20 s timeout, at most one retry, structured JSON output validated by a zod schema, | fixture-only | test/coach-openai.test.ts, test/coach-chain.test.ts on a stub server; no real model reachable (B-1) |
| FR-36 | 310 | The coach endpoints are rate limited per user (default 30 requests per hour, COACH_USER_HOURLY_LIMIT) | partial | test/coach-limits.test.ts (per-user minute/hour limits via coachCall); coach routes in ST-06/ST-08 |
| FR-37 | 314 | The web UI has the nine screens listed in §7 (UI-1–UI-9). | partial | UI-1 done (ST-12); UI-2..UI-9 in ST-13..ST-20 |
| FR-38 | 315 | The Workout screen is a full-viewport layout (video fills the available area, controls in a thin bar and | partial | full-viewport layout and small-screen gate in web/e2e/workout-camera.spec.ts; set controls in ST-17 |
| FR-39 | 319 | Exercise intro: before the first set of each exercise, the Workout screen shows a short animated | delivered | ExerciseIntro.test.tsx › shows the exercise intro |
| FR-40 | 322 | Developer panel (Settings and an overlay toggle on Workout): live processed FPS, inference time in ms, | partial | developer overlay (FPS, inference ms, delegate, angle, state, visibility, last coach source) in web/src/components/workout/DevOverlay.test.tsx; Settings developer panel; real numbers need a real camera |
| FR-41 | 183 | The catalogue served by GET /api/exercises and the one used by the vision engine come from the same | delivered | web/src/vision/catalogue.test.ts; test/exercises.test.ts (same fixture both sides) |
| FR-42 | 327 | Outside localhost the app is served only over HTTPS, because browsers only allow camera access in a | partial | insecure-context message in web/e2e/workout-camera.spec.ts; API/nginx HTTPS redirect and HSTS in test/deployment.test.ts and web/e2e/headers.spec.ts; live domain is the owner's check (AC-15) |
| FR-43 | 331 | Registration mode is set by REGISTRATION_MODE=open/invite/closed (default open in local, invite | delivered | test/auth.test.ts › enforces invite codes in invite mode; rejects registration but allows login in closed mode; test/invite-script.test.ts |
| FR-44 | 337 | Global coach budget across all users: COACH_DAILY_REQUEST_CAP (default 500) and COACH_DAILY_TOKEN_CAP | delivered | test/coach-limits.test.ts (atomic daily request/token caps in coach_usage) |
| FR-45 | 340 | Each provider has a concurrency limit COACH_<NAME>_MAX_CONCURRENCY (default 2 for a local model, 10 for | delivered | test/coach-limits.test.ts (per-process slots, AC-12 concurrency test); process-local by D-31 |
| FR-46 | 343 | GET /api/health returns { "status": "ok", "version": <build id>, "coach": [{ "name", "kind", "model", | delivered | test/health.test.ts (GET /api/health shape) |
| FR-47 | 345 | Settings shows where the coach runs: "Local model", "Hosted model (<provider label>)" or "Built-in | delivered | GET /api/coach/status in test/coach-limits.test.ts; web/src/pages/Settings.test.tsx, web/e2e/settings.spec.ts; onboarding disclosure in web/src/pages/Onboarding.test.tsx, web/e2e/onboarding.spec.ts |
| FR-48 | 347 | Open-ended naming. The app's display name (APP_NAME, default "Health") and public origin | delivered | test/deployment.test.ts › reads app name and origin from config |
| FR-49 | 354 | A user can delete one of their sessions (with its set logs) and can delete their account with all their | delivered | account: test/profile.test.ts; session delete: test/sessions.test.ts, web/e2e/history.spec.ts › deletes a session after confirming, SessionSummary.test.tsx |
| DM-1 | 112 | In this build: FR-1–FR-49, NFR-1–NFR-15, API-1–API-19, UI-1–UI-9, DM-1–DM-9, LLM-1–LLM-3, ML-1, MED-1–MED-2, I… | planned | — |
| DM-2 | 249 | Workout screen and remembered per user (stored in the profile's settings, DM-2). | delivered | migrations/003_profiles_safety.sql; test/profile.test.ts › saves a valid profile |
| DM-3 | 510 | safety_acceptances: user_id FK, accepted_at, answers jsonb of 7 booleans, any_yes boolean, | delivered | migrations/003_profiles_safety.sql; test/safety.test.ts › stores safety acceptance |
| DM-4 | 512 | plans: id, user_id FK, source text, goal, weeks jsonb (FR-27 shape), active boolean, created_at. Partial | delivered | migrations/005_plans.sql; test/plans.test.ts |
| DM-5 | 514 | sessions: id, user_id FK, plan_id FK, week 1–4, session_index, status in_progress/completed, blocks | delivered | migrations/006_sessions_sets.sql; test/sessions.test.ts |
| DM-6 | 516 | set_logs: id, session_id FK cascade, user_id FK, exercise_id, set_number 1–5, targets, reps_done, | delivered | migrations/006_sessions_sets.sql; test/sessions.test.ts |
| DM-7 | 519 | invite_codes: code_hash text PK (codes stored hashed), max_uses ≥ 1, uses ≥ 0, expires_at, created_at. | delivered | migrations/002_users_invites.sql; test/invite-script.test.ts › creates a hashed invite code with uses and expiry |
| DM-8 | 521 | coach_usage: provider, utc_day date, requests int, tokens int; PK (provider, utc_day). Atomic increments | delivered | migrations/004_coach_usage.sql; test/coach-limits.test.ts |
| DM-9 | 112 | In this build: FR-1–FR-49, NFR-1–NFR-15, API-1–API-19, UI-1–UI-9, DM-1–DM-9, LLM-1–LLM-3, ML-1, MED-1–MED-2, I… | planned | — |
| API-1 | 366 | / POST /auth/register / public / email string ≤254, password string 8–128, inviteCode string ≤64 optional (FR-… | delivered | test/auth.test.ts › registers a user in open mode; rejects invalid registration input |
| API-2 | 367 | / POST /auth/login / public / email, password / 200 { "token", "user" } / 400, 401 INVALID_CREDENTIALS, 429 RA… | delivered | test/auth.test.ts › logs in and hides which credential was wrong |
| API-3 | 368 | / GET /me/profile / user / — / 200 { "displayName", "experience", "goal", "daysPerWeek", "sessionMinutes", "he… | delivered | test/profile.test.ts › returns an empty profile for a new user; reports onboarding complete |
| API-4 | 369 | / PUT /me/profile / user / FR-4 fields; settings object (voice, camera, developer prefs, FR-25/FR-26/FR-40) / … | delivered | test/profile.test.ts › saves a valid profile; caps and strips settings |
| API-5 | 370 | / POST /me/safety / user / accepted: true, answers object of 7 booleans (FR-3 keys), clearanceAcknowledged boo… | delivered | test/safety.test.ts › stores safety acceptance; rejects incomplete safety input |
| API-6 | 371 | / GET /exercises / user / — / 200 { "items": [<exercise definition>] } exactly the five of FR-5 / 401 | delivered | test/exercises.test.ts |
| API-7 | 372 | / GET /plans/active / user / — / 200 plan { "id", "source", "goal", "weeks": [{ "week", "sessions": [{ "index"… | delivered | test/plans.test.ts |
| API-8 | 373 | / POST /coach/plan / user / — (uses the stored profile) / 201 plan with source = provider name or "template" /… | delivered | test/plans.test.ts (incl. per-user limit 429) |
| API-9 | 374 | / POST /sessions / user / planId uuid, week 1–4, sessionIndex ≥ 0 / 201 { "id", "planId", "week", "sessionInde… | delivered | test/sessions.test.ts |
| API-10 | 375 | / GET /sessions / user / limit, offset / 200 { "items": [...], "total", "limit", "offset" } newest first / 400… | delivered | test/sessions.test.ts |
| API-11 | 376 | / GET /sessions/:id / user / — / 200 session with sets and summary / 401, 404 | delivered | test/sessions.test.ts |
| API-12 | 377 | / POST /sessions/:id/sets / user / exerciseId (FR-5 id), setNumber 1–5, targetReps 3–20 or targetSeconds 10–90… | delivered | test/sessions.test.ts (strict set-log validation, idempotent retries) |
| API-13 | 378 | / POST /sessions/:id/complete / user / — / 200 session with status: "completed", completedAt (repeat call retu… | delivered | test/sessions.test.ts |
| API-14 | 379 | / POST /coach/next-set / user / sessionId uuid, exerciseId, setNumber (of the set just done) / 200 { "action":… | delivered | test/coach-next-set.test.ts |
| API-15 | 380 | / POST /coach/summary / user / sessionId uuid / 200 { "bullets": [3–5 strings ≤ 160 chars], "source" }, stored… | delivered | test/coach-summary.test.ts |
| API-16 | 381 | / GET /health / public / — / 200 FR-46 shape / — | delivered | test/health.test.ts |
| API-17 | 382 | / GET /healthz / public / — / 200 exactly {"status":"ok"}, no database or provider call (liveness for the cont… | delivered | test/health.test.ts (no DB call proven with a throwing pool) |
| API-18 | 383 | / DELETE /sessions/:id / user / — / 204 (FR-49) / 401, 404 | delivered | test/sessions.test.ts |
| API-19 | 384 | / DELETE /me / user / password (re-auth) / 204; all the user's rows deleted (FR-49) / 400, 401 INVALID_CREDENT… | delivered | test/profile.test.ts › deletes the account and all its data; limits password attempts on account deletion |
| UI-1 | 393 | / Login / Register / /login, /register / visitor / Form; invite code field when mode is invite; "Registration … | delivered | web/src/pages/Login.test.tsx, Register.test.tsx; web/e2e/auth.spec.ts |
| UI-2 | 394 | / Onboarding / /onboarding / user / Current step (safety notice → readiness → profile) / Continue / no | delivered | web/src/pages/Onboarding.test.tsx, web/e2e/onboarding.spec.ts |
| UI-3 | 395 | / Today / / / user / Today's session card from the active plan, or "Create my plan" / Start workout / no | delivered | web/src/pages/Today.test.tsx, web/e2e/today.spec.ts |
| UI-4 | 396 | / Plan / /plan / user / Current week of the 4-week plan, with source shown / Regenerate plan (confirm dialog) … | delivered | web/src/pages/Plan.test.tsx, web/e2e/plan.spec.ts |
| UI-5 | 397 | / Workout / /workout/:sessionId / user / Camera view with rep count / Start set / End set / yes | delivered | web/e2e/workout-flow.spec.ts (fake camera + fixture landmarks), web/e2e/workout-camera.spec.ts; real webcam not exercised |
| UI-6 | 398 | / Set feedback / dialog inside Workout / user / Set summary (reps, partials, avg rep time, top issue) / Contin… | planned | — |
| UI-7 | 399 | / Session summary / /sessions/:id / user / Total reps and sets / Back to Today / no | delivered | web/e2e/session-summary.spec.ts › shows a real session summary, axe+overflow incl. skeleton |
| UI-8 | 400 | / History / /history / user / Session list, paginated, newest first / — (row opens summary; delete per row, FR… | delivered | web/e2e/history.spec.ts › paginates and opens sessions, deletes, delete-failure path, axe+overflow on both pages |
| UI-9 | 401 | / Settings / /settings / user / Profile form / Save / no | delivered | web/src/pages/Settings.test.tsx, web/e2e/settings.spec.ts |
| LLM-1 | 112 | In this build: FR-1–FR-49, NFR-1–NFR-15, API-1–API-19, UI-1–UI-9, DM-1–DM-9, LLM-1–LLM-3, ML-1, MED-1–MED-2, I… | fixture-only | plan prompt/schema on fixtures; quality needs make coach-check with a model (B-1) |
| LLM-2 | 450 | Next set (nextSet). Input: FR-30 fields only. Output: JSON { "action", "targetReps"/"targetSeconds", | fixture-only | next-set prompt/schema on fixtures (B-1) |
| LLM-3 | 112 | In this build: FR-1–FR-49, NFR-1–NFR-15, API-1–API-19, UI-1–UI-9, DM-1–DM-9, LLM-1–LLM-3, ML-1, MED-1–MED-2, I… | fixture-only | summary prompt/schema on fixtures (B-1) |
| ML-1 | 472 | Pose detection: MediaPipe Pose Landmarker (@mediapipe/tasks-vision, pinned), task = 33 body landmarks | partial | model and WASM self-hosted with hashed names, no third-party requests, loads under the production CSP (web/e2e/workout-camera.spec.ts); accuracy on real video is needs-human-data (B-2) |
| MED-1 | 483 | Live camera capture: video only, from the user's webcam, requested when the user presses "Start camera" | delivered | web/src/vision/camera.test.ts (60 s hidden release), web/e2e/workout-camera.spec.ts (tracks end on leave) |
| MED-2 | 487 | Microphone: only when voice input is enabled (FR-26), requested on that toggle, used by the browser's | delivered | VoiceInput.test.tsx › does not start listening from a saved on setting; mic requested only on toggle click |
| INT-1 | 112 | In this build: FR-1–FR-49, NFR-1–NFR-15, API-1–API-19, UI-1–UI-9, DM-1–DM-9, LLM-1–LLM-3, ML-1, MED-1–MED-2, I… | fixture-only | openai_compatible provider tested on a stub server only (B-1) |
| NFR-1 | 530 | (privacy): No camera frame, image, video or audio is ever sent over the network by the app. Only numeric | planned | — |
| NFR-2 | 532 | (frame rate): On a 2020-or-newer MacBook (Apple silicon) in current Chrome with the lite model and GPU | manual-pending | frame rate on the owner's Mac (AC-11); headless Chrome ran ~3 FPS on software GL |
| NFR-3 | 534 | (latency): Overlay reflects a movement within 100 ms (median inference + draw time ≤ 40 ms on the NFR-2 | manual-pending | latency on the owner's Mac (AC-11) |
| NFR-4 | 536 | (rep accuracy): On the labelled clip set, rep count is exact on ≥ 90% of clips and never off by more | needs-human-data | runner ready: make eval (test/evals/clip-runner.test.ts); no labelled clips in evals/ground-truth/clips/ |
| NFR-5 | 538 | (form accuracy): On the labelled clip set, each warn rule's labelled occurrences are detected with | needs-human-data | runner ready: make eval; no labelled clips |
| NFR-6 | 540 | (offline vision): After the first load, the vision engine (camera, model, rules, counting, voice cues) | partial | offline set queue + retry: pendingSets.test.ts, e2e workout-flow.spec.ts save-failure test; full offline reload (service worker) not verified |
| NFR-7 | 543 | (resource hygiene): Leaving the Workout screen stops every camera and microphone track, cancels the frame | delivered | web/e2e/workout-camera.spec.ts › ends all media tracks on leave; web/src/vision/camera.test.ts |
| NFR-8 | 545 | (security headers): The web container sends a Content Security Policy that allows only same-origin | delivered | web/e2e/headers.spec.ts › sends the NFR-8 security headers (real nginx image) |
| NFR-9 | 548 | (portability): The vision core (smoothing, angles, setup check, form rules, rep state machine, ghost | partial | web/src/vision/core/purity.test.ts + eslint rule; rules and rep machine in ST-10 |
| NFR-10 | 551 | (accessibility): All non-camera screens meet WCAG 2.1 AA. On the Workout screen, every visual cue has a | planned | — |
| NFR-11 | 553 | (stateless backend): The backend keeps no state in process memory that matters across requests or | partial | limits and usage in Postgres; concurrency slots are per process (D-31) |
| NFR-12 | 557 | (asset delivery): The MediaPipe model and WASM files are served from the app's own origin with | delivered | web/e2e/workout-camera.spec.ts (hashed /mediapipe/ files from the app origin) + web/e2e/headers.spec.ts (immutable cache) |
| NFR-13 | 559 | (secrets): Provider tokens and database credentials come only from environment variables or the host's | delivered | test/health.test.ts › logs contain no secrets; config from env only |
| NFR-14 | 562 | (API latency): p95 ≤ 200 ms for non-coach endpoints at 50 concurrent users on the local stack | planned | — |
| NFR-15 | 564 | (tokens): Auth tokens expire after 1 hour; the web app renews its token through POST /api/auth/refresh | delivered | server: test/auth.test.ts › refreshes a valid token and rejects an expired one; web: web/src/hooks/useAuth.test.tsx |
| EC-1 | 569 | Two people in frame → setup item 1 fails with "ask others to step out"; counting pauses mid-set. | partial | web/src/vision/core/setupCheck.test.ts › fails when a second person appears; UI in ST-16 |
| EC-2 | 570 | Landmarks flicker below visibility 0.5 for < 1 s → no pause; ≥ 1 s → FR-13 pause. | partial | web/src/vision/core/tracking.test.ts › pauses after 1 s of lost tracking and resumes; UI in ST-16 |
| EC-3 | 571 | Steady pose with ±5° noise → zero reps (AC-2); noise near a threshold does not double-count (debounce). | delivered | web/src/vision/core/repCounter.test.ts |
| EC-4 | 572 | Lunge with uneven sides → left and right counted separately; a set ends on total reps reaching target. | partial | web/src/vision/core/repCounter.test.ts, setFlow.test.ts; display in ST-17 |
| EC-5 | 573 | Plank form breaks for exactly 1 s → timer keeps running; > 1 s → paused. | delivered | web/src/vision/core/holdTimer.test.ts (exactly 1 s keeps running, > 1 s pauses) |
| EC-6 | 574 | User stays out of frame 10 s → auto-end confirmation; returning before confirming resumes. | partial | web/src/vision/core/setFlow.test.ts (auto-end prompt and cancel); dialog in ST-17 |
| EC-7 | 575 | Camera unplugged mid-set → tracks end, message "Camera disconnected", set can be ended and saved. | partial | track ended stops the session in web/src/vision/camera.test.ts; the set-end dialog is ST-17 |
| EC-8 | 576 | Network offline at set end → set kept locally, retry banner, no data lost (NFR-6). | delivered | web/e2e/workout-flow.spec.ts › keeps a set when the save fails…; pendingSets.test.ts |
| EC-9 | 577 | Same set posted twice (double click, retry) → second gets 409 SET_EXISTS; UI treats it as saved. | delivered | test/sessions.test.ts 409 SET_EXISTS; pendingSets.test.ts treats SET_EXISTS as saved |
| EC-10 | 578 | Two POST /coach/plan calls at once → exactly one active plan afterwards. | delivered | test/plans.test.ts |
| EC-11 | 579 | Invite code with 1 use redeemed by two registrations at once → exactly one succeeds. | delivered | test/auth.test.ts › redeems a single-use invite exactly once under concurrency |
| EC-12 | 580 | Coach budget reached mid-day → provider skipped until 00:00 UTC; GET /api/health shows | delivered | test/coach-limits.test.ts (provider skipped after cap until 00:00 UTC; health shows budget) |
| EC-13 | 582 | Next-set for set 1 of an exercise → change bounded relative to the plan target; for a set after | delivered | test/coach-next-set.test.ts (set 1 steps from the plan block target; later sets from the stored recommendation) |
| EC-14 | 584 | Session from a replaced (inactive) plan → still loads and completes; new sessions only from the active | delivered | test/sessions.test.ts |
| AB-1 | 589 | Coach endpoints used to run up the hosted bill → per-user limit (FR-36, 30/hour), global daily request | partial | test/coach-limits.test.ts; route-level enforcement in ST-06/ST-08 |
| AB-2 | 592 | Coach used as a free chatbot → impossible by design: requests carry only numbers and enums, no free text | delivered | test/coach-rules.test.ts, test/coach-chain.test.ts (inputs are numbers/enums only, prompt allow-list, hostile fixtures) |
| AB-3 | 595 | Signup farming in open mode → per-IP signup limit 5 per hour, email normalised (case) (harness default). | delivered | test/auth.test.ts › limits registrations per IP; derives the client IP from trusted proxy hops only |
| AB-4 | 596 | Password guessing → login limited to 10 attempts per 15 minutes per IP and per email (assumed); 429. | delivered | test/auth.test.ts › limits login attempts per email and IP |
| AB-5 | 597 | Invite code guessing → codes ≥ 10 random characters, stored hashed; register limited per IP (AB-3); | delivered | test/invite-script.test.ts (160-bit codes, sha256 stored); test/auth.test.ts › limits registrations per IP |
| AB-6 | 599 | Bulk reads → lists paginated (max 100), only the user's own rows; no endpoint lists other users. | delivered | test/sessions.test.ts (50 KB body limit) |
| AB-7 | 600 | Oversized set logs to fill storage → body ≤ 50 KB, reps ≤ 200 entries, ≤ 5 sets per exercise per | delivered | test/sessions.test.ts |
| AC-1 | 606 | The vision core is tested with generated landmark sequences (no video): for each exercise, sequences for N | delivered | web/src/vision/core/setFlow.test.ts, repCounter.test.ts, formRules.test.ts (generated landmark sequences) |
| AC-2 | 609 | The rep state machine is property-tested: random noise of ±5° around any steady angle produces zero reps. | delivered | web/src/vision/core/repCounter.test.ts (noise property test) |
| AC-3 | 612 | A labelled clip set of short webcam recordings (at least 2 clean and 2 faulty clips per exercise, side | needs-human-data | labelled clip set must be recorded by the human (evals/README.md) |
| AC-4 | 615 | A clip runner (make eval) feeds each clip frame by frame through the real pose model and vision core and | partial | make eval runs vision core on pre-extracted landmarks (Python MediaPipe CPU, D-40), not the in-browser pose model; no clips yet |
| AC-5 | 619 | E2E tests run the real Workout screen in Chromium with a fake camera fed from a small recorded fixture and | delivered | web/e2e/workout-flow.spec.ts › runs a full set with injected landmarks |
| AC-6 | 623 | An e2e test monitors all network requests during a full set and fails if any request body contains image, | delivered | web/e2e/workout-flow.spec.ts › sends no media and no large bodies |
| AC-7 | 625 | An e2e test checks the camera permission denied and no camera found states (FR-7). | delivered | web/e2e/workout-camera.spec.ts › shows the permission denied message, shows the no camera found message |
| AC-8 | 626 | An e2e test navigates away from the Workout screen and asserts all media tracks are ended (NFR-7). | delivered | web/e2e/workout-camera.spec.ts › ends all media tracks on leave |
| AC-9 | 631 | Guardrail tests: for a table of inputs (pain, mild discomfort, extreme RPE, model asking for +100% reps, | delivered | test/coach-guardrails.test.ts, test/coach-next-set.test.ts |
| AC-10 | 634 | Coach quality check (manual target make coach-check, not in the default run): runs ~20 scripted set | needs-human-data | make coach-check ready (test/evals/coach-check.test.ts); needs a reachable model (B-1) |
| AC-11 | 649 | NFR-2 and NFR-3 are verified by hand on the owner's Mac using the developer panel, because headless CI | manual-pending | owner runs the manual FPS/latency check on a Mac |
| AC-12 | 637 | Provider chain tests with the fake provider scripted to time out, return invalid JSON twice, exceed its | partial | test/coach-limits.test.ts via coachCall; POST /api/coach/next-set with FR-31 clamp in ST-08 |
| AC-13 | 627 | An e2e test loads the Workout screen in an insecure context and sees the FR-42 message, and no camera | delivered | web/e2e/workout-camera.spec.ts › blocks the camera in an insecure context |
| AC-14 | 643 | With REGISTRATION_MODE=invite, registration without a code, with an unknown code, an expired code or a | delivered | test/auth.test.ts › enforces invite codes in invite mode |
| AC-15 | 646 | Deployment smoke check (manual, run by the owner after a deploy) against https://health.zilpelwar.com | manual-pending | owner runs `make -f Makefile.local smoke URL=https://health.zilpelwar.com` after deploying (docs/DEPLOY.md) |
| AC-16 | 651 | docker compose up --build from a fresh clone serves the UI on :8080 and GET /api/healthz returns | partial | images built and compose stack answered /api/healthz and served :8080 by hand in the sandbox; scripts/fresh-clone-check.sh to run at release |
| AC-17 | 654 | API tests cover every API-n row: happy path, validation error, auth error, not found and another user's | delivered | API: test/*.test.ts per module; offline e2e in workout-flow.spec.ts |
| AC-18 | 656 | Every UI-n screen passes axe (WCAG AA) and has no horizontal overflow at its viewports, in light and dark. | partial | web/e2e/auth.spec.ts axe + overflow for login/register; other screens later |
| AC-19 | 657 | A test asserts the exercise catalogue in the API response equals the one bundled in the web build (FR-41). | delivered | web/src/vision/catalogue.test.ts + test/exercises.test.ts compare against web/src/vision/fixtures/exercises-response.json |
| AC-20 | 658 | A test asserts GET /api/health and logs contain no tokens, keys or credentialed URLs (FR-46, NFR-13). | delivered | test/health.test.ts › logs contain no secrets; health output test |
| S-1 | 387 | GET /api/config returns appName and registrationMode (D-11) | planned | — |
| S-2 | 386 | GET /api/coach/status returns runsOn and label (D-11, FR-47) | planned | — |
| S-3 | 564 | POST /api/auth/refresh renews a 1 h token (D-6, NFR-15) | planned | — |
| S-4 | 423 | RPE labels shown in plain language in Set feedback (FR-29) | planned | — |
| S-5 | 436 | Light and dark themes following the system, with a toggle (§7) | planned | — |
| S-6 | 334 | Admin script npm run invite:create (FR-43) | planned | — |

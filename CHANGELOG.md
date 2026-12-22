# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [Unreleased]

### Added (CR-4: phones as extra camera angles)
- Workout: "Add phone camera" shows a QR code; up to two phones join without an account or an app. The camera with the best side
  view counts, another takes over when it loses you, and a camera in front of you checks your knees and sideways lean.
- New phone page `/camera`. The pose model runs on the phone; only body-point numbers are sent, and nothing is stored.
- API: `POST /api/camera-links`, `POST /api/camera-links/join`, WebSocket `GET /api/camera-links/socket`; error code
  `CAMERA_LINK_FULL` (409). Settings `CAMERA_LINK_*` (`.env.example`).
- `GET /api/exercises`: optional `frontRules` on squat and lunge; rule ids `knees_caving` and `leaning_sideways` are accepted in
  set logs.
- Migration `009_camera_links.sql` (two new tables, additive). Backward compatible. The reverse proxy must allow WebSockets
  (docs/DEPLOY.md §3).

### Added (CR-3: free spoken answers understood by the coach model)
- `POST /api/coach/understand`: signed-in users' free post-set answers ("my left knee felt a bit off on the last
  few") are read by the coach model into effort, pain, where it hurts, side, next step or a command. Enums only out;
  transcript ≤ 200 characters in. Model-agnostic: own provider order `COACH_UNDERSTAND_PROVIDERS` (default
  `COACH_PROVIDERS`), timeout `COACH_UNDERSTAND_TIMEOUT_MS` (2000, below the browser's 2.5 s wait).
- Abuse limits for it, separate from the coach limit: `COACH_UNDERSTAND_USER_HOURLY_LIMIT` (120),
  `COACH_UNDERSTAND_USER_DAILY_LIMIT` (400), `COACH_UNDERSTAND_IP_MINUTE_LIMIT` (30); provider daily caps shared with
  the coach; kill switch `COACH_UNDERSTAND_ENABLED=no`.
- `GET /api/coach/status` adds `understandsSpeech` and `sendsTranscriptToProvider`.
- Workout: the phrase rules still read every answer first and decide alone for guests, short answers, pain words and
  commands; the model fills gaps and can only make a pain answer more cautious. The pain stop caption names the body
  part when one was heard.
- Disclosure on Onboarding, Settings and Privacy; the landing line is now "Video never leaves your browser; only
  numbers and the text of spoken answers reach the server".
- No migration. Backward compatible: existing endpoints and responses unchanged apart from the two new status fields.

### Changed (build and docs housekeeping)
- `npm --prefix web run build` prepares the self-hosted MediaPipe files and the Credits licence file once, not twice:
  the Vite plugin in `web/vite.config.ts` is the only caller of `copy-mediapipe.mjs` and `third-party-licenses.mjs`
  for every Vite run (dev server, `vite build`, Docker image, CSP e2e build). The model sha256 check, the committed
  manifest and `npm run copy-mediapipe [-- --check]` are unchanged.
- Removed five unreferenced screenshots from `docs/screenshots/` taken before CR-1 and CR-2 (`auth-error.png`
  password sign-in, `home.png`, `onboarding-step2.png`, `workout.png`, `workout-flow.png`). The e2e specs still write
  fresh copies to `.harness/screenshots/` on every run.

### Changed (CR-2: Pulsewise name, public landing page, About / Privacy / Disclaimer / Credits)
- The product is called Pulsewise everywhere: `APP_NAME` defaults to `Pulsewise` (was `Health`) in `src/config.ts`,
  both compose files and `.env.example`, so `GET /api/config` returns `"appName": "Pulsewise"` and the sign-in email
  says "Your Pulsewise sign-in code". Deployments that set `APP_NAME` keep their value. Web: shell brand, tab titles
  (`<Page> · Pulsewise`), meta description and Open Graph tags.
- New public landing page at `/` for visitors who are not signed in (signed-in users still get Today there). The
  guest exercise picker moved from `/` to `/start`; "Continue without signing in", the guest nav's Today, leaving a
  guest workout and signing out lead there or to the landing page. Old bookmarks of `/` still work.
- New public pages `/about`, `/privacy`, `/disclaimer`, `/credits`, linked from a footer on every app page and under
  the sign-in card. The safety notice text now has one source (`web/src/content/safety.ts`) for Onboarding and the
  Disclaimer.
- The web build writes `/licenses/third-party.txt` (licence and NOTICE text of every shipped package, generated from
  node_modules by `web/scripts/third-party-licenses.mjs`).
- No endpoint, migration or API contract change beyond the `appName` default.

### Changed (CR-1: voice-first workout, guest mode, passwordless sign-in)
- Sign-in is passwordless: `POST /api/auth/email/start` sends a 6-digit code and a link; `POST /api/auth/email/verify`
  signs in or creates the account. Sessions last 90 days (sliding) through an HttpOnly `pw_refresh` cookie with
  rotation; the access token stays in memory.
- Removed: `POST /api/auth/register`, `POST /api/auth/login`, Bearer refresh, and `DELETE /api/me {password}`
  (now `{code}`). Not backward compatible: clients must use the email flow. Existing password accounts sign in by email.
- New `POST /api/me/import`: moves guest data from the browser into the account on first sign-in (≤ 5 sessions per
  call, 50 per account).
- Guest mode: pick an exercise and start without an account; data stays in the browser.
- Workout is voice-first: the app speaks the countdown and asks reps, effort and pain by voice, with buttons as backup.
- Registration is open by default (`REGISTRATION_MODE=open`).
- Migrations: `007_email_login.sql` (nullable `password_hash`, `email_login_codes`, `refresh_tokens`),
  `008_guest_import.sql` (`client_id`, `source`, nullable plan fields on sessions).
- Compose: Mailpit added for local sign-in emails.

### Fixed (CR-1 review)
- Web: a first-load refresh that fails without a 401 (offline, 5xx, 429) no longer turns a signed-in user into a
  guest; the app shows "Reconnecting" and retries with growing waits.
- `POST /api/auth/refresh`: 600 per hour per IP (was 60) plus 60 per hour per login (`AUTH_REFRESH_FAMILY_LIMIT_PER_HOUR`);
  the Bearer-only form's dead code is removed (it already answered 401).
- `POST /api/auth/email/start`: the email is sent after the code row is committed, so a slow mail server holds no
  database connection or lock; a failed send still leaves the previous code valid.
- `POST /api/me/import`: at most 50 imported sessions per account (422 `IMPORT_LIMIT_REACHED`), body limit 268 KB
  (was 1 MB), optional top-level `settings`, merged settings kept within 8 KB, a re-sent session gets its new sets.
- Web: guest import removes only what it moved (another tab's writes survive); a running guest workout keeps the
  browser store when another tab signs in; settings-only guest data is imported; a permanent import refusal shows
  Try again / Discard instead of retrying silently; guest Today/History say when older workouts were dropped.
- Voice workout: "it hurts" at the effort question saves the set with pain (RPE 10); "stop" mid-dialog keeps the reps;
  the speech end fallback no longer reopens the microphone while the coach is still speaking.

## [0.1.0] - 2026-12-07

Initial release.

### Added
- Accounts: register, login and token refresh (HS256 JWT, 1 h expiry, refresh capped 12 h after first login);
  registration modes `open`, `invite` and `closed`; invite codes (hashed, single or multi use, expiry); account
  deletion with a cascade over every user-owned row.
- Profile, safety notice and readiness questionnaire with clearance acknowledgement; per-user settings (voice,
  camera, voice input, developer, push-up variant).
- Exercise catalogue served from `shared/exercises/`: squat, push-up, lunge, glute bridge, plank, with form rules.
- Coach: 4-week plan generation, next-set recommendation with guardrail clamps (pain stops an exercise), session
  summary, coach status; ordered provider chain (`openai_compatible` providers, `rules` fallback, `fake` for
  tests) with timeout, retry, schema validation, per-user limits and global daily request and token budgets.
- Sessions and set logs: start from the active plan, log each set once (idempotent, 409 `SET_EXISTS`), complete
  (idempotent), list, view, delete.
- Web UI (React 19, Vite, Tailwind, design-system kit): Login, Register, Onboarding, Today, Plan, Workout
  (immersive), Set feedback dialog, Session summary, History, Settings; light and dark themes.
- In-browser vision: MediaPipe Pose Landmarker (self-hosted `lite` model and WASM), One Euro smoothing, setup
  checklist, calibration, ghost skeleton, rep state machine with partial reps, lunge sides, plank hold timer,
  form cues, speech cues and voice commands, offline retry queue for unsaved sets. No video leaves the browser.
- Abuse protection backed by Postgres counters: global 300/min per IP, register, login, delete-account, coach,
  session-list (120/min per user and per IP) and session-start (20/hour per user) limits; JSON NUL and depth guard.
- Operations: `GET /api/healthz` (exempt from the global limit) and `GET /api/health` (coach providers and
  budgets); Docker Compose for local and cloud profiles; smoke check, invite-code script, k6 load test, black-box
  red-team suite, eval runners (`make eval`, `make coach-check`, `make ollama-check`).
- Documentation: README, API, architecture, screens, deployment, decisions, spec audit, red-team report.

### Known limitations
See "Known limitations" in the README and `docs/SPEC-AUDIT.md`: no real model has answered yet (the `rules`
provider serves all coach calls), pose accuracy is unmeasured on real people (no labelled clips), and the real
domain and the hardware FPS/latency checks are manual-pending.

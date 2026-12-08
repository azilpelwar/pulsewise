# Changelog

All notable changes to this project are documented here. The format follows
[Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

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

# Pulsewise

Pulsewise is a browser fitness coach for beginners. It tracks your body through the webcam with a pose
model that runs entirely in the browser (MediaPipe, self-hosted model and WASM, no CDN), counts reps, shows a
target-pose ghost, speaks short form cues, and keeps a 4-week plan. Between sets a coach plans the programme,
recommends the next set and summarises each session through an OpenAI-compatible provider chain (local model,
hosted model) with a deterministic `rules` fallback that always answers. No video or image ever leaves the browser:
only numbers (reps, effort, pain answer) reach the API, plus, for signed-in users with a hosted model set up, the text
of spoken answers after a set (CR-3). Stack: Node 22, Fastify 5, Postgres 16, React 19 + Vite,
nginx. Production target: https://health.zilpelwar.com (one origin, API under `/api`).

| Landing page | Workout | Session summary |
|---|---|---|
| ![Landing page](docs/screenshots/landing.png) | ![Workout](docs/screenshots/workout-flow-counting.png) | ![Session summary](docs/screenshots/session-summary.png) |

Visitors who are not signed in land on a public page at `/` (CR-2.2) and can start a workout at `/start` without an
account. About, Privacy, Disclaimer and Credits (`/about`, `/privacy`, `/disclaimer`, `/credits`) open without signing
in; Credits links the generated third-party licence text (`/licenses/third-party.txt`).

More: [Today](docs/screenshots/today.png), [Privacy](docs/screenshots/privacy.png), [Plan](docs/screenshots/plan.png), [History](docs/screenshots/history.png), [Settings](docs/screenshots/settings.png),
[Onboarding](docs/screenshots/onboarding.png), [Sign in](docs/screenshots/auth.png).

## Quick start

Needs Docker with Compose. From a fresh clone:

```bash
docker compose up --build
```

- UI: http://localhost:8080
- API: http://localhost:8080/api (through nginx, same origin). The app container is also published directly on
  `127.0.0.1:3000` and the web container on `127.0.0.1:8080`; both bind loopback only. Migrations run on start.
- Health: `curl http://localhost:8080/api/healthz` returns `{"status":"ok"}`.
- Ports taken by another project? `cp docker-compose.override.example.yml docker-compose.override.yml` (gitignored)
  and edit the ports in it: the example serves the UI on http://localhost:8090. `docker compose up -d --build` picks it up.

Sign in by email and read your profile (needs `curl` and `jq`; the email is unique per run). Locally, sign-in emails
go to Mailpit at http://localhost:8025 instead of a real inbox:

```bash
export BASE=http://localhost:8080/api
EMAIL="demo-$RANDOM@example.com"

# 1. Ask for a sign-in code: 202 {"sent":true}
curl -s -w '\nHTTP %{http_code}\n' -X POST "$BASE/auth/email/start" -H 'content-type: application/json' \
  -d '{"email":"'"$EMAIL"'"}'

# 2. Read the 6-digit code from Mailpit
CODE=$(curl -s "http://localhost:8025/api/v1/message/latest" | jq -r .Text | grep -oE '\b[0-9]{6}\b' | head -1)
echo "$CODE"           # six digits

# 3. Verify it and keep the access token: 200 { token, user, created: true }
TOKEN=$(curl -s -X POST "$BASE/auth/email/verify" -H 'content-type: application/json' \
  -d '{"email":"'"$EMAIL"'","code":"'"$CODE"'"}' | jq -r .token)
echo "$TOKEN"          # a long JWT, not "null"

# 4. Read the profile: 200, every profile field null until onboarding is done
curl -s -w '\nHTTP %{http_code}\n' "$BASE/me/profile" -H "authorization: Bearer $TOKEN"
```

Expected from step 4: `{"displayName":null,"experience":null,"goal":null,"daysPerWeek":null,"sessionMinutes":null,"heightCm":null,"weightKg":null,"settings":{},"safetyAcceptedAt":null,"onboardingComplete":false}`
and `HTTP 200`. In the UI, camera access works on `localhost` (a secure context); anywhere else it needs HTTPS.

Without a model the coach runs on the built-in `rules` provider (`COACH_PROVIDERS=rules`, the default).

## Tests, load test, evals

| Task | Command |
|---|---|
| Lint, typecheck, format check and tests (API and web; needs Docker for Postgres) | `make check` |
| Browser end-to-end tests with axe and overflow checks (Playwright, real API) | `make e2e` |
| Load test: k6 on an isolated, seeded stack, then data-integrity SQL. Results in [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md#performance) | `make load` |
| Black-box attack probes against the running app (`make up` first) | `make redteam` |
| Spec vs delivered | `make spec-audit` |
| Fresh-clone proof | `make fresh-clone` |
| Pose and coach evals ([docs/EVALS.md](docs/EVALS.md)) | `make eval`, `make coach-check`, `make ollama-check` (below) |

## Deployment profiles (FR-34)

The same images run in every profile; only environment variables differ (`.env.example` lists all of them, with
placeholders). Full owner steps for the cloud profile, TLS, invite codes and backups are in [docs/DEPLOY.md](docs/DEPLOY.md).

| Profile | Start | Coach chain | Environment |
|---|---|---|---|
| `local` (development default) | `docker compose up --build` | `local,rules` with Ollama on the Mac, or `rules` only (default) | `COACH_PROVIDERS=local,rules`, `COACH_LOCAL_KIND=openai_compatible`, `COACH_LOCAL_BASE_URL=http://host.docker.internal:11434/v1`, `COACH_LOCAL_MODEL=<model, about 7-8B>`, `COACH_LOCAL_LABEL`. `TRUST_PROXY_HOPS=1` (set by compose) |
| `demo-tunnel` | the `local` profile plus a tunnel agent pointing at `localhost:8080` | same as `local` | as `local`, plus `PUBLIC_ORIGIN=https://<tunnel host>`, `TRUST_PROXY_HOPS=2`, `REGISTRATION_MODE=invite`, a real `JWT_SECRET` (`openssl rand -base64 48`) |
| `cloud` (production) | `docker compose -f docker-compose.cloud.yml up -d --build` | `hosted,rules` | required `DATABASE_URL` (managed Postgres), `JWT_SECRET`, `PUBLIC_ORIGIN=https://health.zilpelwar.com`; `REGISTRATION_MODE=invite`; `COACH_PROVIDERS=hosted,rules` with `COACH_HOSTED_KIND`, `COACH_HOSTED_BASE_URL`, `COACH_HOSTED_MODEL`, `COACH_HOSTED_AUTH_TOKEN` (secret store only), `COACH_HOSTED_LABEL`. `TRUST_PROXY_HOPS=2` (host proxy + nginx) |

Local model: run Ollama natively on the Mac (so it can use the GPU) and pull an instruction model. The shipped
`docker-compose.yml` forwards only `COACH_PROVIDERS` to the app container, so put the `COACH_LOCAL_*` variables in a
`docker-compose.override.yml` under `services.app.environment` (Compose loads it automatically); `make ollama-check`
then confirms the model answers. Model names, URLs and the public origin are configuration, never literals in code.
Other knobs: `COACH_USER_HOURLY_LIMIT` (30), `COACH_USER_MINUTE_LIMIT` (5), `COACH_DAILY_REQUEST_CAP`,
`COACH_DAILY_TOKEN_CAP`, `COACH_TIMEOUT_MS` (20000), `<NAME>_MAX_CONCURRENCY`.

## Evaluations

Two checks need data or a model that only the owner has, so they are never part of `make check`. Details and the
current results are in [evals/README.md](evals/README.md) and [docs/EVALS.md](docs/EVALS.md).

| Command | What it does | Needs |
|---|---|---|
| `make eval` | Rep count error, rule recall and false cues per minute on your labelled clips (AC-4), against NFR-4 and NFR-5 | clips and labels in `evals/ground-truth/clips/` (AC-3) |
| `make coach-check` | About 20 synthetic set histories through the configured coach: schema-valid rate, clamp rate, every message (AC-10) | a model in `.env` (`COACH_PROVIDERS=rules` runs offline, without model rates) |
| `make ollama-check` | Is the local model reachable and answering | Ollama running, `COACH_*` in `.env` |

Until the clips exist, `make eval` prints `needs-human-data` and writes nothing.

### Manual FPS and latency check (NFR-2, NFR-3, AC-11)

Headless CI has no GPU, so frame rate and latency are measured by hand on a 2020-or-newer Apple-silicon MacBook in
current Chrome with the `lite` model and the GPU delegate.

1. Start the app (`docker compose up --build`), open http://localhost:8080 in Chrome, sign in and open a workout
   with a camera at 1280x720. Turn on the developer panel (Settings, or the overlay toggle on Workout, FR-40) and
   check it shows model `lite` and delegate GPU.
2. Do one 60 s set of squats in side view and watch the panel. Write down the median FPS over the set (NFR-2: at
   least 24 FPS).
3. In the same set write down the median inference + draw time in ms (NFR-3: at most 40 ms).
4. Move quickly (a fast arm or hip movement) and confirm the overlay follows within 100 ms (NFR-3), then trigger a
   form rule on purpose and time the spoken cue: it must start within 1 s (NFR-3, FR-24 cue policy).
5. Record the four numbers (median FPS, median inference + draw ms, overlay lag, cue delay), the Mac model, the
   Chrome version and the date in `docs/SPEC-AUDIT.md` (rows NFR-2, NFR-3, AC-11: `manual-pending` becomes
   `delivered` only with these numbers; below target stays a gap).

## Known limitations

From the spec audit of 2026-12-07, with the CR-1 rows re-checked on 2026-12-08 (`docs/SPEC-AUDIT.md`, live stack with the `rules` coach). Every
spec item that is not `delivered`, one line each; none has been accepted yet. Run `./scripts/spec-audit.sh --gaps` for
the current list.

Coach model (blocker B-1: no model reachable from the build environment, `COACH_PROVIDERS=rules`):
- FR-28 plan generation: worked-around, the `rules` template plan answers; needs a model in `COACH_PROVIDERS` + `make coach-check`.
- FR-30 next-set recommendation: worked-around, `rules` answers; needs a model.
- FR-32 session summary: worked-around, `rules` template summary; needs a model.
- FR-33 provider adapter and chain: worked-around, only `rules` configured; `openai_compatible` never reached a real server.
- LLM-1 plan prompt: worked-around, model prompt/schema tested on a stub only.
- LLM-2 next-set prompt: worked-around, same.
- LLM-3 summary prompt: worked-around, same.
- FR-35 timeout/retry/schema on model calls: fixture-only, tested against a local stub server.
- INT-1 OpenAI-compatible provider: fixture-only, stub server only; run `make ollama-check`.
- FR-44 global daily request/token caps: fixture-only, tested with the scripted `fake` provider.
- FR-45 per-provider concurrency limit: fixture-only, `fake` provider only.
- EC-12 budget reached → provider skipped, `budgetRemaining: 0`: fixture-only, `fake` provider only.
- AB-1 coach cost abuse: partial, per-user 429 works live; global and concurrency caps only with the `fake` provider.
- AC-10 coach quality check: needs-human-data, `make coach-check` needs a model and the owner's ~20 graded histories.

Pose accuracy on a real person (blocker B-2: labelled clips not recorded yet; vision logic proven on synthetic and injected landmarks only):
- AC-3 labelled clip set: needs-human-data, record ≥ 2 clean + 2 faulty clips per exercise into `evals/ground-truth/clips/`.
- NFR-4 rep accuracy: needs-human-data, run `make eval` on the clips.
- NFR-5 form-rule accuracy: needs-human-data, run `make eval` on the clips.
- AC-4 clip runner: partial, `make eval` uses landmarks pre-extracted with Python MediaPipe (D-40), not the in-browser model; no clips.
- FR-6 form rules: partial, catalogue served live; detection only on synthetic frames.
- FR-10 One Euro smoothing and visibility cut-off: fixture-only.
- FR-11 mirrored video and overlay: fixture-only; check by hand with a webcam.
- FR-12 setup checklist: fixture-only (passes on injected landmarks in e2e); item 1 unit-tested on two synthetic poses, see EC-1.
- FR-13 pause on lost tracking: fixture-only.
- FR-14 calibration: fixture-only.
- FR-15 ghost from measured segment lengths: fixture-only.
- FR-16 ghost and failing-joint drawing: fixture-only.
- FR-18 rep state machine: fixture-only (counts injected squats on screen).
- FR-19 partial reps: fixture-only.
- FR-20 lunge left/right counts: fixture-only.
- FR-21 plank hold timer: fixture-only.
- FR-22 per-rep records and set summary: fixture-only (saved through the real API from injected landmarks).
- FR-23 set end (target, hold, End set, 10 s auto-end): fixture-only.
- EC-2 short landmark flicker: fixture-only.
- EC-3 ±5° noise gives zero reps: fixture-only.
- EC-4 uneven lunge sides: fixture-only.
- EC-5 plank break of exactly 1 s: fixture-only.
- EC-6 10 s out of frame → auto-end prompt: fixture-only, not in e2e.
- EC-7 camera unplugged mid-set: fixture-only (mocked track end); check by hand.
- S-7 knees-down push-up anchor: partial, setting saves live; anchor swap only on synthetic frames.
- EC-1 two people in frame: fixture-only, detection of a second pose is wired and unit-tested on synthetic poses; not checked with two real people.

Pose model, voice and browser:
- FR-8 pose model variants: partial, only the `lite` model is shipped; the Settings `full` choice has no effect.
- ML-1 on-device pose model: partial, `full` model missing and accuracy needs the clip set.
- FR-17 ghost/skeleton toggles: partial, the switches toggle but no test checks the canvas stops drawing.
- FR-24 spoken cues: partial, cue policy and text tested with mocked speech; never heard in an automated run.
- FR-26 voice input: partial, on by default with the vendor note (CR-1.14, seen on the stack); never recognised from a real microphone.
- MED-2 microphone: partial, requested with the camera on "Start workout" (CR-1.14) and the mic-refused fallback seen on the stack; never used by a real microphone. In Chrome, blocking the combined prompt blocks the camera too.
- NFR-6 offline vision: deferred (CR-1.17, online only, accepted in chat 2026-12-08); unsaved sets are still queued and retried (EC-8).

Voice-first workout, guest mode and email (CR-1; real microphone, camera and speaker: manual check pending):
- UI-6 / CR-1.12 post-set dialog (spoken RPE, pain, recommendation, next step): partial, e2e with injected landmarks and scripted speech only.
- CR-1.10 one-tap start with auto 3-2-1: partial, camera+mic request and spoken checklist seen on the stack; auto start only with injected landmarks.
- CR-1.11 set auto-end (target, "stop"/"done", 3 s still): partial, synthetic frames and scripted speech only.
- CR-1.13 English answer grammar: partial, tested on text; never on real speech.
- CR-1.15 summary read aloud: partial, unit test with mocked speech only.
- CR-1.7 guest workout in the browser: partial, guest start and storage seen on the stack; guest sets and in-browser recommendation only with injected landmarks.
- CR-1.6 email transport: partial, SMTP to Mailpit works on the stack; Resend tested against a stub only; no production email account configured.

Pulsewise name and public pages (CR-2):
- CR-2.4 spec-audit re-run and Live proposal: deferred, Ankur's own review step.
- CR-2.5 no-account demo: deferred, superseded by guest mode (CR-1.7, CR-1.18).
- CR-4.1, CR-4.2, CR-4.3, CR-4.6, CR-4.7 phones as extra cameras: partial, run with browser windows as phones; never on a real phone.
- CR-4.4, CR-4.5 switching cameras and front-view checks (knees, sideways lean): fixture-only, synthetic people; thresholds not tuned on real recordings.

Hardware and deployment (blocker B-3: the owner's Mac and the real domain):
- NFR-2 frame rate ≥ 24 FPS: manual-pending, see "Manual FPS and latency check" above.
- NFR-3 latency (overlay ≤ 100 ms, cue ≤ 1 s): manual-pending, same procedure.
- AC-11 manual FPS/latency check: manual-pending, same procedure.
- AC-15 deployment smoke check: manual-pending, run `scripts/smoke.sh https://health.zilpelwar.com` after deploying (docs/DEPLOY.md).
- FR-42 HTTPS only outside localhost: partial, redirect and HSTS work behind the proxy header locally; the real domain is not deployed.
- FR-34 three deployment profiles: partial, documented above; the local-model and cloud profiles have never been run (the human deploys).

## Documentation

| File | What |
|---|---|
| [docs/API.md](docs/API.md) | Every endpoint: request, responses, errors, limits |
| [docs/ARCHITECTURE.md](docs/ARCHITECTURE.md) | Components, request lifecycle, data model, concurrency, security, performance |
| [docs/SCREENS.md](docs/SCREENS.md) | Screens, routes, API calls and states |
| [docs/DEPLOY.md](docs/DEPLOY.md) | Deploying to https://health.zilpelwar.com |
| [docs/DECISIONS.md](docs/DECISIONS.md) | Numbered design decisions and spec ambiguities |
| [docs/SPEC-AUDIT.md](docs/SPEC-AUDIT.md) | Every spec requirement and its status on real data |
| [docs/REDTEAM.md](docs/REDTEAM.md) | Latest red-team report |
| [docs/EVALS.md](docs/EVALS.md) | Pose and coach eval results |
| [CHANGELOG.md](CHANGELOG.md) | Release notes |

## How this was built

Built with the agent-harness in auto mode: spec (`SPEC.md`) -> plan (`docs/PLAN.md`) -> story cards (`docs/stories/`)
-> slices and screens built test-first -> independent reviews -> red team -> spec audit, with an orchestrator
standing in for the human and logging every decision and blocker. The run log, decisions and open blockers are in
[docs/auto/](docs/auto/) (`STATE.md`, `AUTO-DECISIONS.md`, `BLOCKERS.md`).

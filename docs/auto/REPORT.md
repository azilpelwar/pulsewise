# Auto-mode report · pulsewise · 2026-12-08

Branch `auto/20261207-183049` (pushed to github.com/azilpelwar/pulsewise; not merged). Spec audit at `a2d5716`:
157 rows, **104 delivered, 53 not delivered, none accepted** (only you can accept a gap).

## Not delivered

| Status | Count | Rows | What closes them |
|---|---|---|---|
| worked-around | 7 | FR-28, FR-30, FR-32, FR-33, LLM-1, LLM-2, LLM-3 | Coach answers come from the `rules` fallback (`COACH_PROVIDERS=rules`). Connect a model (B-1), then `make coach-check`. |
| fixture-only (coach) | 5 | FR-35, FR-44, FR-45, INT-1, EC-12 | Proven against a stub server and the `fake` provider only. A real local or hosted provider (B-1). |
| fixture-only (vision) | 20 | FR-10–FR-16, FR-18–FR-23, EC-1–EC-7 | Pose logic proven on synthetic and injected landmarks, not a real person. Labelled clips + `make eval` (B-2), or a webcam check. |
| needs-human-data | 4 | AC-3, NFR-4, NFR-5, AC-10 | Labelled clips (B-2); AC-10 also needs a model and your graded histories. |
| manual-pending | 4 | NFR-2, NFR-3, AC-11, AC-15 | FPS and latency on your Mac (README procedure); smoke check after you deploy (B-3). |
| partial | 13 | FR-6, FR-8, ML-1, FR-17, FR-24, FR-26, MED-2, NFR-6, AB-1, FR-34, FR-42, AC-4, S-7 | FR-8/ML-1: only the `lite` model ships. FR-24/26, MED-2: speech and mic tested with mocked browser APIs. NFR-6: no service worker. FR-34/FR-42: profiles documented, never deployed. AC-4: eval uses Python-extracted landmarks. Details per row in docs/SPEC-AUDIT.md and README "Known limitations". |

## What was built

- API (Fastify 5, Postgres 16): auth with invites and refresh, profile and safety screening, exercise catalogue,
  coach provider chain (OpenAI-compatible client, `rules` fallback, guardrails, per-user and global cost limits),
  4-week plans, sessions and set logs, next-set and summary coach, health and config.
- Web (React 19, Vite, Tailwind 4, harness design kit): 9 screens (login/register, onboarding, Today, Plan, Workout,
  Set feedback, Session summary, History, Settings), light and dark themes.
- In-browser vision: self-hosted MediaPipe Pose (lite), framework-free vision core (smoothing, angles, setup check,
  form rules, rep state machine, hold timer, ghost), voice cues and optional voice commands, offline set queue.
- Eval tooling: `make eval` clip runner, `make coach-check`, `make ollama-check`. Deploy config and docs for the
  three profiles (`docs/DEPLOY.md`), k6 load test, red-team probes (`make redteam`).

## Review these first

1. 🔴 Coach guardrails and the step reference (D-8, D-37, D-43): `src/modules/coach/guardrails.ts`, `service.ts`
   against SPEC.md FR-31 and the examples at SPEC.md:456–462.
2. 🔴 Auth and limits (D-26, D-44): `src/plugins/auth.ts`, `src/config.ts` secret refusal, the extra limits beyond
   the spec (session list 120/min, session starts 20/hour). Accepted risks: no token revocation before 1 h expiry;
   login lockout of an email for 15 min (AB-4 as written).
3. 🔴 Offline set queue per user (D-42): `web/src/vision/pendingSets.ts`, `web/src/pages/Workout.tsx`.
4. 🟡 Clip format for your recordings (D-40) before you record: `evals/README.md`, `docs/EVALS.md`.
5. 🟡 `docker-compose.yml` publishes 3000 and 8080 on 127.0.0.1 only (D-44): the tunnel profile in DEPLOY.md.

## Fallbacks still in place

- Coach: `COACH_PROVIDERS=rules`. Switch: `COACH_PROVIDERS=local,rules` with `COACH_LOCAL_*`, or `hosted,rules` with
  `COACH_HOSTED_*` (README "Deployment profiles"; the local profile needs a compose override to pass the vars).

## Blockers (docs/auto/BLOCKERS.md)

B-1 coach model, B-2 labelled clips, B-3 Mac FPS check and deployment. All worked around; none stopped the run.

## Harness issues found (not changed: harness files are read-only here)

- `scripts/smoke.sh` requests `/api/api/healthz` when `HEALTH_PATH` already starts with `/api` (worked around in
  Makefile.local `smoke`).
- Root Makefile `eval` hides failures (`2>/dev/null || echo`); overridden in Makefile.local.
- `make fresh-clone` and `make load` build with plain `--build`, so behind a TLS-intercepting proxy they fail unless
  images are pre-built with the `extra_ca` secret. Fresh-clone was proven by hand (AC-16).
- `scripts/fresh-clone-check.sh` runs `docker compose down` on the dev project, which stops the dev database.

## Checks

- Last `make check` (full scope, incl. web e2e + axe): green at `a2d5716` (407 s). API suite 780 tests.
- Red team: mid-way 0 FAIL / 3 RISK (2 fixed, 1 accepted); final 0 FAIL. Log scan and invariants clean.
- Load: p95 35 ms at 50 VUs, 0 errors, 9 invariants clean (bench stack with limits raised).
- Fresh clone: health 200 in 10 s after `up`, UI and `/api` proxy on :8080.

## Commits on the branch

14 commits from `cb7a24d` (harness install) to the final checkpoint; `git log --oneline auto/20261207-183049`.

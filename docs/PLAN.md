# Build plan

Cards in `docs/stories/` hold the detail; this file holds the order. Audit ids per card = the card's `Spec ids:` line.

## Build order
1. [ST-01](stories/ST-01-auth.md) · auth · slice · — · 🔴
2. [ST-02](stories/ST-02-profile-safety.md) · profile-safety · slice · ST-01 · 🟡
3. [ST-03](stories/ST-03-exercises.md) · exercises · slice · ST-01 · 🟡
4. [ST-04](stories/ST-04-coach-providers.md) · coach-providers · slice · ST-01 · 🔴
5. [ST-09](stories/ST-09-vision-core-signal.md) · vision-core-signal · slice (web, no UI) · ST-03 · 🟡
6. [ST-05](stories/ST-05-coach-limits.md) · coach-limits · slice · ST-04 · 🔴
7. [ST-06](stories/ST-06-plans.md) · plans · slice · ST-02, ST-04, ST-05 · 🟡
8. [ST-10](stories/ST-10-vision-core-counting.md) · vision-core-counting · slice (web) · ST-09 · 🔴
9. [ST-07](stories/ST-07-sessions.md) · sessions · slice · ST-02, ST-06 · 🟡
10. [ST-08](stories/ST-08-coach-next-set-summary.md) · coach-next-set-summary · slice · ST-05, ST-07 · 🔴
11. [ST-11](stories/ST-11-deployment.md) · deployment · slice · ST-05 · 🟡
12. Mid-way `/redteam` (API complete)
13. [ST-12](stories/ST-12-auth-screens.md) · auth-screens · ui-slice · ST-01 · 🟢
14. [ST-13](stories/ST-13-onboarding.md) · onboarding · ui-slice · ST-02, ST-12 · 🟡
15. [ST-14](stories/ST-14-today.md) · today · ui-slice · ST-06, ST-07, ST-13 · 🟢
16. [ST-15](stories/ST-15-plan.md) · plan · ui-slice · ST-06, ST-14 · 🟢
17. [ST-20](stories/ST-20-settings.md) · settings · ui-slice · ST-02, ST-05, ST-12 · 🟡
18. [ST-16](stories/ST-16-workout-camera.md) · workout-camera · ui-slice · ST-09, ST-14 · 🔴
19. [ST-18](stories/ST-18-session-summary.md) · session-summary · ui-slice · ST-08, ST-14 · 🟢
20. [ST-19](stories/ST-19-history.md) · history · ui-slice · ST-07, ST-18 · 🟢
21. [ST-17](stories/ST-17-workout-set-flow.md) · workout-set-flow · ui-slice · ST-08, ST-10, ST-16 · 🔴
22. [ST-21](stories/ST-21-evals.md) · evals · slice · ST-10, ST-08 · 🟡
23. `/edge-cases` + `/security-audit`, `/load-test`, `/redteam`, `/spec-audit`, `/docs`, `/release`

## Parallel plan (MAX_PARALLEL=5)
Migration numbers assigned up front: 001 scaffold, 002 ST-01, 003 ST-02, 004 ST-05, 005 ST-06, 006 ST-07.

| wave | item | command | depends on | writes |
|---|---|---|---|---|
| 1 | ST-01 auth | slice | — | src/modules/auth/, src/lib/rate-limit.ts, test/auth.test.ts, migrations/002 |
| 2 | ST-02 profile-safety | slice | ST-01 | src/modules/{profile,safety}/, test/{profile,safety}.test.ts, migrations/003 |
| 2 | ST-03 exercises | slice | ST-01 | shared/exercises/, src/modules/exercises/, test/exercises.test.ts |
| 2 | ST-04 coach-providers | slice | ST-01 | src/modules/coach/{chain,schemas,providers,prompts,templates}, test/coach-*.test.ts |
| 2 | ST-09 vision-core-signal | slice | ST-03 (catalogue types only) | web/src/vision/core/* (signal files) |
| 3 | ST-05 coach-limits | slice | ST-04 | src/modules/coach/{limits,usage-repo,status}.ts, src/modules/health/, migrations/004 |
| 3 | ST-10 vision-core-counting | slice | ST-09 | web/src/vision/core/* (counting files) |
| 4 | ST-06 plans | slice | ST-05 | src/modules/plans/, migrations/005 |
| 5 | ST-07 sessions | slice | ST-06 | src/modules/sessions/, migrations/006 |
| 6 | ST-08 coach-next-set-summary | slice | ST-07 | src/modules/coach/{guardrails,routes,service}.ts |
| 6 | ST-11 deployment | slice | ST-05 | compose files, nginx.conf, .env.example, docs/DEPLOY.md |
| 7 | ST-12 auth-screens, ST-13 onboarding, ST-14 today, ST-15 plan, ST-20 settings | ui-slice | API waves | one page + test + e2e each |
| 8 | ST-16 workout-camera, ST-18 session-summary, ST-19 history | ui-slice | wave 7 | Workout shell + vision/browser files; SessionSummary; History |
| 9 | ST-17 workout-set-flow | ui-slice | ST-16 | workout components, vision/voice, pendingSets |
| 10 | ST-21 evals | slice | ST-10, ST-08 | evals/, test/evals/, Makefile.local |
| 11 | edge-cases + security-audit | test-only | all | test files only |

ST-03 must land before ST-09 starts writing (the core imports the catalogue types); in wave 2 the orchestrator
writes `shared/exercises/types.ts` first.

## Risks
- Guardrails (FR-31) are the safety core: pure function, table-tested, plus API tests; reviewer checks every clamp.
- Coach cost: per-user limit and daily caps in Postgres; concurrency slots per process (documented).
- Invite redemption race; one active plan race; duplicate set saves.
- Vision accuracy cannot be proven without the owner's clips (NFR-4/5 `needs-human-data`); FPS needs a Mac
  (`manual-pending`). Headless e2e uses injected landmarks (D-16).
- MediaPipe in headless Chromium may fail to initialise GPU; CPU fallback and the fixture landmark source keep e2e
  deterministic.

## Data sources
No external data sources. The only outside service is the coach model (INT-1): proven against a local
OpenAI-compatible stub in tests; the real model needs the owner's Ollama or hosted token (P-1, P-2), so LLM quality
rows stay not delivered until `make coach-check` runs on a real model.

## Trap list
| Where | Exact rule | SPEC.md |
|---|---|---|
| Register password | 8–128 chars inclusive | FR-1 |
| Invite errors | missing → 400 INVITE_REQUIRED; unknown/expired/used → 422 INVITE_INVALID (same message); closed → 403 | FR-43 |
| Invite defaults | 1 use, 14 days | FR-43 |
| Profile limits | name 1–50, days 2–5, minutes 15–60, height 120–220, weight 35–250 (inclusive) | FR-4 |
| Safety | any yes needs clearanceAcknowledged → 422 otherwise | FR-3 |
| Thresholds | squat down <100 up >160; pushup <90 / >155; lunge <100 / >160; bridge <130 / >165; plank 160–195 | FR-5 |
| Debounce | ≥ 3 consecutive processed frames | FR-18 |
| Partial rep | within 30° of the down threshold, cue once per set | FR-19 |
| Setup | all items for 1.5 s continuous; body 50–90% height; side < 35%, front > 60% | FR-12 |
| Tracking lost | > 1 s (strict) | FR-13 |
| Calibration | 2 s still | FR-14 |
| Hold pause | form break > 1 s | FR-21 |
| Auto-end | 10 s out of frame, with confirmation | FR-23 |
| Cue policy | 1 per 3 s; same cue 1 per 10 s; stop interrupts | FR-24 |
| Jerky rule | > 250°/s, stop severity | FR-6 |
| Next-set bounds | reps 3–20, hold 10–90 s, sets 1–5, rest 30–180 s | FR-31 |
| Step | reps ±20% rounded, min 1; hold ±10 s | FR-31 |
| Increase | only if RPE ≤ 6 and no rule on > 1/3 of reps; decrease if RPE ≥ 9 or rule on > 1/2 | FR-31 |
| Pain | stop_exercise; mild discomfort → no increase | FR-31 |
| Message | ≤ 200 chars | FR-30 |
| Summary | 3–5 bullets | FR-32 |
| Model call | 20 s timeout, at most 1 retry | FR-35 |
| Per-user coach | 30 per hour | FR-36 |
| Daily caps | 500 requests, 500 000 tokens per hosted provider per UTC day | FR-44 |
| Concurrency | default 2 local, 10 hosted; wait ≤ 5 s | FR-45 |
| Health | FR-46 field names exactly; no secrets | FR-46 |
| Network | no body > 50 KB, no media | AC-6, NFR-1 |
| Workout gate | < 768 px message; works ≥ 1280×720 | FR-38 |
| Pagination | limit default 20, max 100 | §6 |

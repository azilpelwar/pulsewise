# Preflight

Run: 2026-12-07 · Spec: SPEC.md v2 · Environment: cloud container (Docker, Node 22, jq, make; no signed-in claude CLI,
so this run is `/autopilot` in one session, not `make auto`).

| id | What | Why (SPEC.md) | How to provide | Status |
|---|---|---|---|---|
| P-1 | Local coach model (Ollama, 7–8B instruct) | FR-33, FR-34 `local` profile, INT-1 | Ollama on the Mac; `COACH_PROVIDERS=local,rules`, `COACH_LOCAL_KIND=openai_compatible`, `COACH_LOCAL_BASE_URL=http://host.docker.internal:11434/v1`, `COACH_LOCAL_MODEL=<model>` in `.env` | optional · alternative: `rules` provider (deterministic) plus `fake` provider in tests. LLM quality rows stay not delivered until `make coach-check` runs against a real model |
| P-2 | Hosted coach provider token | FR-34 `cloud`, FR-44 | `COACH_HOSTED_*` env vars on the container host | optional · alternative: `rules`. Owner chooses provider (open question 1) |
| P-3 | Labelled webcam clips (≥ 2 clean + 2 faulty per exercise, 720p `.y4m` + JSON labels) | NFR-4, NFR-5, AC-3, AC-4 | files in `evals/ground-truth/clips/` (format SPEC.md §8b) | optional · rows stay `needs-human-data` |
| P-4 | Coach eval histories (~20) | AC-10, LLM-1–3 | `evals/ground-truth/coach/` | optional · AC-10 stays `needs-human-data` |
| P-5 | Apple-silicon Mac with webcam for FPS / latency check | NFR-2, NFR-3, AC-11 | owner runs the README manual check | optional · rows stay `manual-pending` |
| P-6 | Container host, managed Postgres, DNS for health.zilpelwar.com, TLS | FR-34 `cloud`, FR-42, AC-15 | owner creates accounts and deploys; the build ships config, `.env.example`, README steps, `scripts/smoke.sh` | optional · AC-15 stays `manual-pending` until deployed |
| P-7 | Tunnel for `demo-tunnel` | FR-34 | owner's tunnel tool | optional · documented only |
| P-8 | `JWT_SECRET` for production | NFR-13, security.md | host secret store | optional for local (dev default, documented dev-only) |
| P-9 | Human tests in `test/human/` | harness | owner writes them | optional, but the strongest check auto mode has |

<!-- preflight:begin -->
COACH_LOCAL_BASE_URL optional rules-provider
COACH_HOSTED_AUTH_TOKEN optional rules-provider
<!-- preflight:end -->

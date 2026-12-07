# Project overrides (this repo only)

Harness copied from `azilpelwar/agent-harness` at commit `1970260` (v0.13.0, 2026-12-07) with `install.sh`.
The harness repo itself is not changed. This file records what the project copy changes and why.

The earlier override plan (FormCoach `HARNESS-OVERRIDES.md`, written against harness `1ddf5e7`) proposed new
`vision.md` / `evals.md` rules, an immersive-screen exception, CSP presets and a "needs human data" audit state.
Harness v0.12–v0.13 now ships all of those generically (`harness/rules/media.md`, `evals.md`, `llm.md`,
`design-system.md` immersive screens, `security.md` header presets, audit statuses `needs-human-data` and
`manual-pending`), so they are **not** duplicated here.

## Applied

| File | Change | Why |
|---|---|---|
| `AGENTS.md` Stack | Coach model client: plain `fetch` to OpenAI-compatible chat completions inside `src/modules/coach/providers/` | Spec FR-33 provider chain; no SDK lock-in |
| `AGENTS.md` Frontend profile | Pose model (`@mediapipe/tasks-vision`, self-hosted), vision core location, speech, One Euro filter, shared exercise catalogue | Spec FR-8–FR-10, FR-41, NFR-9, NFR-12 |
| `AGENTS.md` Shared files | `shared/exercises/*`, `web/src/vision/core/index.ts`, `src/modules/coach/adapter.ts` | Every slice touches them; parallel subagents must not |

## Where things live

- Labelled clips (spec AC-3): `evals/ground-truth/clips/` (human-owned; agents are denied writes by `.claude/settings.json`).
  Format in SPEC.md §8b. Until they exist, NFR-4, NFR-5, AC-3 and AC-4 are `needs-human-data`.
- Coach eval histories (spec AC-10): `evals/ground-truth/coach/` (human-owned).
- Project-specific make targets (`make coach-check`, `make ollama-check`): `Makefile.local` (agents may edit it).

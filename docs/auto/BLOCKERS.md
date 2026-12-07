# Human-only needs

Worked around, blocked or resolved. Format: harness/rules/auto-mode.md.

## B-1 · S01 · worked-around
Need: a coach model (local Ollama on the Mac, and/or a hosted OpenAI-compatible provider token).
Why: SPEC.md FR-33, FR-34, INT-1, LLM-1–LLM-3.
Alternative used: `rules` provider (deterministic) and the `fake` provider in tests; the OpenAI-compatible client is tested against a local stub server.
What you do: local: install Ollama, `ollama pull <7–8B instruct model>`, set `COACH_PROVIDERS=local,rules`, `COACH_LOCAL_KIND=openai_compatible`, `COACH_LOCAL_BASE_URL=http://host.docker.internal:11434/v1`, `COACH_LOCAL_MODEL=<model>`; hosted: `COACH_PROVIDERS=hosted,rules` and the `COACH_HOSTED_*` vars on your host.
Then: run `make ollama-check` and `make coach-check` (AC-10); LLM rows move from fixture-only to delivered with that evidence.

## B-2 · S01 · worked-around
Need: labelled webcam clips (≥ 2 clean + 2 faulty per exercise, 720p `.y4m` + JSON labels).
Why: SPEC.md NFR-4, NFR-5, AC-3, AC-4.
Alternative used: none for accuracy; synthetic landmark tests prove the logic only. Rows stay `needs-human-data`.
What you do: record and label clips into `evals/ground-truth/clips/` (format SPEC.md §8b).
Then: `make eval`.

## B-3 · S01 · worked-around
Need: a manual FPS/latency check on an Apple-silicon Mac, and a deployment to health.zilpelwar.com.
Why: SPEC.md NFR-2, NFR-3, AC-11, AC-15, FR-34 cloud.
Alternative used: none (hardware and deploy are human steps). Rows stay `manual-pending`.
What you do: follow the README manual check; deploy per docs/DEPLOY.md; run `scripts/smoke.sh https://health.zilpelwar.com`.
Then: record results in docs/SPEC-AUDIT.md.

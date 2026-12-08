# Evals

Latest summary per use. Raw results are in `evals/results/`. Ground truth is human-owned (`evals/ground-truth/`).
How to run them: [evals/README.md](../evals/README.md). `make eval`, `make coach-check` and `make ollama-check` are
never part of `make check`.

| date | use | metric | threshold | result |
|---|---|---|---|---|
| - | clips: rep count (NFR-4) | exact on share of clips, worst error | >= 90% exact, never off by more than 1 | needs-human-data: no clips in `evals/ground-truth/clips/` (B-2) |
| - | clips: form rules (NFR-5) | recall per `warn` rule, false cues/min on clean clips | >= 80% recall, < 1 false cue/min | needs-human-data (B-2) |
| - | coach quality (AC-10) | schema-valid rate after repair, clamp rate, messages | 100% schema-valid | needs-human-data: no model reachable yet (B-1); the offline `rules` run reports no model rates |
| - | frame rate and latency (NFR-2, NFR-3) | median FPS, median inference + draw ms | >= 24 FPS, <= 40 ms | manual-pending: README "Manual FPS and latency check" (B-3) |

## Method notes

- Clips: label files (SPEC.md 8b) are the owner's; landmark sequences are extracted from the video with the app's pose
  model (`evals/tools/extract_landmarks.py`) and run through the real vision core. Fault `t` is in seconds; a fault
  counts as detected when its rule fires within 1 s of the window. Status stays `incomplete` until each exercise has
  2 clean + 2 faulty clips (AC-3).
- Coach: the 19 histories in `evals/fixtures/coach-histories.json` are synthetic inputs. "Schema-valid" means a model
  provider answered (the chain retries invalid output once, then falls through to `rules`). The check does not grade
  advice: the owner reads the messages.
- Synthetic landmark clips are used only to test the runner's wiring (`test/evals/`), never as evidence.

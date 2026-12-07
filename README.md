# Pulsewise

(Full README comes with the docs step. This file holds the sections written by the build steps so far.)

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

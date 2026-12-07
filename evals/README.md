# Evals (ground truth lives in `evals/ground-truth/`, which only the human creates)

Only a human adds or changes files in `evals/ground-truth/`. Agents never write, relabel or generate anything there
(`harness/rules/evals.md`).

- `ground-truth/clips/` - labelled webcam clips for the rep-counting and form evals (SPEC.md section 8b, AC-3).
- `ground-truth/coach/` - optional human-graded coach histories (AC-10 is a human read of the messages).

Everything else here is tooling and derived data:

| Path | What |
|---|---|
| `run-clips.ts` | `make eval`: clips through the vision core, per-clip report, NFR-4 / NFR-5 verdict |
| `coach-check.ts`, `lib/coach-check.ts` | `make coach-check` (AC-10) |
| `ollama-check.ts` | `make ollama-check` |
| `lib/clips.ts` | label and landmark formats, scoring, thresholds (pure, unit-tested in `test/evals/`) |
| `fixtures/coach-histories.json` | about 20 synthetic coach inputs. Inputs, not ground truth |
| `landmarks/` | landmark sequences extracted from the clips (`<clip>.json`), made by the owner |
| `tools/extract_landmarks.py` | extracts landmarks from a video with the app's own `pose_landmarker_lite.task` |
| `tools/synth-clips.ts` | a synthetic clip used only by a test of the wiring |
| `results/` | `<date>-clips.json`, `<date>-coach.json` |

## Adding clips (AC-3, owner)

Record at least 2 clean and 2 faulty clips per exercise (squat, pushup, lunge, glute_bridge, plank), side view, 720p,
`.y4m`. For each clip put two files in `evals/ground-truth/clips/`:

- `<name>.y4m` the recording, and
- `<name>.json` its label: `{"exercise":"squat","view":"side","reps":8,"partials":1,"faults":[{"rule":"forward_lean","t":[12.5,15]}]}`.
  `t` is `[start, end]` in seconds from the start of the clip. A clean clip has `"faults": []`. `rule` must be one of
  that exercise's rule ids (`shared/exercises/index.ts`). For plank (a hold) `reps` is ignored by the rep check.

A missing field, a bad `t` or an unknown rule is rejected with the file's name and nothing is written.

## Extracting landmarks, then running

The vision core takes landmarks, not pixels, and MediaPipe does not run headless in Node. So each clip is first turned
into a landmark file with the same model file the app ships:

```
pip install mediapipe opencv-python
python3 evals/tools/extract_landmarks.py evals/ground-truth/clips/*.y4m     # writes evals/landmarks/<name>.json
make eval
```

The script uses the Python build of the model (same `.task` file, CPU), so numbers can differ slightly from the
in-browser WASM run: the recall and false-cue figures are an estimate of what the browser does. A clip with a label but
no landmark file shows as `needs-landmarks`. The landmark file is `{"version":1,"fps":30,"aspect":1.7778,"model":"<file>","frames":[{"tMs":0,"landmarks":[[x,y,z,visibility] x33]|null}]}`.

`make eval` feeds each file through the Workout screen's pipeline (One Euro smoothing, then `SetSession`), prints a
per-clip line and writes `results/<date>-clips.json`. Scoring (`lib/clips.ts`):

- rep error = observed reps - labelled reps (hold exercises: not applicable);
- a labelled fault is detected when its rule fires within 1 s of the `t` window; recall is per exercise and rule, for
  `warn` rules;
- false cues per minute = rule firings matching no labelled fault of that rule, per minute of clip;
- NFR-4: rep count exact on at least 90% of clips and never off by more than 1. NFR-5: recall at least 80% per `warn`
  rule, and fewer than 1 false cue per minute on clean clips. Status is `incomplete` until every exercise has its 2 + 2
  clips and every clip has landmarks, even when the numbers so far look good.

Tuning: thresholds and rules change only for a reason that holds across the set (never to fix one clip). A threshold
change is a spec change.

## Coach check (AC-10)

`make coach-check` reads `COACH_*` from `.env` through the app's `loadConfig` (see `.env.example` and
`docs/auto/BLOCKERS.md` B-1), runs the 19 synthetic histories through the provider chain and the FR-31 clamp and prints
the schema-valid rate (a model provider answered after at most one retry; target 100%), the clamp rate (share of model
answers the guardrails changed) and every message, then writes `results/<date>-coach.json` (provider names and models,
never URLs or tokens). Whether the advice is sensible is your reading of the messages. Pain answers are not sent to the
coach (D-37). With `COACH_PROVIDERS=rules` it runs offline and reports no model rates.

Until these exist the matching requirements stay `needs-human-data` in `docs/SPEC-AUDIT.md`.

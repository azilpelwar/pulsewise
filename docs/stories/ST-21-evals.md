# ST-21 · evals · slice
Status: todo
Spec ids: AC-3, AC-4, AC-10, AC-11, NFR-2, NFR-3, NFR-4, NFR-5, NFR-14
Goal: As the owner I can measure rep and form accuracy on my labelled clips, coach quality on a real model, and record the manual FPS check.
Depends on: ST-10, ST-08
Risk: 🟡 evals must never fake ground truth
Capabilities: web, api, llm, ml

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-21.1 | Given clips and labels in evals/ground-truth/clips/, when make eval, then a per-clip report (rep error, rule recall, false cues/min) is written to evals/results/<date>-clips.json and compared with NFR-4/NFR-5 thresholds | SPEC.md:615 | test/evals/clip-runner.test.ts › reports per-clip results against NFR-4 and NFR-5 |
| ST-21.2 | Given no clips, then make eval exits cleanly saying needs-human-data, and writes no results | SPEC.md:612 | test/evals/clip-runner.test.ts › reports needs-human-data without clips |
| ST-21.3 | Given a label file with a missing field, then the runner rejects it with the file name | SPEC.md:612 | test/evals/clip-runner.test.ts › validates label files |
| ST-21.4 | Given make coach-check with histories and a model in .env, then schema-valid rate, clamp rate and messages are reported (never in make check) | SPEC.md:634 | test/evals/coach-check.test.ts › reports coach quality metrics |
| ST-21.5 | Given README, then a 5-step manual FPS/latency check lists the numbers to record (NFR-2, NFR-3) | SPEC.md:649 | test/evals/manual-check.test.ts › documents the manual performance check |

## Interfaces
- Commands: make eval (clips), make coach-check, make ollama-check (Makefile.local)

## Data
- none

## Files
- Writes: evals/run-clips.ts, evals/coach-check.ts, evals/README.md, test/evals/**, Makefile.local, README section
- Shared lines: —
- @covers: evals

## Out of scope
- Recording clips (owner).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

# ST-03 · exercises · slice
Status: todo
Spec ids: FR-5, FR-6, FR-41, API-6, AC-19
Goal: As the vision engine and the API, we read one exercise catalogue, so thresholds never drift.
Depends on: ST-01
Risk: 🟡 interpretation — rule metrics encoded from FR-6
Capabilities: api

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-03.1 | Given a user, when GET /api/exercises, then 200 items = exactly squat, pushup, lunge, glute_bridge, plank in order with FR-5 view, mode and thresholds | SPEC.md:154 | test/exercises.test.ts › serves exactly the five FR-5 exercises |
| ST-03.2 | Given the catalogue, then each FR-6 rule exists with its trigger threshold, severity and cue, and jerky_movement (250°/s, stop) is on every exercise | SPEC.md:164 | test/exercises.test.ts › encodes every FR-6 rule with threshold severity and cue |
| ST-03.3 | Given the catalogue module, then GET /api/exercises equals the serialised shared module (same object the web build imports) | SPEC.md:183 | test/exercises.test.ts › serves the shared catalogue unchanged |
| ST-03.4 | Given no token, when GET /api/exercises, then 401 | SPEC.md:371 | test/exercises.test.ts › requires auth |
| ST-03.5 | Given the web build, then web/src catalogue import resolves to shared/exercises and deep-equals the API response fixture | SPEC.md:657 | web/src/vision/catalogue.test.ts › uses the same catalogue as the API |

## Interfaces
- Endpoint: GET /api/exercises
- Exports (shared/exercises/index.ts): `EXERCISES: ExerciseDefinition[]`, `getExercise(id)`, types `ExerciseDefinition`, `FormRule`, `ExerciseId`, `RuleId`

## Data
- none

## Files
- Writes: shared/exercises/**, src/modules/exercises/**, test/exercises.test.ts, web/src/vision/catalogue.test.ts
- Shared lines: src/app.ts, tsconfig paths, web vite alias @shared
- @covers: exercises

## Out of scope
- Tuning thresholds against clips (ST-21).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

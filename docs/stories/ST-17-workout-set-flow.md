# ST-17 · workout-set-flow · screen
Status: done
Spec ids: FR-12, FR-16, FR-17, FR-24, FR-25, FR-26, FR-39, UI-6, MED-2, NFR-1, NFR-6, NFR-10, AC-5, AC-6, EC-7, EC-8
Goal: As a user I go through intro, setup check, calibration, counted sets with ghost overlay and cues, feedback and rest.
Depends on: ST-08, ST-10, ST-16
Risk: 🔴 main flow, privacy
Capabilities: web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-17.1 | Given injected landmarks (fixture source), when a squat set runs, then the setup checklist passes, the rep count rises on screen, the feedback dialog appears, the set is saved and the rules recommendation is shown | SPEC.md:619 | web/e2e/workout-flow.spec.ts › runs a full set with injected landmarks |
| ST-17.2 | Given a full set, then no request body contains image/video/audio data and none exceeds 50 KB | SPEC.md:623 | web/e2e/workout-flow.spec.ts › sends no media and no large bodies |
| ST-17.3 | Given the intro, then the ghost demo animates through keyframes with the view and 2–3 form points | SPEC.md:319 | web/src/components/workout/ExerciseIntro.test.tsx › shows the exercise intro |
| ST-17.4 | Given ghost and skeleton toggles, then each layer hides; failing joints are drawn in danger colour with a text label | SPEC.md:228 | web/src/vision/draw.test.ts › draws ghost skeleton and failing joints with labels |
| ST-17.5 | Given cues, then each spoken cue also appears in the aria-live cue text; mute, volume and voice persist to profile settings | SPEC.md:248 | web/src/components/workout/VoiceControls.test.tsx › persists voice settings and mirrors cues as text |
| ST-17.6 | Changed by CR-1 (ST-26): voice input is on by default, the mic is asked with the camera, spoken commands map to the same actions as their buttons, and the vendor note shows | SPEC.md:250 | web/src/components/workout/VoiceInput.test.tsx › maps the spoken set commands to the same actions as the buttons |
| ST-17.7 | Given RPE and pain chosen, when Continue, then the set posts with the vision summary and the recommendation shows; pain shows the stop message | SPEC.md:423 | web/src/components/workout/SetFeedback.test.tsx › saves feedback and shows the recommendation |
| ST-17.8 | Given the network offline at set end, then the set is kept and saved when back online; SET_EXISTS counts as saved | SPEC.md:576 | web/src/vision/pendingSets.test.ts › keeps offline sets and retries |
| ST-17.9 | Given the camera track ends mid-set, then "Camera disconnected" and the set can still be ended and saved | SPEC.md:575 | web/src/pages/Workout.test.tsx › handles a disconnected camera |

## Interfaces
- Calls: POST /api/sessions/:id/sets, POST /api/coach/next-set, POST /api/sessions/:id/complete, PUT /api/me/profile

## Data
- none

## Files
- Writes: web/src/pages/Workout.tsx (flow), web/src/components/workout/{ExerciseIntro,SetFeedback,VoiceControls,VoiceInput,RestTimer,SetupChecklist}.tsx + tests, web/src/vision/{voice.ts,pendingSets.ts,fixtureSource.ts}, web/e2e/workout-flow.spec.ts
- Shared lines: web/src/router.tsx, web/src/api/types.ts
- @covers: Workout, vision-core, sessions, coach, profile

## Out of scope
- Changed by CR-1: voice-first flow (auto start/end, spoken post-set dialog, mic requested with the camera, voice input on by default) in ST-26, which rewrites row .6.
- Accuracy on real people (ST-21).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

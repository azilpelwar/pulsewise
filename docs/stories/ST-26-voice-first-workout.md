# ST-26 · voice-first-workout · screen
Status: done
Spec ids: CR-1.10, CR-1.11, CR-1.12, CR-1.14, CR-1.15; affects FR-14, FR-21, FR-23, FR-26, FR-29, MED-2, NFR-7, UI-5, UI-6, UI-7, AC-5, AC-6
Goal: As a user I tap "Start workout" once and do the whole workout by voice, hands-free, with everything also on screen.
Depends on: ST-24, ST-17
Risk: 🔴 main flow, microphone privacy, safety (pain by voice)
Capabilities: web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-26.1 | Given injected landmarks and fake speech, when "Start workout" is tapped once, then the checklist is spoken, a 1 s start-position hold triggers a spoken 3-2-1, and the set counts reps with no further touch | docs/CHANGE-REQUESTS.md:70 | web/e2e/workout-flow.spec.ts › starts the set by itself after one tap |
| ST-26.2 | Given voice input on, then getUserMedia is called once with video and audio together; with voice input off, video only; mic denied keeps the camera and switches to captions and buttons with a message | docs/CHANGE-REQUESTS.md:84 | web/src/components/workout/useWorkoutCamera.test.tsx › asks for camera and microphone together |
| ST-26.3 | Given a set in progress, then it ends at the target, on the spoken words "stop" or "done", or after 3 s without movement once ≥ 1 rep is counted; standing still before the first rep does not end it | docs/CHANGE-REQUESTS.md:73 | web/src/components/workout/setEngine.test.ts › ends the set after 3 s without movement only after a rep |
| ST-26.4 | Given a finished set and the fake recogniser answering "seven", "a bit sore", "another set", then the set is saved with rpe 7 and pain mild_discomfort, the recommendation is spoken, and the next set starts by itself | docs/CHANGE-REQUESTS.md:75 | web/e2e/workout-flow.spec.ts › runs the post-set conversation by voice |
| ST-26.5 | Given the answer "it hurts", then the pain stop message is spoken and shown and the flow moves to the next exercise or finish | docs/CHANGE-REQUESTS.md:76 | web/e2e/workout-flow.spec.ts › stops the exercise after a spoken pain answer |
| ST-26.6 | Given every prompt, then it is shown as a caption (aria-live) with the same choices as buttons, and tapping a button answers it | docs/CHANGE-REQUESTS.md:77 | web/src/components/workout/DialogCaption.test.tsx › shows each prompt with its choices as buttons |
| ST-26.7 | Given no SpeechRecognition in the browser, then prompts are still spoken and shown and buttons answer them | docs/CHANGE-REQUESTS.md:77 | web/src/pages/Workout.test.tsx › falls back to buttons without speech recognition |
| ST-26.8 | Given a new profile, then voice input is on; the vendor-processing note shows before the first start and is not shown again once acknowledged; voice input can be turned off on Workout and in Settings | docs/CHANGE-REQUESTS.md:83 | web/src/components/workout/VoiceInput.test.tsx › is on by default and shows the vendor note before the first start |
| ST-26.9 | Given the app is speaking, then recognition is paused and resumes after speech ends (it never hears its own prompt) | docs/CHANGE-REQUESTS.md:75 | web/src/vision/voice.test.ts › pauses recognition while speaking |
| ST-26.10 | Given the last set finished, when the summary loads, then its bullets are spoken once in order and shown | docs/CHANGE-REQUESTS.md:86 | web/src/pages/SessionSummary.test.tsx › reads the bullets aloud after the last set |
| ST-26.11 | Given a full voice workout, then no request body contains image, video or audio and none exceeds 50 KB | docs/CHANGE-REQUESTS.md:84 | web/e2e/workout-flow.spec.ts › sends no media and no large bodies |
| ST-26.12 | Given leaving the Workout screen, then camera and microphone tracks end and recognition stops | docs/CHANGE-REQUESTS.md:84 | web/e2e/workout-camera.spec.ts › ends all media tracks on leave |
| ST-26.13 | Given the Workout screen with captions in both themes at every viewport, then axe has no serious violations and no overflow | docs/CHANGE-REQUESTS.md:77 | web/e2e/workout-flow.spec.ts › passes axe and overflow with captions |

## Interfaces
- Calls (through WorkoutDataPort, web/src/data/port.ts): POST /api/sessions/:id/sets, POST /api/coach/next-set, POST /api/sessions/:id/complete, POST /api/coach/summary (or the guest store)
- Uses: `createSetDialog`, `parseAnswer`, `messages` (web/src/voice, ST-24)
- Errors / endpoints added: none

## Data
- none

## Files
- Writes: web/src/pages/{Workout,SessionSummary}.tsx + tests, web/src/components/workout/** (setEngine auto-start/auto-end, VoiceInput, SetFeedback fallback, new DialogCaption), web/src/vision/voice.ts + test, web/src/hooks/useWorkoutSettings.ts, web/e2e/{workout-flow,workout-camera}.spec.ts, web/e2e/helpers/fakeSpeech.ts
- Shared lines: web/src/router.tsx (none expected)
- Built cards to update when it lands: ST-16, ST-17 (row .6), ST-18
- @covers: Workout, SessionSummary, vision-core, sessions, coach, profile

## Out of scope
- Languages other than English (later). Real-microphone recognition quality (manual check, B-3 style). Guest data storage (ST-25).

## Done when
- Every criterion's test exists and passes; docs/SCREENS.md describes the voice flow; audit rows CR-1.10–1.12, 1.14, 1.15, FR-26 and MED-2 updated honestly (real-mic runs stay manual-pending).

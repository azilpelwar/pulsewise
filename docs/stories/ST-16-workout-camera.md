# ST-16 · workout-camera · screen
Status: todo
Spec ids: UI-5, FR-7, FR-8, FR-9, FR-38, FR-40, MED-1, ML-1, NFR-7, AC-7, AC-8, AC-13
Goal: As a user I start my camera on the Workout screen, see my skeleton live, and the camera turns off when I leave.
Depends on: ST-09, ST-14
Risk: 🔴 media permissions and cleanup
Capabilities: web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-16.1 | Given camera permission denied (context without permission), when Start camera, then the denied message with how to re-enable | SPEC.md:625 | web/e2e/workout-camera.spec.ts › shows the permission denied message |
| ST-16.2 | Given no camera device, then the no-camera message; in-use and unsupported map to their own messages (component test with mocked getUserMedia errors) | SPEC.md:188 | web/src/pages/Workout.test.tsx › maps each getUserMedia error to its message |
| ST-16.3 | Given an insecure context, then "Camera needs a secure (HTTPS) connection" with the URL and getUserMedia is never called | SPEC.md:627 | web/e2e/workout-camera.spec.ts › blocks the camera in an insecure context |
| ST-16.4 | Given a fake camera, when Start camera then navigating away, then every track readyState is ended and the frame loop is cancelled | SPEC.md:626 | web/e2e/workout-camera.spec.ts › ends all media tracks on leave |
| ST-16.5 | Given the build, then the MediaPipe model and WASM are served from /mediapipe/ with hashed names and no third-party request is made | SPEC.md:192 | web/e2e/workout-camera.spec.ts › loads the pose model from the app origin |
| ST-16.6 | Given the tab hidden 61 s (injected clock), then all tracks end and the model is released; 59 s keeps running | SPEC.md:188 | web/src/vision/camera.test.ts › releases the camera after 60 s hidden |
| ST-16.7 | Given the frame loop, then requestVideoFrameCallback is used when present, frames are skipped while inference runs, and no React state updates per frame | SPEC.md:196 | web/src/vision/loop.test.ts › skips frames while inference runs |
| ST-16.8 | Given width < 768 px, then only the laptop-needed message; at 1280×720 the layout fills the viewport without overflow and passes axe (non-video controls) | SPEC.md:315 | web/e2e/workout-camera.spec.ts › fills the viewport and gates small screens |
| ST-16.9 | Given the developer overlay on, then FPS, inference ms, delegate, angle, state, visibility and last coach source render | SPEC.md:322 | web/src/components/workout/DevOverlay.test.tsx › shows developer metrics |

## Interfaces
- Calls: GET /api/sessions/:id, GET /api/exercises

## Data
- none

## Files
- Writes: web/src/pages/Workout.tsx (shell, camera states), web/src/vision/{camera.ts,landmarker.ts,loop.ts,draw.ts}, web/src/components/workout/**, web/scripts/copy-mediapipe.mjs, web/e2e/workout-camera.spec.ts, web/e2e/fixtures/camera.y4m
- Shared lines: web/src/router.tsx, web/src/api/types.ts
- @covers: Workout, vision-core, sessions, exercises

## Out of scope
- Set flow, voice, feedback (ST-17).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

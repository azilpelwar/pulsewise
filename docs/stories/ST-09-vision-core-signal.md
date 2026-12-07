# ST-09 · vision-core-signal · slice
Status: todo
Spec ids: FR-10, FR-12, FR-13, FR-14, FR-15, FR-11, NFR-9, EC-1, EC-2
Goal: As the Workout screen I turn raw landmarks into smoothed, checked, calibrated poses and a ghost skeleton, in framework-free code.
Depends on: ST-03
Risk: 🟡 maths correctness
Capabilities: web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-09.1 | Given a noisy constant signal, when One Euro filtered, then variance drops ≥ 80% and a step change is followed within 3 frames at default params | SPEC.md:199 | web/src/vision/core/oneEuro.test.ts › smooths jitter and follows steps |
| ST-09.2 | Given landmarks with visibility < 0.5, then they are treated as missing in angles and checks | SPEC.md:199 | web/src/vision/core/pose.test.ts › treats low-visibility landmarks as missing |
| ST-09.3 | Given known coordinates, then joint angles, torso-from-vertical and body line match hand-computed values within 0.5° | SPEC.md:205 | web/src/vision/core/angles.test.ts › computes joint and body angles |
| ST-09.4 | Given synthetic frames, then the setup check passes only after all 5 items hold for 1.5 s, and reports each failing item with its cue (two people, missing landmarks, too far/near, wrong orientation, too dark) | SPEC.md:205 | web/src/vision/core/setupCheck.test.ts › passes only after 1.5 s of all items |
| ST-09.5 | Given two pose candidates mid-set, then the check fails item 1 and counting pauses | SPEC.md:569 | web/src/vision/core/setupCheck.test.ts › fails when a second person appears |
| ST-09.6 | Given required landmarks missing 0.9 s or exactly 1.0 s then back, then no pause; missing 1.1 s, then tracking-lost event and auto-resume when items 2–4 pass | SPEC.md:213 | web/src/vision/core/tracking.test.ts › pauses after 1 s of lost tracking and resumes |
| ST-09.7 | Given 2 s of still standing frames, then calibration returns segment lengths and hip centre; movement resets the timer | SPEC.md:217 | web/src/vision/core/calibration.test.ts › calibrates after 2 s of stillness |
| ST-09.8 | Given segment lengths and keyframe angles, then forward kinematics places ghost joints at the expected positions anchored at the live hip centre | SPEC.md:220 | web/src/vision/core/ghost.test.ts › builds the ghost by forward kinematics |
| ST-09.9 | Given mirrored display, then angles are computed from unmirrored coordinates (mirror only affects draw transforms) | SPEC.md:201 | web/src/vision/core/pose.test.ts › keeps maths unmirrored |
| ST-09.10 | Given the core folder, then no file imports react, react-dom or touches window/document (lint rule + test) | SPEC.md:548 | web/src/vision/core/purity.test.ts › has no DOM or React imports |

## Interfaces
- Exports (web/src/vision/core/index.ts): `OneEuroFilter`, `smoothPose`, `angles`, `SetupChecker`, `TrackingMonitor`, `Calibrator`, `buildGhost`, types `Landmark`, `Pose`, `SetupStatus`

## Data
- none

## Files
- Writes: web/src/vision/core/{oneEuro,pose,angles,setupCheck,tracking,calibration,ghost}.ts and tests, web/src/vision/core/testing/synth.ts
- Shared lines: web/src/vision/core/index.ts
- @covers: vision-core

## Out of scope
- Rep counting and rules (ST-10); camera and drawing (ST-16).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

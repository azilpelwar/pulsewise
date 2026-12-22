# ST-28 · phone-cameras · slice
Status: done
Spec ids: CR-4.1, CR-4.2, CR-4.3, CR-4.4, CR-4.5, CR-4.6, CR-4.7
Goal: As someone working out, I add one or two phones as extra cameras by scanning a code, so that the app sees me from a better angle and can tell more of what is right and wrong.
Depends on: ST-16, ST-17, ST-25
Risk: 🔴 new public endpoints and a socket without accounts; form thresholds not tuned on real people
Capabilities: api, db, web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| CR-4.1 | Given a guest in a workout, when they press "Add phone camera", then a QR code and link open /camera on a phone, which joins without an account | docs/CHANGE-REQUESTS.md:218 | web/e2e/phone-camera.spec.ts › a phone at the side counts while the computer in front checks the knees |
| ST-28.1 | Given an unknown or expired code, when a phone joins, then 404 and the page says the code is no longer valid | docs/CHANGE-REQUESTS.md:218 | web/e2e/phone-camera.spec.ts › without a code or with an old one, the phone page says what to do |
| CR-4.2 | Given two phones, when a third joins, then 409 CAMERA_LINK_FULL; after a removal it can | docs/CHANGE-REQUESTS.md:220 | web/e2e/phone-camera.spec.ts › takes two phones and no third; a removed phone turns its camera off |
| ST-28.2 | Given many phones joining at once, then exactly two get a place | docs/CHANGE-REQUESTS.md:220 | test/camera-link.test.ts › never lets more than two in when many phones join at once |
| CR-4.3 | Given a phone frame, then only its own workout screen gets it | docs/CHANGE-REQUESTS.md:222 | test/camera-link.test.ts › passes a phone frame to its workout screen, and only there |
| ST-28.3 | Given any traffic, then the log has no token and no body point | docs/CHANGE-REQUESTS.md:222 | test/camera-link.test.ts › never logs tokens or body points |
| CR-4.4 | Given the leading camera loses the person, when another sees them from the side, then it leads and the count carries on | docs/CHANGE-REQUESTS.md:224 | web/src/components/workout/multiView.test.ts › hands over when the leading camera loses the person, and the count carries on |
| ST-28.4 | Given the only side view goes silent, then the set pauses | docs/CHANGE-REQUESTS.md:224 | web/src/components/workout/multiView.test.ts › pauses when the only side view goes silent, instead of freezing |
| CR-4.5 | Given a camera in front, when the knees cave in at the bottom, then "Push your knees out" once; not when they stay over the feet | docs/CHANGE-REQUESTS.md:226 | web/src/vision/core/frontView.test.ts › fires once when the knees cave in at the bottom, and not when they stay over the feet |
| CR-4.6 | Given a phone in view of the user, then it says which side it sees and what the workout is doing | docs/CHANGE-REQUESTS.md:228 | web/src/pages/PhoneCamera.test.tsx › says what it sees and what the workout is doing |
| CR-4.7 | Given a flood, a missing hello or too many sockets, then the server closes them | docs/CHANGE-REQUESTS.md:230 | test/camera-link.test.ts › closes a socket that never says hello, and caps sockets per address |
| ST-28.5 | Given the computer is gone for 5 minutes, then the phone camera turns off | docs/CHANGE-REQUESTS.md:230 | web/src/pages/PhoneCamera.test.tsx › stops filming when the computer stays away |

## Interfaces
- Endpoints: POST /api/camera-links, POST /api/camera-links/join, WebSocket GET /api/camera-links/socket (docs/API.md §Camera links)
- Protocol: shared/camera-link.ts
- Errors: CAMERA_LINK_FULL
- Web: `MultiView`, `FrontViewRules`, `useHostLink`, `usePhoneCamera`

## Data
- migrations/009_camera_links.sql: `camera_links`, `camera_link_phones`

## Files
- Writes: src/modules/camera-link/**, shared/camera-link.ts, web/src/camera-link/**, web/src/vision/core/frontView.ts, web/src/components/workout/{multiView,PhoneCameras,PhoneInsets}*, web/src/pages/PhoneCamera*, web/e2e/phone-camera.spec.ts
- Shared lines: src/app.ts, src/config.ts, src/lib/errors.ts, shared/exercises/*, web/src/pages/Workout.tsx, web/nginx.conf
- @covers: camera-link, PhoneCamera, Workout

## Out of scope
- Showing the phone's video on the computer, 3D fusion of the views, front rules for push-up, bridge and plank.

## Done when
- Every criterion's test exists and passes; docs/API.md, SCREENS.md and the Privacy page describe it; audit rows CR-4.1–CR-4.7 honest.

# ST-10 · vision-core-counting · slice
Status: todo
Spec ids: FR-6, FR-18, FR-19, FR-20, FR-21, FR-22, FR-23, FR-24, AC-1, AC-2, EC-3, EC-4, EC-5, EC-6
Goal: As the Workout screen I count reps, time holds, fire form rules and pace cues deterministically from smoothed poses.
Depends on: ST-09
Risk: 🔴 core product accuracy (AC-1 exact events)
Capabilities: web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-10.1 | Given N clean synthetic reps per exercise, then exactly N reps and no rules fire | SPEC.md:606 | web/src/vision/core/repCounter.test.ts › counts clean reps exactly for every exercise |
| ST-10.2 | Given threshold crossings shorter than 3 processed frames, then no state change (debounce) | SPEC.md:231 | web/src/vision/core/repCounter.test.ts › debounces state changes over 3 frames |
| ST-10.3 | Given ±5° random noise around any steady angle (property test, 200 seeds), then zero reps | SPEC.md:609 | web/src/vision/core/repCounter.test.ts › never counts reps from noise |
| ST-10.4 | Given a dip within 30° of the down threshold that returns, then one partial rep, not counted, cue at most once per set | SPEC.md:234 | web/src/vision/core/repCounter.test.ts › logs partial reps and cues once |
| ST-10.5 | Given alternating lunges 3 left 2 right, then left 3 right 2 total 5 | SPEC.md:236 | web/src/vision/core/repCounter.test.ts › counts lunges per side |
| ST-10.6 | Given a plank with a 1.0 s form break then a 1.2 s break, then the timer keeps running through the first and pauses on the second | SPEC.md:237 | web/src/vision/core/holdTimer.test.ts › pauses holds after more than 1 s of broken form |
| ST-10.7 | Given each FR-6 violation sequence, then exactly that rule fires with its cue and severity; stop rule emits a pause event | SPEC.md:164 | web/src/vision/core/formRules.test.ts › fires each FR-6 rule on its violation |
| ST-10.8 | Given a completed set, then the summary has rep count, partials, avg rep ms, per-rep min/max angle and rules, and the top form issue | SPEC.md:239 | web/src/vision/core/setSummary.test.ts › summarises a set |
| ST-10.9 | Given target reached / hold target / 10 s out of frame, then a set-end event (auto-end asks confirmation) | SPEC.md:241 | web/src/vision/core/setFlow.test.ts › ends sets on target or 10 s absence |
| ST-10.10 | Given cues firing every frame, then the policy emits ≤ 1 per 3 s, same cue ≤ 1 per 10 s, stop cues interrupt; rep numbers emitted unless disabled | SPEC.md:245 | web/src/vision/core/cuePolicy.test.ts › paces cues per FR-24 |

## Interfaces
- Exports: `RepCounter`, `HoldTimer`, `FormRuleEngine`, `SetSession` (orchestrates per frame → events), `CuePolicy`, `summariseSet`

## Data
- none

## Files
- Writes: web/src/vision/core/{repCounter,holdTimer,formRules,setFlow,setSummary,cuePolicy}.ts and tests
- Shared lines: web/src/vision/core/index.ts
- @covers: vision-core

## Out of scope
- Accuracy on real clips (ST-21).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

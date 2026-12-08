# ST-23 · guest-coach-shared · slice
Status: done
Spec ids: CR-1.7; affects FR-30, FR-31, FR-32, AC-9
Goal: As a guest I get the same next-set recommendation and safety clamps as a signed-in user, computed in my browser.
Depends on: ST-08
Risk: 🟡 moves the FR-31 safety core; behaviour must not change
Capabilities: api, web

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-23.1 | Given the move to shared/coach/, then the existing guardrail table tests pass untouched | docs/CHANGE-REQUESTS.md:61 | test/coach-guardrails.test.ts › keeps every row inside the FR-31 bounds |
| ST-23.2 | Given the move, then the existing rules provider tests pass untouched | docs/CHANGE-REQUESTS.md:61 | test/coach-rules.test.ts › answers every use deterministically |
| ST-23.3 | Given a table of next-set inputs (pain, mild discomfort, RPE 1/6/9/10, rule shares 0/0.4/0.6, reps 3/20, holds 10/90), then shared rulesNextSet + clampRecommendation give the same output as before the move (recorded table) | docs/CHANGE-REQUESTS.md:61 | test/shared-coach.test.ts › gives the same recommendation as the server before the move |
| ST-23.4 | Given shared/coach/**, then no file imports node:*, fastify, pg, react or DOM globals | docs/CHANGE-REQUESTS.md:61 | test/shared-coach.test.ts › imports nothing outside shared |
| ST-23.5 | Given the starter session, then it uses only FR-5 exercises and every target and rest is inside the FR-31 bounds | docs/CHANGE-REQUESTS.md:59 | test/shared-coach.test.ts › keeps the starter session inside the guardrail bounds |
| ST-23.6 | Given the web build, when @shared/coach is imported in Vitest (jsdom), then rulesNextSet and clampRecommendation run and a pain answer gives stop_exercise with the fixed message | docs/CHANGE-REQUESTS.md:61 | web/src/sharedCoach.test.ts › runs the shared rules and guardrails in the browser build |
| ST-23.7 | Given a session's sets, then shared rulesSummary returns the same 3–5 bullets as the server's rules summary | docs/CHANGE-REQUESTS.md:59 | test/shared-coach.test.ts › summarises a session like the server rules provider |

## Interfaces
- Exports (shared/coach/index.ts): `rulesNextSet`, `rulesMessageFor`, `rulesSummary`, `clampRecommendation`, `CLAMP_RULES`, `REPS_BOUNDS`, `HOLD_BOUNDS`, `REST_BOUNDS`, `STARTER_SESSION`
- src/modules/coach/guardrails.ts and providers/rules.ts re-export from shared/coach (no API change)
- Endpoints: none. Errors: none. Model calls: none.

## Data
- none

## Files
- Writes: shared/coach/**, src/modules/coach/guardrails.ts, src/modules/coach/providers/rules.ts, test/shared-coach.test.ts, web/src/sharedCoach.test.ts
- Shared lines: shared/ (catalogue untouched), tsconfig include if needed
- @covers: coach

## Out of scope
- Using it in the web app (ST-25 guest store). Model-backed coaching for guests (never: CR-1.7).

## Done when
- Every criterion's test exists and passes; no existing coach test changed; audit row CR-1.7 notes the shared logic.

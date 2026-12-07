# ST-08 · coach-next-set-summary · slice
Status: todo
Spec ids: FR-30, FR-31, FR-32, API-14, API-15, AC-9, EC-13
Goal: As a user I get a safe next-set recommendation and a session summary, clamped by code whatever the model says.
Depends on: ST-05, ST-07
Risk: 🔴 safety guardrails
Capabilities: api, db, llm

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-08.1 | Given pain "pain", when POST /api/coach/next-set, then action stop_exercise with the fixed message and clampedBy includes pain_stop, regardless of model output | SPEC.md:271 | test/coach-next-set.test.ts › stops the exercise after pain |
| ST-08.2 | Given mild_discomfort and a model asking +3 reps, then no increase and clampedBy mild_discomfort_no_increase | SPEC.md:271 | test/coach-next-set.test.ts › never increases after mild discomfort |
| ST-08.3 | Given target 10 and a model asking 20, then 12 and clampedBy max_step_reps | SPEC.md:631 | test/coach-next-set.test.ts › clamps a +100% request to the 20% step |
| ST-08.4 | Given the AC-9 table (extreme RPE 1 and 10, invalid JSON, timeout, rest 5 and 500, hold +30 s), then every response within reps 3–20, hold 10–90, rest 30–180, step rules, with correct clamped flags | SPEC.md:631 | test/coach-next-set.test.ts › AC-9 guardrail table |
| ST-08.5 | Given RPE ≤ 6 but a rule on > 1/3 of reps, then no increase; RPE ≥ 9 or a rule on > 1/2 of reps, then decrease | SPEC.md:271 | test/coach-next-set.test.ts › applies increase and decrease conditions |
| ST-08.6 | Given the fake provider, then the request it receives contains only FR-30 numbers/enums (no email, name, free text) | SPEC.md:265 | test/coach-next-set.test.ts › sends the model numbers and enums only |
| ST-08.7 | Given a stop_exercise already issued, when next-set for a later set of that exercise, then 422 EXERCISE_STOPPED | SPEC.md:582 | test/coach-next-set.test.ts › refuses next-set after a stop |
| ST-08.8 | Given a session with sets, when POST /api/coach/summary, then 3–5 bullets ≤ 160 chars with source, stored on the session; no sets → 422 NO_SETS | SPEC.md:280 | test/coach-summary.test.ts › summarises a session in 3 to 5 bullets |
| ST-08.9 | Given another user's session or a set that does not exist, then 404; no token 401; validation 400 | SPEC.md:379 | test/coach-next-set.test.ts › validates and scopes next-set requests |

## Interfaces
- Endpoints: POST /api/coach/next-set, POST /api/coach/summary
- Exports: `clampRecommendation(input, modelOutput)` pure function in src/modules/coach/guardrails.ts

## Data
- none

## Files
- Writes: src/modules/coach/{guardrails.ts,routes.ts,service.ts}, test/coach-next-set.test.ts, test/coach-summary.test.ts, test/coach-guardrails.test.ts
- Shared lines: src/app.ts, src/lib/errors.ts
- @covers: coach, sessions

## Out of scope
- Set feedback UI (ST-17).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

# ST-04 · coach-providers · slice
Status: todo
Spec ids: FR-33, FR-35, INT-1, LLM-1, LLM-2, LLM-3, AB-2
Goal: As the backend I call the coach through one adapter with an ordered provider chain ending in rules, so a coach answer always arrives.
Depends on: ST-01
Risk: 🔴 model output untrusted, fallback chain
Capabilities: api, llm

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-04.1 | Given COACH_PROVIDERS=fake,rules and fake scripted to time out (> COACH_TIMEOUT_MS), when nextSet, then the answer comes from rules with source "rules" | SPEC.md:308 | test/coach-chain.test.ts › falls through on timeout |
| ST-04.2 | Given fake returning invalid JSON twice, when nextSet, then exactly 2 attempts on fake and the answer from the next provider | SPEC.md:308 | test/coach-chain.test.ts › retries once then falls through on invalid output |
| ST-04.3 | Given fake returning invalid then valid JSON, then source fake | SPEC.md:308 | test/coach-chain.test.ts › accepts a valid retry |
| ST-04.4 | Given COACH_PROVIDERS=fake (rules not listed), when fake errors, then rules still answers | SPEC.md:285 | test/coach-chain.test.ts › always appends rules |
| ST-04.5 | Given an openai_compatible provider against a local stub server, when generatePlan, then it POSTs <base>/chat/completions with model, JSON response format, max_tokens 800, auth header only if token set, and parses usage tokens | SPEC.md:112 | test/coach-openai.test.ts › calls chat completions with the configured model |
| ST-04.6 | Given hostile model output (extra fields, huge strings, HTML, out-of-range numbers, injected instructions), when parsed, then zod strips/rejects and nothing unvalidated is returned | SPEC.md:450 | test/coach-chain.test.ts › rejects hostile model output |
| ST-04.7 | Given the rules provider, when generatePlan/nextSet/summarise, then deterministic valid outputs (template plan per goal, template message, 3–5 bullets) | SPEC.md:112 | test/coach-rules.test.ts › answers every use deterministically |
| ST-04.8 | Given a model call, then the log line has provider, model, latencyMs, tokens, source and no prompt or token at info level | SPEC.md:308 | test/coach-chain.test.ts › logs metadata only |
| ST-04.9 | Given prompts, then each use has a prompt file and only numbers/enums are interpolated | SPEC.md:592 | test/coach-rules.test.ts › builds prompts from numbers and enums only |

## Interfaces
- Exports (src/modules/coach/adapter.ts): `CoachAdapter { generatePlan(input), nextSet(input), summarise(input) }` each returning `{ result, source }`; `buildChain(config)`; provider kinds openai_compatible | rules | fake
- Model calls: chat completions, 20 s timeout, 1 retry, zod schemas in src/modules/coach/schemas.ts

## Data
- none

## Files
- Writes: src/modules/coach/{adapter.ts,chain.ts,schemas.ts,providers/**,prompts/**,templates/**}, test/coach-chain.test.ts, test/coach-openai.test.ts, test/coach-rules.test.ts, test/fixtures/coach/**
- Shared lines: src/config.ts (COACH_* parsing), src/lib/errors.ts
- @covers: coach

## Out of scope
- Budgets, concurrency, per-user limit (ST-05); guardrails (ST-08).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

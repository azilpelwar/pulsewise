# Auto-mode decisions

Every call the orchestrator made in place of the human. Format: harness/rules/auto-mode.md.

## D-1 · S01 · spec
Question a human would have answered: Which coach provider and container host does `cloud` use? (SPEC §17 Q1)
Decision: Provider-agnostic `hosted` chain entry configured only by env; generic cloud README; owner picks later (B-1).
Options: env-only, owner picks · name a provider now · cloud local-only
Why: SPEC.md §17 Q1 default; §16 "A person deploys and creates every account".
Reversible: yes, env values and README text
Confidence: high

## D-2 · S01 · spec
Question a human would have answered: Knees-down push-up: exercise or setting? (Q2)
Decision: Setting `settings.exercise.pushupVariant` + `variants.knees` in the push-up definition (DECISIONS D-19).
Options: setting · sixth exercise · auto-detect
Why: FR-5 "exactly these five exercises"; §17 Q2 default.
Reversible: yes
Confidence: high

## D-3 · S01 · spec
Question a human would have answered: Front-view squat, WebLLM, deletes in v1? (Q3–Q5)
Decision: Front-view squat v2; no WebLLM; both deletes built as FR-49 says.
Options: spec defaults · pull forward
Why: SPEC.md §4 out of scope list and §17 defaults.
Reversible: yes
Confidence: high

## D-4 · S01 · missing-piece
Question a human would have answered: Which session does Today show?
Decision: Server-computed `progress` on plan responses (DECISIONS D-20).
Options: server field · client computes from sessions list · advance to next week when done
Why: Testable through the API; keeps daysPerWeek sessions per week.
Reversible: yes, additive field
Confidence: medium

## D-5 · S01 · review
Question a human would have answered: Accept the plan reviewer's findings?
Decision: Fixed all 3 high and 13 medium findings and most low ones: 160-bit invite codes, numeric budgetRemaining, onboarding redirect, template source, strict 1 s tracking edge, status endpoint outside the coach quota, fixed UTC windows, privacy disclosure whenever hosted is configured, refresh cap 12 h, per-attempt login limits, logout only on UNAUTHENTICATED, hidden-tab camera release, plan block/progression checks, per-minute coach quota.
Options: fix all · fix high only
Why: harness/rules/auto-mode.md "Fix every high and medium finding".
Reversible: yes
Confidence: high

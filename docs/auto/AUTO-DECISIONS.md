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

## D-6 · S03 · parallel test databases
Question a human would have answered: Subagents build slices in parallel, but the harness says only the main agent runs DB tests. Allow subagents to run DB tests?
Decision: Each build subagent gets its own database `app_test_stNN` on the dev Postgres and runs only its own tests there; the main agent still runs the full suite and `make check` on the shared test DB before every checkpoint.
Options: own DB per subagent · main agent runs all DB tests
Why: parallel waves need test-first feedback; separate databases cannot collide.
Reversible: yes
Confidence: high

## D-7 · S03 · review of ST-01
Question a human would have answered: Accept the reviewer's findings on auth?
Decision: Fixed the high (forgeable X-Forwarded-For: default TRUST_PROXY_HOPS=0, app port bound to loopback, D-26), both mediums (fixed clock in the login-limit test, new proxy-trust test) and the lows on rate-limit sweeping, IPv6 /64 keys, audit rows and card files.
Options: fix all · fix high only
Why: harness/rules/auto-mode.md "Fix every high and medium finding".
Reversible: yes
Confidence: high

## D-8 · S04–S07 · review of wave 2
Question a human would have answered: Accept the reviewers' findings on profile, catalogue, coach providers and vision core?
Decision: Fixed all high findings (signed angles for > 180° rules, one keyframe/anchor/landmark vocabulary shared by catalogue and vision core) and every medium (side-view visibility, horizontal framing, mirror test, audit rows, coach usage on invalid output, provider wrapping and skip errors, reserved names, caller abort, raw next-set numbers for the clamp, rules message after clamp) plus most lows. Logged as D-28 to D-30.
Options: fix all · fix high only
Why: harness/rules/auto-mode.md "Fix every high and medium finding".
Reversible: yes
Confidence: high

## D-9 · S08–S09 · review of wave 3
Question a human would have answered: Accept the reviewers' findings on coach limits and rep counting?
Decision: Fixed both highs (partial-rep cue never spoken, partial-rep rules leaking into the next rep), every medium (reliable concurrency test, raw chain made private, log-secrets test, hold rules before start, set-log shape, paused-frame tests, audit rows) and the lows (catalogue flags instead of hard-coded ids, phantom first rep, plank jerk, no-usage charging, slot wait vs timeout). Logged as D-31 and D-32.
Options: fix all · fix high only
Why: harness/rules/auto-mode.md "Fix every high and medium finding".
Reversible: yes
Confidence: high

## D-10 · S10, S13, S15 · review of plans, deployment and auth screens
Question a human would have answered: Accept the reviewers' findings?
Decision: Fixed the high (public demo profile could run with the committed signing key) and every medium (nginx open redirect via Host, aborted plan requests replacing the active plan, smoke test that only grepped the script, cloud app port published, not-found route, stale-token logout) plus the lows. Logged as D-33 and D-34. Reported the harness smoke.sh path bug instead of editing scripts/.
Options: fix all · fix high only
Why: harness/rules/auto-mode.md "Fix every high and medium finding".
Reversible: yes
Confidence: high

## D-11 · S11, S16, S19 · review of sessions, onboarding and settings
Question a human would have answered: Accept the reviewers' findings?
Decision: No highs. Fixed every medium (saved-set retry after completion now 409, client set-log clamping, Esc during account deletion, duplicate queries, save button state, deletion e2e proof, audit rows, kit accessibility gaps) and the lows. Logged as D-35 and D-36.
Options: fix all · fix high only
Why: harness/rules/auto-mode.md "Fix every high and medium finding".
Reversible: yes
Confidence: high

## D-12 · S12 + Today · review of next-set coach and Today
Question a human would have answered: Accept the reviewers' findings?
Decision: Fixed both highs (pain answer could hit the per-user limit and store nothing; Today date test depended on time zone) and every medium (pain on an earlier set stops the exercise, step reference from the plan not the client, server-side form-rule share, aborted requests store nothing, stale plan refetch, safety error link, double-click guards). Logged as D-37 and D-38.
Options: fix all · fix high only
Why: harness/rules/auto-mode.md "Fix every high and medium finding".
Reversible: yes
Confidence: high

## D-13 · S18, S20 · review of Plan screen and workout camera
Question a human would have answered: Accept the reviewers' findings?
Decision: Fixed the high (no-camera e2e required by AC-7) and every medium (all-request origin check, versioned model URL with timeout, camera released on model failure, CSP proof against a production build, Plan axe states and success toast, audit rows) plus the lows. Logged as D-39.
Options: fix all · fix high only
Why: harness/rules/auto-mode.md "Fix every high and medium finding".
Reversible: yes
Confidence: high

## D-14 · S21-S24 · review of workout set flow, summary, history, evals
- Reviewers found 5 high and 18 medium issues across ST-17/18/19/21 (shared offline queue between users, pain
  forgotten on reload, `make eval` hiding failures, unlogged clip format, no failure-path e2e). All fixed with tests;
  decisions in D-40–D-42. Audit rows updated; clip and coach-quality items are `needs-human-data`.

## D-15 · S14 · mid-way red team
- No signed-in `claude` CLI: attacker was a fresh-context Opus subagent on the prepared sandbox. 0 FAIL, 3 RISK: two
  fixed (D-43), `limit>100 → 400` accepted. Load numbers deferred to S27 (template not adapted yet).

## D-16 · S25-S27 · edge cases, security audit, load test
- Attack tests written by a fresh-context Opus writer (339 cases): 4 real bugs (non-UUID sub, NUL bytes, deep JSON)
  and 2 missing harness-default read limits, all fixed. Reviewer: 0 high, 2 medium (session start cap, LAN exposure
  with the default secret), fixed. Edge cases: 2 bugs fixed. Load: p95 35 ms, 0 errors, invariants clean, with
  limits raised on the bench stack only. Accepted risks logged in D-44.

## D-17 · CR-1 · voice-first, guest mode, passwordless sign-in
Built ST-22 to ST-26 in two waves, reviewed, fixed 9 review findings and a wrong-code-cap race found by the moved
attack tests, red-team delta 0 defects. Details in docs/DECISIONS.md D-46 and D-47.

# Auto-mode state

> 2026-12-08: CR-1 done and checkpointed (see RUN.md "CR-1"). Remaining gaps are listed by `make spec-audit`.

| id | step | command | args | group | status | notes |
|----|------|---------|------|-------|--------|-------|
| S01 | plan | spec-to-plan | | | done | reviewer + product-owner passes done |
| S02 | scaffold | scaffold | | | done | Playwright uses PLAYWRIGHT_CHROMIUM_EXECUTABLE in this sandbox |
| S03 | auth | slice | auth | w1 | done | ST-01 |
| S04 | profile-safety | slice | profile-safety | w2 | done | ST-02 |
| S05 | exercises | slice | exercises | w2 | done | ST-03 |
| S06 | coach-providers | slice | coach-providers | w2 | done | ST-04 |
| S07 | vision-core-signal | slice | vision-core-signal | w2 | done | ST-09 |
| S08 | coach-limits | slice | coach-limits | w3 | done | ST-05 |
| S09 | vision-core-counting | slice | vision-core-counting | w3 | done | ST-10 |
| S10 | plans | slice | plans | w4 | done | ST-06 |
| S11 | sessions | slice | sessions | w5 | done | ST-07 |
| S12 | coach-next-set-summary | slice | coach-next-set-summary | w6 | done | ST-08 |
| S13 | deployment | slice | deployment | w6 | done | ST-11 |
| S14 | redteam mid-way | redteam | | | done | 0 FAIL, 3 RISK fixed or accepted (docs/REDTEAM.md) |
| S15 | auth screens | ui-slice | auth-screens | w7 | done | ST-12 |
| S16 | onboarding | ui-slice | onboarding | w7 | done | ST-13 |
| S17 | today | ui-slice | today | w7 | done | ST-14 |
| S18 | plan screen | ui-slice | plan | w7 | done | ST-15 |
| S19 | settings | ui-slice | settings | w7 | done | ST-20 |
| S20 | workout camera | ui-slice | workout-camera | w8 | done | ST-16 |
| S21 | session summary | ui-slice | session-summary | w8 | done | ST-18 |
| S22 | history | ui-slice | history | w8 | done | ST-19 |
| S23 | workout set flow | ui-slice | workout-set-flow | w9 | done | ST-17 |
| S24 | evals | slice | evals | w10 | done | ST-21 |
| S25 | edge cases | edge-cases | | harden-1 | done | |
| S26 | security audit | security-audit | | harden-1 | done | |
| S27 | load test | load-test | | | done | |
| S28 | red team | redteam | | | done | |
| S29 | spec audit | spec-audit | | | done | real data; gaps go in REPORT.md |
| S30 | docs | docs | | | done | |
| S31 | release check | release | | | done | local release check: fresh clone ok; release gate lists 53 gaps for the human |

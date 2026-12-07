# ST-02 · profile-safety · slice
Status: done
Spec ids: FR-2, FR-3, FR-4, API-3, API-4, API-5, API-19, DM-2, DM-3, FR-49
Goal: As a user I can accept the safety notice, answer the readiness questions and save my profile, so that I can start training.
Depends on: ST-01
Risk: 🟡 interpretation — safety gating and clearance rule
Capabilities: api, db

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-02.1 | Given a new user, when GET /api/me/profile, then 200 with null profile fields, settings {}, onboardingComplete false | SPEC.md:368 | test/profile.test.ts › returns an empty profile for a new user |
| ST-02.2 | Given valid FR-4 fields, when PUT /api/me/profile, then 200 full profile; heightCm/weightKg optional | SPEC.md:369 | test/profile.test.ts › saves a valid profile |
| ST-02.3 | Given each field just outside its range on both sides (name empty and 51, days 1 and 6, minutes 14 and 61, height 119 and 221, weight 34.9 and 250.1), then 400; the exact edge values are accepted | SPEC.md:143 | test/profile.test.ts › rejects out-of-range profile fields |
| ST-02.4 | Given settings over 8 KB or unknown keys, when PUT, then 400 / unknown keys stripped | SPEC.md:600 | test/profile.test.ts › caps and strips settings |
| ST-02.5 | Given all answers false and accepted true, when POST /api/me/safety, then 200 with safetyAcceptedAt and anyYes false | SPEC.md:370 | test/safety.test.ts › stores safety acceptance |
| ST-02.6 | Given any answer true without clearanceAcknowledged, when POST /api/me/safety, then 422 CLEARANCE_REQUIRED; with it, 200 | SPEC.md:137 | test/safety.test.ts › requires clearance acknowledgment when any answer is yes |
| ST-02.7 | Given accepted false or a missing answer key, when POST /api/me/safety, then 400 | SPEC.md:132 | test/safety.test.ts › rejects incomplete safety input |
| ST-02.8 | Given safety and profile saved, when GET profile, then onboardingComplete true and safetyAcceptedAt set | SPEC.md:132 | test/profile.test.ts › reports onboarding complete |
| ST-02.9 | Given a user with data, when DELETE /api/me with the right password, then 204 and every row is gone; wrong password 401 | SPEC.md:384 | test/profile.test.ts › deletes the account and all its data |
| ST-02.10 | Given no token, when any /api/me route, then 401 | SPEC.md:368 | test/profile.test.ts › requires auth on me routes |

## Interfaces
- Endpoints: GET/PUT /api/me/profile, POST /api/me/safety, DELETE /api/me
- Exports: `getSafetyStatus(client,userId)` (used by ST-07), `getProfile(db, userId)` (ST-06)
- Errors: CLEARANCE_REQUIRED

## Data
- migrations/003_profiles_safety.sql: profiles, safety_acceptances

## Files
- Writes: src/modules/profile/**, src/modules/safety/**, test/profile.test.ts, test/safety.test.ts, migrations/003_profiles_safety.sql
- Shared lines: src/app.ts, src/lib/errors.ts
- @covers: profile, safety

## Out of scope
- UI for these (ST-13, ST-20).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

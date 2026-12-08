# ST-07 · sessions · slice
Status: done
Spec ids: API-9, API-10, API-11, API-12, API-13, API-18, DM-5, DM-6, FR-29, FR-22, EC-9, EC-14, AB-6, AB-7, AC-17
Goal: As a user I can start a session from my plan, log each set with my effort and pain, list and delete sessions.
Depends on: ST-02, ST-06
Risk: 🟡 validation-heavy, idempotent saves
Capabilities: api, db

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-07.1 | Given safety accepted and an active plan, when POST /api/sessions {planId, week, sessionIndex}, then 201 in_progress with copied blocks | SPEC.md:374 | test/sessions.test.ts › starts a session from the active plan |
| ST-07.2 | Given safety not accepted, then 422 SAFETY_NOT_ACCEPTED; inactive plan → 422 PLAN_NOT_ACTIVE; week 5 or unknown index → 400/404 | SPEC.md:374 | test/sessions.test.ts › rejects sessions that cannot start |
| ST-07.3 | Given a valid set body, when POST /api/sessions/:id/sets, then 201 set log echoing every field | SPEC.md:377 | test/sessions.test.ts › logs a set with vision summary rpe and pain |
| ST-07.4 | Given rpe 11, pain "ouch", setNumber 6, targetReps 21, reps > 200, unknown rule id, targetSeconds on a reps exercise, then 400 each | SPEC.md:377 | test/sessions.test.ts › validates set logs strictly |
| ST-07.5 | Given a body > 50 KB, then 413 PAYLOAD_TOO_LARGE | SPEC.md:600 | test/sessions.test.ts › rejects oversized set logs |
| ST-07.6 | Given the same set posted twice (or 10 times concurrently), then one 201 and the rest 409 SET_EXISTS | SPEC.md:577 | test/sessions.test.ts › stores a set once |
| ST-07.7 | Given a completed session, when posting a set, then 422 SESSION_COMPLETED; complete is idempotent | SPEC.md:378 | test/sessions.test.ts › completes idempotently and locks sets |
| ST-07.8 | Given 25 sessions, when GET /api/sessions?limit=20&offset=20, then 5 items newest first with total 25; limit 101 → 400 | SPEC.md:375 | test/sessions.test.ts › paginates sessions newest first |
| ST-07.9 | Given another user's session id, when GET/POST sets/complete/DELETE, then 404; malformed id 400 | SPEC.md:599 | test/sessions.test.ts › hides other users sessions |
| ST-07.10 | Given my session, when DELETE, then 204 and its sets are gone | SPEC.md:383 | test/sessions.test.ts › deletes a session with its sets |
| ST-07.11 | Given a session from a replaced plan, when GET /api/sessions/:id and complete, then they work | SPEC.md:584 | test/sessions.test.ts › keeps sessions of a replaced plan usable |

## Interfaces
- Endpoints: POST/GET /api/sessions, GET/DELETE /api/sessions/:id, POST /api/sessions/:id/sets, POST /api/sessions/:id/complete
- Exports: `getSetForCoach(client,userId,sessionId,exerciseId,setNumber)`, `listSessionSets` (ST-08)

## Data
- migrations/006_sessions_sets.sql: sessions, set_logs

## Files
- Writes: src/modules/sessions/**, test/sessions.test.ts, migrations/006_sessions_sets.sql
- Shared lines: src/app.ts, src/lib/errors.ts
- @covers: sessions

## Out of scope
- Coach recommendation (ST-08).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

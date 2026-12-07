# ST-05 · coach-limits · slice
Status: todo
Spec ids: FR-36, FR-44, FR-45, FR-46, FR-47, API-16, API-17, DM-8, DM-9, NFR-11, NFR-13, AB-1, AC-12, AC-20, EC-12
Goal: As the operator I bound coach cost with per-user limits, daily caps and concurrency slots, and can see provider health without secrets.
Depends on: ST-04
Risk: 🔴 cost caps, concurrency, secrets
Capabilities: api, db, llm

## Acceptance criteria
| AC | Given / When / Then | Spec | Test |
|---|---|---|---|
| ST-05.1 | Given fake over COACH_DAILY_REQUEST_CAP for today (UTC), when nextSet, then fake is skipped and rules answers; next UTC day fake is used again (injected clock) | SPEC.md:337 | test/coach-limits.test.ts › skips a provider over its daily request cap until the next UTC day |
| ST-05.2 | Given the token cap reached, then the provider is skipped | SPEC.md:337 | test/coach-limits.test.ts › skips a provider over its daily token cap |
| ST-05.3 | Given 50 concurrent calls charging usage, then coach_usage.requests is exact | SPEC.md:337 | test/coach-limits.test.ts › counts usage atomically under concurrency |
| ST-05.4 | Given fake MAX_CONCURRENCY 1 holding its slot, when a second call waits > 5 s (COACH_SLOT_WAIT_MS), then it moves to the next provider | SPEC.md:340 | test/coach-limits.test.ts › moves down the chain when no slot frees in time |
| ST-05.5 | Given a user at 30 coach calls this hour, when the 31st, then 429 RATE_LIMITED; counter is in Postgres and survives an app rebuild | SPEC.md:310 | test/coach-limits.test.ts › limits coach calls per user per hour in Postgres |
| ST-05.6 | Given GET /api/health, then 200 {status, version, coach[{name,kind,model,reachable,lastLatencyMs,budgetRemaining}]} and no URL, token or key appears even when configured | SPEC.md:343 | test/health.test.ts › returns provider status without secrets |
| ST-05.7 | Given GET /api/healthz, then exactly {"status":"ok"} with no DB call | SPEC.md:382 | test/health.test.ts › answers liveness exactly |
| ST-05.8 | Given chains local,rules / hosted,rules / rules, when GET /api/coach/status, and a hosted provider whose last call failed, then runsOn local / hosted with label / rules / next provider; sendsDataToProvider true whenever a hosted provider is configured | SPEC.md:345 | test/health.test.ts › reports where the coach runs |
| ST-05.9 | Given AC-12 scenarios (timeout, invalid twice, concurrency, cap), when POST /api/coach/next-set, then source is the next provider and bounds hold | SPEC.md:637 | test/coach-limits.test.ts › AC-12 provider chain scenarios |
| ST-05.10 | Given a hosted provider at its daily cap, when GET /api/health, then its budgetRemaining is 0 | SPEC.md:580 | test/health.test.ts › shows zero budget at the cap |
| ST-05.11 | Given a user at 5 coach calls this minute, when a 6th, then 429 (COACH_USER_MINUTE_LIMIT); GET /api/coach/status never counts | SPEC.md:589 | test/coach-limits.test.ts › limits coach calls per minute and ignores status |

## Interfaces
- Endpoints: GET /api/health, GET /api/healthz, GET /api/coach/status
- Exports: `chargeUsage`, `remainingBudget`, slot semaphore per provider (process-local, documented)

## Data
- migrations/004_coach_usage.sql: coach_usage

## Files
- Writes: src/modules/coach/{limits.ts,usage-repo.ts,status.ts}, src/modules/health/**, test/coach-limits.test.ts, test/health.test.ts, migrations/004_coach_usage.sql
- Shared lines: src/app.ts, src/config.ts, src/modules/coach/adapter.ts (hook points)
- @covers: coach, health

## Out of scope
- Next-set and summary endpoints (ST-08).

## Done when
- Every criterion's test exists and passes; docs/API.md matches; audit rows for the spec ids updated honestly.

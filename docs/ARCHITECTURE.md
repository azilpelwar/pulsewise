# Architecture

## Data model

```mermaid
erDiagram
  users ||--o| profiles : has
  users ||--o{ safety_acceptances : records
  users ||--o{ plans : owns
  users ||--o{ sessions : owns
  plans ||--o{ sessions : "started from"
  sessions ||--o{ set_logs : contains
  users {
    uuid id PK
    citext email UK "≤254, lower-case"
    text password_hash "scrypt$salt$hash"
    timestamptz created_at
  }
  profiles {
    uuid user_id PK,FK "ON DELETE CASCADE"
    text display_name "1-50"
    text experience "beginner|returning"
    text goal "general_fitness|strength|mobility"
    int days_per_week "2-5"
    int session_minutes "15-60"
    int height_cm "120-220 null"
    numeric weight_kg "35-250 null"
    jsonb settings "≤8 KB"
    timestamptz updated_at
  }
  safety_acceptances {
    uuid id PK
    uuid user_id FK "CASCADE, indexed"
    timestamptz accepted_at
    jsonb answers "7 booleans"
    boolean any_yes
    boolean clearance_acknowledged "CHECK any_yes -> true"
  }
  plans {
    uuid id PK
    uuid user_id FK "CASCADE"
    text source
    text goal
    jsonb weeks
    boolean active "partial UNIQUE (user_id) WHERE active"
    timestamptz created_at
  }
  sessions {
    uuid id PK
    uuid user_id FK "CASCADE"
    uuid plan_id FK "CASCADE"
    int week "1-4"
    int session_index ">=0"
    text status "in_progress|completed"
    jsonb blocks
    jsonb summary "null"
    timestamptz started_at "index (user_id, started_at desc)"
    timestamptz completed_at
  }
  set_logs {
    uuid id PK
    uuid session_id FK "CASCADE"
    uuid user_id FK "CASCADE"
    text exercise_id
    int set_number "1-5, UNIQUE(session_id, exercise_id, set_number)"
    int target_reps "3-20 null"
    int target_seconds "10-90 null"
    int reps_done
    int reps_left
    int reps_right
    int partial_reps
    int hold_seconds
    int avg_rep_ms
    text top_form_issue
    jsonb reps "≤200"
    int rpe "1-10"
    text pain "none|mild_discomfort|pain"
    jsonb recommendation
    timestamptz created_at
  }
  invite_codes {
    text code_hash PK "sha256"
    int max_uses ">=1"
    int uses ">=0, <= max_uses"
    timestamptz expires_at
    timestamptz created_at
  }
  coach_usage {
    text provider PK
    date utc_day PK
    int requests
    int tokens
  }
  rate_limit_counters {
    text key PK
    timestamptz window_start PK
    int count
  }
```

## Components

```mermaid
flowchart LR
  subgraph Browser
    UI[React pages] --> Core[vision core<br/>web/src/vision/core]
    Cam[camera + MediaPipe<br/>self-hosted WASM/model] --> Core
    Core --> Canvas[overlay canvas]
    Core --> Voice[speechSynthesis]
    UI --> Client[api/client.ts]
  end
  Client -->|/api same origin| Nginx[nginx :8080]
  Nginx --> API[Fastify :3000 /api]
  API --> PG[(Postgres)]
  API --> Chain[coach chain<br/>hosted → local → rules]
  Chain -.->|numbers only| LLM[OpenAI-compatible model]
  Shared[shared/exercises] --- API
  Shared --- Core
```

Only numeric set summaries leave the browser (NFR-1). Only the API talks to a model. Every frame is handled by
deterministic browser code; the model runs between sets only.

## Security

| Concern | Protection |
|---|---|
| Object access | Every user-owned query filters `user_id = $n` from the verified JWT; other users' rows return 404 (test/security.test.ts ID tampering). |
| Tokens | HS256 only, `exp` ≤ 1 h, refresh capped at 12 h after login, `sub` must be a UUID; production and public profiles refuse dev or default secrets (`src/config.ts`). Tokens cannot be revoked before expiry (accepted, D-44). |
| Passwords | scrypt with per-user salt, `timingSafeEqual`, dummy hash for unknown emails (no timing oracle). |
| Input | zod schemas strip unknown keys; 100 KB body limit (50 KB per set log, 8 KB settings); JSON with NUL characters or nesting deeper than 32 is a 400 (`src/lib/json-guard.ts`); empty JSON body = no body. |
| SQL | Parameterized only; multi-row writes in `withTransaction`; set logs unique per session, exercise and set number. |
| Rate limits (Postgres-backed, shared across instances) | Global 300/min per IP; register 5/hour per IP; login 10/15 min per IP and per email; DELETE /me 10 wrong passwords per 15 min; coach 5/min and 30/hour per user plus daily request and token caps; session list 120/min per user and per IP; session starts 20/hour per user. |
| Coach (LLM) | Only numbers and enums reach prompts; model output schema-validated, clamped by guardrails (FR-31), length-capped and screened; `max_tokens` 800, 20 s timeout, 1 MB response cap, no redirects. |
| Logs | Metadata only; `authorization`, `cookie` and credential body fields redacted; 500s return a generic message. |
| Headers | helmet; CSP `script-src 'self' 'wasm-unsafe-eval'`, no inline scripts; `Permissions-Policy camera=(self), microphone=(self)`; HSTS and HTTP→HTTPS redirect off localhost; nginx `server_tokens off`. |
| Exposure | Compose publishes the API and web on 127.0.0.1 only; invite codes 160-bit, stored as sha256, redeemed atomically. |
| Account deletion | Cascades every user-owned row and deletes the email-keyed login counters in the same statement. |

## Performance

`make load` (`load/bench.sh`) starts an isolated Compose project (`pulsewise-bench`, own volume, app on
`127.0.0.1:18080`), seeds it through the API (`load/seed.mjs`: 60 users, each with a profile, safety notice, active plan
and 12 completed sessions of 2 sets; plus a "race" user), runs `load/smoke.js` with k6 and then `load/verify.sql`.
The coach runs on the `rules` provider (no model call).

| Scenario | Load | What is checked |
|---|---|---|
| mixed | ramp 10 s to 50 VUs, hold 30 s, ramp down 5 s; one request per iteration, ~70% reads (profile, active plan, session list, session detail, exercises), ~30% writes (start session, log set 1, next-set, log set 2, complete) | exact status and response shape per call |
| set_race | 30 parallel POSTs of the same set (session, exercise, setNumber), 12 rounds | per round exactly one 201 (k6 threshold `race_set_created == 1`), every other answer 409 `SET_EXISTS` |
| complete_race | 30 parallel completes of the same session, 6 rounds | all 200 `completed`; `teardown()` re-reads each race session (one set per slot, completed) |

Thresholds: p95 < 500 ms overall, p95 < 200 ms for non-coach endpoints (NFR-14), failed requests < 1%, checks > 99%.
`load/verify.sql` must return no rows: duplicate set logs, more than one active plan per user, negative counters in
`coach_usage` / `rate_limit_counters`, invite uses above `max_uses`, set logs or sessions crossing users, sets created
after `completed_at`, and `status` / `completed_at` disagreeing.

**Bench-only environment overrides** (`load/docker-compose.bench.yml`; production defaults are unchanged): every VU shares
one IP and a few users, so the abuse limits would turn the load into 429s. The bench sets `RATE_LIMIT_MAX=1000000`,
`REGISTER_LIMIT_PER_HOUR=100000`, `LOGIN_LIMIT_PER_15MIN=100000`, `COACH_USER_MINUTE_LIMIT=100000`,
`COACH_USER_HOURLY_LIMIT=100000`, `COACH_DAILY_REQUEST_CAP=10000000`, `COACH_DAILY_TOKEN_CAP=1000000000`. The
limiters themselves are therefore not load-tested here (they are covered by the API tests and `/redteam`).

**Latest result** (2026-12-07, local Docker stack, `load/results/latest.json`): 7606 requests, p95 35 ms overall and
36 ms for non-coach endpoints, 0.00% failed requests, 13807 checks passed / 0 failed, all race thresholds met,
`load/verify.sql` 0 violating rows. No bottleneck found, so no before/after comparison and no change to `src/`.
Limits of the test: one app instance, a loopback-class network, 60 users x 12 sessions of seed data, and the
`rules` coach only (hosted/local model latency, FR-35, is not measured).

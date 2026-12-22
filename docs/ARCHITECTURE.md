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
    text source "1-40 chars"
    text goal
    jsonb weeks "array of 4"
    boolean active "partial UNIQUE (user_id) WHERE active"
    timestamptz created_at
  }
  sessions {
    uuid id PK
    uuid user_id FK "CASCADE"
    uuid plan_id FK "CASCADE, indexed"
    int week "1-4"
    int session_index ">=0"
    text status "in_progress|completed"
    jsonb blocks
    jsonb summary "null"
    timestamptz started_at "index (user_id, started_at desc, id desc)"
    timestamptz completed_at
  }
  camera_links ||--o{ camera_link_phones : "up to 2"
  camera_links {
    uuid id PK
    bytea host_token_hash UK "sha256"
    bytea join_token_hash UK "sha256"
    timestamptz expires_at "indexed, 3 h"
  }
  camera_link_phones {
    uuid id PK
    uuid link_id FK "CASCADE, UNIQUE (link_id, slot)"
    int slot "1-2"
    bytea token_hash UK "sha256"
  }
  set_logs {
    uuid id PK
    uuid session_id FK "CASCADE"
    uuid user_id FK "CASCADE, indexed"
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
    UI["React pages"] --> Core["Vision core<br/>web/src/vision/core<br/>(framework-free)"]
    Cam["Camera + MediaPipe Pose Landmarker<br/>self-hosted WASM and model"] --> Core
    Core --> Canvas["Overlay canvas"]
    Core --> Voice["speechSynthesis"]
    UI --> Client["api/client.ts"]
  end
  Client -->|"/api, same origin"| Nginx["nginx :8080"]
  Nginx --> Routes["Fastify routes + zod schemas"]
  subgraph API["API (Fastify :3000, /api)"]
    Routes --> Service["service: rules, transactions"]
    Service --> Repo["repo: parameterized SQL"]
    Service --> Chain["Coach provider chain"]
  end
  Repo --> PG[("Postgres 16")]
  Chain --> P1["openai_compatible providers<br/>(COACH_PROVIDERS order)"]
  Chain --> Rules["rules provider (always last)"]
  P1 -.->|"numbers only"| LLM["OpenAI-compatible model"]
  Shared["shared/exercises"] --- Routes
  Shared --- Core
```

Only numeric set summaries leave the browser (NFR-1); no video or image is ever sent. Only the API talks to a
model. Every frame is handled by deterministic browser code; the model runs between sets only. Layering is
`routes` (HTTP + schemas) -> `service` (business rules, transactions) -> `repo` (SQL only).

## Extra camera angles (CR-4, D-51)

```mermaid
flowchart LR
  subgraph Phone["Phone (/camera), up to 2"]
    PC["Camera"] --> PM["Pose Landmarker"]
  end
  subgraph Computer["Computer (Workout)"]
    MC["Camera"] --> MM["Pose Landmarker"] --> MV["MultiView<br/>picks the leading camera"]
    MV --> SE["SetEngine: setup, count, side rules"]
    MV --> FR["FrontViewRules: knees, lean"] --> SE
  end
  PM -->|"33 body points, ≤ 20/s, WebSocket"| Hub["CameraLinkHub (API)"] -->|"same link only"| MV
```

The API passes body points from a phone to its own workout screen and keeps none. Pairing is in Postgres, sockets are in the
process. A phone's frame times are turned into the computer's clock (`PhoneClock`), so uneven Wi-Fi does not change rep times.

## Request lifecycle

```mermaid
sequenceDiagram
  participant B as Browser
  participant N as nginx
  participant F as Fastify
  participant S as Service
  participant D as Postgres
  B->>N: HTTPS request (via host proxy)
  N->>F: /api/... with X-Forwarded-For and -Proto
  F->>F: request id, helmet, HTTPS redirect, CORS
  F->>F: global rate limit (300/min per IP)
  F->>F: JSON parse, NUL and depth guard
  F->>F: authenticate (JWT HS256, sub is a UUID)
  F->>F: zod validation of params, query, body
  F->>S: handler
  S->>D: parameterized SQL, withTransaction for multi-row writes
  S-->>F: result or AppError
  F-->>B: zod-serialised response, or the one error shape
```

Order inside a request: rate limit -> body parsing and guard -> authentication -> validation -> handler (route-level
limits such as session start run at the top of the handler) -> error handler. Every error leaves as
`{ "error": { "code", "message", "details" } }`; 500s carry a generic message and the detail only in the logs.

## Coach provider chain

`COACH_PROVIDERS` is an ordered list of provider names (for example `hosted,rules` or `local,rules`); `rules` is
always appended last. A call goes to the first provider; a timeout (20 s), error, invalid output after one retry,
full concurrency slot or exhausted daily budget moves it to the next. The answering provider is returned as `source`.
The `rules` provider is deterministic code and templates, so the coach always answers.

## Concurrency

| Concern | Mechanism |
|---|---|
| Duplicate set writes (retries, double submits) | `UNIQUE (session_id, exercise_id, set_number)` on `set_logs`; the loser gets 409 `SET_EXISTS` and the first write stands. Load test: 30 parallel identical POSTs, exactly one 201. |
| One active plan per user | Partial unique index `plans_one_active_per_user ON plans (user_id) WHERE active`. |
| Plan regeneration | The service takes `SELECT ... FROM users WHERE id = $1 FOR NO KEY UPDATE` inside the transaction, so concurrent regenerations for one user queue up and exactly one plan stays active. `NO KEY UPDATE` does not block the foreign-key checks (`KEY SHARE`) of concurrent inserts such as session starts. |
| Session start vs plan regeneration | If Postgres aborts one side with a deadlock (`40P01`), starting a session retries up to 3 times (`src/modules/sessions/service.ts`). |
| Coach budgets | `coach_usage` rows (provider, UTC day) are reserved with one atomic `INSERT ... ON CONFLICT DO UPDATE` conditional on the cap, so parallel calls cannot overshoot the daily request cap; tokens are charged after the call. A call that gave up before it was granted does not reserve. |
| Rate limits | `rate_limit_counters`: one atomic `INSERT ... ON CONFLICT DO UPDATE SET count = count + 1 RETURNING count` per request in a UTC-aligned fixed window. State lives in Postgres, so limits hold across restarts and instances; no in-memory counters anywhere. |
| Invite codes | Redeemed with an atomic `UPDATE ... SET uses = uses + 1 WHERE uses < max_uses` in the same transaction as the user insert; `CHECK (uses <= max_uses)` backs it up. |
| Phones joining a workout | The link row is locked (`FOR UPDATE`) while a free place is taken; `UNIQUE (link_id, slot)` and `CHECK (slot IN (1, 2))` back it up. Test: parallel joins never give a third place. |
| Session completion | Idempotent: parallel completes all return the same completed session (load test: 30 parallel). |

Every multi-row write runs in `withTransaction` with the transaction's client; the pool is one `pg.Pool`
(`DB_POOL_MAX`, default 20) with a statement timeout, closed after Fastify on `SIGTERM`.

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
| Camera links (CR-4) | 256-bit tokens stored as sha256, sent in the first socket message, never in a URL a server sees; per-IP limits on links, joins and sockets; 4 KB messages, 40/s; frames validated and passed to that link only; never logged. |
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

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

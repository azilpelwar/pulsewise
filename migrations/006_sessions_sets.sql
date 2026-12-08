-- ST-07 sessions and set logs (DM-5, DM-6, FR-22, FR-29). Owned by a user; deleted with the account (FR-49).
-- `blocks` is a copy of the plan session's blocks taken at start, so a session survives its plan being replaced (EC-14).
CREATE TABLE sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  plan_id uuid NOT NULL REFERENCES plans (id) ON DELETE CASCADE,
  week integer NOT NULL CHECK (week BETWEEN 1 AND 4),
  session_index integer NOT NULL CHECK (session_index >= 0),
  status text NOT NULL DEFAULT 'in_progress' CHECK (status IN ('in_progress', 'completed')),
  blocks jsonb NOT NULL DEFAULT '[]'::jsonb CHECK (jsonb_typeof(blocks) = 'array'),
  summary jsonb,
  started_at timestamptz NOT NULL DEFAULT now(),
  completed_at timestamptz,
  CHECK ((status = 'completed') = (completed_at IS NOT NULL))
);
CREATE INDEX sessions_user_started_idx ON sessions (user_id, started_at DESC, id DESC);
CREATE INDEX sessions_plan_idx ON sessions (plan_id);
-- Plan progress (completedIndexes) looks up completed sessions by plan and week.
CREATE INDEX sessions_progress_idx ON sessions (user_id, plan_id, week) WHERE status = 'completed';

CREATE TABLE set_logs (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  session_id uuid NOT NULL REFERENCES sessions (id) ON DELETE CASCADE,
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  exercise_id text NOT NULL,
  set_number integer NOT NULL CHECK (set_number BETWEEN 1 AND 5),
  target_reps integer CHECK (target_reps BETWEEN 3 AND 20),
  target_seconds integer CHECK (target_seconds BETWEEN 10 AND 90),
  reps_done integer NOT NULL CHECK (reps_done BETWEEN 0 AND 200),
  reps_left integer CHECK (reps_left BETWEEN 0 AND 200),
  reps_right integer CHECK (reps_right BETWEEN 0 AND 200),
  partial_reps integer NOT NULL CHECK (partial_reps BETWEEN 0 AND 200),
  hold_seconds integer NOT NULL CHECK (hold_seconds BETWEEN 0 AND 600),
  avg_rep_ms integer NOT NULL CHECK (avg_rep_ms BETWEEN 0 AND 60000),
  top_form_issue text,
  reps jsonb NOT NULL CHECK (jsonb_typeof(reps) = 'array' AND jsonb_array_length(reps) <= 200),
  rpe integer NOT NULL CHECK (rpe BETWEEN 1 AND 10),
  pain text NOT NULL CHECK (pain IN ('none', 'mild_discomfort', 'pain')),
  recommendation jsonb,
  created_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((target_reps IS NULL) <> (target_seconds IS NULL)),
  -- Idempotent writes (D-17, EC-9): a retried set hits this key and gets SET_EXISTS.
  UNIQUE (session_id, exercise_id, set_number)
);
CREATE INDEX set_logs_user_idx ON set_logs (user_id);

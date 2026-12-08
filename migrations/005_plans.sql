-- ST-06 plans (DM-4, FR-27, FR-28). Owned by a user; deleted with the account (FR-49).
-- `weeks` holds the FR-27 shape: [{ week, sessions: [{ index, blocks: [...] }] }], validated before every insert.
CREATE TABLE plans (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  source text NOT NULL CHECK (char_length(source) BETWEEN 1 AND 40),
  goal text NOT NULL CHECK (goal IN ('general_fitness', 'strength', 'mobility')),
  weeks jsonb NOT NULL CHECK (jsonb_typeof(weeks) = 'array' AND jsonb_array_length(weeks) = 4),
  active boolean NOT NULL DEFAULT true,
  created_at timestamptz NOT NULL DEFAULT now()
);
-- At most one active plan per user (FR-27, EC-10): a concurrent second insert fails instead of doubling up.
CREATE UNIQUE INDEX plans_one_active_per_user ON plans (user_id) WHERE active;
CREATE INDEX plans_user_created_idx ON plans (user_id, created_at DESC, id DESC);

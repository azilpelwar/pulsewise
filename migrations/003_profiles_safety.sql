-- ST-02 profile + safety: profiles (DM-2), safety_acceptances (DM-3). Both cascade on user delete (FR-49).
CREATE TABLE profiles (
  user_id uuid PRIMARY KEY REFERENCES users (id) ON DELETE CASCADE,
  display_name text NOT NULL CHECK (char_length(display_name) BETWEEN 1 AND 50),
  experience text NOT NULL CHECK (experience IN ('beginner', 'returning')),
  goal text NOT NULL CHECK (goal IN ('general_fitness', 'strength', 'mobility')),
  days_per_week integer NOT NULL CHECK (days_per_week BETWEEN 2 AND 5),
  session_minutes integer NOT NULL CHECK (session_minutes BETWEEN 15 AND 60),
  height_cm integer CHECK (height_cm BETWEEN 120 AND 220),
  weight_kg numeric(5, 2) CHECK (weight_kg BETWEEN 35 AND 250),
  settings jsonb NOT NULL DEFAULT '{}' CHECK (jsonb_typeof(settings) = 'object' AND pg_column_size(settings) <= 8192),
  updated_at timestamptz NOT NULL DEFAULT now()
);

-- One row per acceptance; the latest (accepted_at, id) is current.
CREATE TABLE safety_acceptances (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  accepted_at timestamptz NOT NULL DEFAULT now(),
  answers jsonb NOT NULL CHECK (jsonb_typeof(answers) = 'object'),
  any_yes boolean NOT NULL,
  clearance_acknowledged boolean NOT NULL,
  CHECK (NOT any_yes OR clearance_acknowledged)
);
CREATE INDEX safety_acceptances_user_idx ON safety_acceptances (user_id, accepted_at DESC);

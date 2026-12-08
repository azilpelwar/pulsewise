-- ST-25 guest-mode-and-login-ui (CR-1.7, CR-1.9, D-46). Additive only: new nullable or defaulted columns, one unique
-- index, and three NOT NULL constraints relaxed. Every existing row and every existing write stays valid.

-- Guest workouts moved to an account keep the client's ids, so a repeated import finds them and adds nothing new.
ALTER TABLE sessions ADD COLUMN client_id uuid;
ALTER TABLE sessions ADD COLUMN source text NOT NULL DEFAULT 'app' CHECK (source IN ('app', 'guest_import'));
-- NULLs are distinct, so sessions started in the app (no client id) never collide.
ALTER TABLE sessions ADD CONSTRAINT sessions_user_client_key UNIQUE (user_id, client_id);
ALTER TABLE set_logs ADD COLUMN client_id uuid;

-- A guest session has no plan. Relaxing only: rows started from a plan keep all three set.
ALTER TABLE sessions ALTER COLUMN plan_id DROP NOT NULL;
ALTER TABLE sessions ALTER COLUMN week DROP NOT NULL;
ALTER TABLE sessions ALTER COLUMN session_index DROP NOT NULL;
ALTER TABLE sessions ADD CONSTRAINT sessions_plan_all_or_none CHECK (
  (plan_id IS NULL AND week IS NULL AND session_index IS NULL)
  OR (plan_id IS NOT NULL AND week IS NOT NULL AND session_index IS NOT NULL)
);

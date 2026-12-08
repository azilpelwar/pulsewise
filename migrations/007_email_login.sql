-- ST-22 auth-passwordless (CR-1.1, CR-1.2, CR-1.4, D-46). Additive: two new tables, and users.password_hash relaxed to
-- NULL (accounts created by email sign-in have no password; existing hashes stay as they are).

ALTER TABLE users ALTER COLUMN password_hash DROP NOT NULL;

-- One row per POST /auth/email/start. The 6-digit code is stored only as an HMAC keyed by a server secret (a dump
-- cannot be brute-forced offline), the link token only as sha256. Using the code or the link consumes the row.
CREATE TABLE email_login_codes (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  email citext NOT NULL,
  code_hmac text NOT NULL,
  link_token_hash text NOT NULL UNIQUE,
  invite_code_hash text,
  attempts integer NOT NULL DEFAULT 0 CHECK (attempts >= 0 AND attempts <= 5),
  expires_at timestamptz NOT NULL,
  consumed_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX email_login_codes_email_created_idx ON email_login_codes (email, created_at DESC);
-- At most one live code per email: a new start consumes the previous one first.
CREATE UNIQUE INDEX email_login_codes_one_live_idx ON email_login_codes (email) WHERE consumed_at IS NULL;
CREATE INDEX email_login_codes_expires_idx ON email_login_codes (expires_at);

-- Refresh tokens behind the pw_refresh cookie: sha256 only. A family is one sign-in; every refresh rotates the token
-- (rotated_at) and inserts its successor in the same family.
CREATE TABLE refresh_tokens (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  user_id uuid NOT NULL REFERENCES users (id) ON DELETE CASCADE,
  family_id uuid NOT NULL,
  token_hash text NOT NULL UNIQUE,
  expires_at timestamptz NOT NULL,
  rotated_at timestamptz,
  revoked_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX refresh_tokens_user_idx ON refresh_tokens (user_id);
CREATE INDEX refresh_tokens_family_idx ON refresh_tokens (family_id);
CREATE INDEX refresh_tokens_expires_idx ON refresh_tokens (expires_at);

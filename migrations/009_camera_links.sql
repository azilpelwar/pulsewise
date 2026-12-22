-- CR-4 extra camera angles. Additive only: two new tables. A link belongs to one open workout screen, signed in or
-- guest, so it has no user id. Tokens are stored as SHA-256 hashes; body points are relayed and never stored.
CREATE TABLE camera_links (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  host_token_hash bytea NOT NULL UNIQUE,
  join_token_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL
);
CREATE INDEX camera_links_expires_at_idx ON camera_links (expires_at);

CREATE TABLE camera_link_phones (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  link_id uuid NOT NULL REFERENCES camera_links (id) ON DELETE CASCADE,
  slot smallint NOT NULL CHECK (slot IN (1, 2)),
  token_hash bytea NOT NULL UNIQUE,
  created_at timestamptz NOT NULL DEFAULT now(),
  UNIQUE (link_id, slot)
);

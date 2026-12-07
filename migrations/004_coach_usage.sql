-- ST-05 coach limits: global daily usage per provider (DM-8, FR-44, NFR-11). Not user-owned, so no FK to users.
-- One row per provider per UTC day; every change is an atomic INSERT … ON CONFLICT DO UPDATE.
CREATE TABLE coach_usage (
  provider text NOT NULL,
  utc_day date NOT NULL,
  requests integer NOT NULL DEFAULT 0 CHECK (requests >= 0),
  tokens integer NOT NULL DEFAULT 0 CHECK (tokens >= 0),
  PRIMARY KEY (provider, utc_day)
);

-- 293_betreuer.sql
-- ADR 0514 (remote care): caretakers of an instance — IT service provider, central IT or
-- manufacturer who query the status report (ADR 0513) with their own token.
--
-- Flat root like `workflow` and `skill`: a caretaker belongs to no app, it looks after the instance.
-- Built like `mcp_client` (migration 106): token only as SHA-256 hash (UNIQUE provides the index for the
-- lookup), revocation as timestamp and overwritten hash — the row stays so the customer
-- sees who once looked after them. `abrufe` and `last_used_at` are what the page
-- “Was sieht mein Betreuer?” (What does my caretaker see?) says about the fetches.

CREATE TABLE IF NOT EXISTS app.betreuer (
  id            SERIAL PRIMARY KEY,
  name          TEXT NOT NULL,
  kontakt       TEXT,
  token_hash    TEXT NOT NULL UNIQUE,
  scopes        JSONB NOT NULL DEFAULT '["status:read"]'::jsonb,
  expires_at    TIMESTAMPTZ,
  angelegt_von  TEXT NOT NULL,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT now(),
  last_used_at  TIMESTAMPTZ,
  abrufe        BIGINT NOT NULL DEFAULT 0,
  revoked_at    TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS betreuer_aktiv_idx ON app.betreuer (name) WHERE revoked_at IS NULL;

-- Migration 007: External connectors (phase 9)
-- Configurable external data sources per app. Security guard rail: the DB holds
-- ONLY connection metadata — **never** passwords. The password is resolved via
-- `secret_env_key` from `process.env`.
-- Table name follows the hierarchy (application → connector).
BEGIN;

CREATE TABLE IF NOT EXISTS app.application_connector (
  id             SERIAL PRIMARY KEY,
  app_id         INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  name           VARCHAR(100) NOT NULL,
  type           VARCHAR(30) NOT NULL,            -- 'postgres' | 'mssql' | 'mysql'
  config         JSONB NOT NULL DEFAULT '{}',     -- host, port, database, user, ssl, options — NO secret
  secret_env_key TEXT,                            -- name of the process.env variable with the password
  is_active      BOOLEAN NOT NULL DEFAULT true,
  created_by     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, name)
);

CREATE INDEX IF NOT EXISTS idx_application_connector_app ON app.application_connector(app_id);

COMMIT;

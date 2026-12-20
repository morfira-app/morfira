-- Migration 076: declarative HTTP connector descriptor (N1, ADR 0039)
-- A reusable, admin-curated descriptor record of an external REST API
-- (base URL + default headers + auth declaration + self-testing test request). The api data source
-- references it via httpConnectorId instead of maintaining URL/headers/auth anew per element.
-- Deliberately SEPARATE from the SQL application_connector (registerDriver seam stays SQL-only + read-only).
-- Security guardrail as with the connectors/intake: the DB holds ONLY connection metadata — the
-- auth secrets travel as ${secret:<provider>:<key>} templates and are resolved via the secrets seam (G1),
-- never stored in plain text. Table name follows the hierarchy (application -> http_connector).
BEGIN;

CREATE TABLE IF NOT EXISTS app.application_http_connector (
  id           SERIAL PRIMARY KEY,
  app_id       INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  name         VARCHAR(100) NOT NULL,
  config       JSONB NOT NULL DEFAULT '{}',  -- baseUrl, defaultHeaders, auth (kind+*Ref templates), test — NO plain-text secret
  secret_ref   TEXT,                         -- optional primary secret 'env:KEY' | 'db:KEY' (G1) — no plain text
  is_active    BOOLEAN NOT NULL DEFAULT true, -- agent-generated drafts start inactive (approval needed)
  created_by   TEXT,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, name)
);

CREATE INDEX IF NOT EXISTS idx_application_http_connector_app ON app.application_http_connector(app_id);

COMMIT;

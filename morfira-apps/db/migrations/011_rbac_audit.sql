-- Migration 011: RBAC + audit log (phase 14)
-- App-scoped role assignments (fixed hierarchy viewer<editor<admin; assignment = data) and
-- a flat, cross-app audit log (cross-cutting, like config_schema/user_session — no
-- application_ prefix; app_id as an FK column). RBAC is opt-in per app: without assignments an
-- app stays open to authenticated users.
BEGIN;

CREATE TABLE IF NOT EXISTS app.application_user_role (
  id         SERIAL PRIMARY KEY,
  app_id     INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  username   TEXT NOT NULL,
  role       VARCHAR(20) NOT NULL,   -- viewer | editor | admin
  granted_by TEXT,
  granted_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, username)
);

CREATE INDEX IF NOT EXISTS idx_application_user_role_app ON app.application_user_role(app_id);

-- Flat audit log (cross-cutting). app_id nullable (app-independent actions).
CREATE TABLE IF NOT EXISTS app.audit_log (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER REFERENCES app.application(id) ON DELETE SET NULL,
  username    TEXT NOT NULL,
  action      VARCHAR(40) NOT NULL,   -- create | update | delete | grant_role | revoke_role | …
  object_type VARCHAR(40) NOT NULL,   -- application | application_action | workflow | …
  object_id   TEXT,
  before      JSONB,
  after       JSONB,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_audit_log_app ON app.audit_log(app_id, created_at DESC);

COMMIT;

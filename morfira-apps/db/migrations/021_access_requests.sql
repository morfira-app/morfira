-- 021_access_requests.sql
-- RBAC self-service (R6). Complements the RBAC that today is purely
-- admin-assigned (phase 14): a user can request app access, an admin approves → application_user_role.
-- Follows the table naming hierarchy (application_<child>).

CREATE TABLE IF NOT EXISTS app.application_access_request (
  id             SERIAL PRIMARY KEY,
  app_id         INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  username       TEXT NOT NULL,
  requested_role VARCHAR(20) NOT NULL DEFAULT 'viewer',  -- viewer | editor | admin
  status         VARCHAR(20) NOT NULL DEFAULT 'pending', -- pending | approved | denied
  message        TEXT,
  resolved_by    TEXT,
  resolved_at    TIMESTAMPTZ,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_application_access_request_app ON app.application_access_request(app_id, status);
-- At most one open request per user per app.
CREATE UNIQUE INDEX IF NOT EXISTS uq_access_request_open
  ON app.application_access_request(app_id, username) WHERE status = 'pending';

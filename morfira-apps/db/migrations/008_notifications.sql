-- Migration 008: Notifications (Phase 10 — Real-Time / SSE)
-- Persistent notifications per user, created by the `notify` action step and pushed live via
-- SSE. App-scoped → table name `application_notification` (hierarchy).
BEGIN;

CREATE TABLE IF NOT EXISTS app.application_notification (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  recipient   TEXT NOT NULL,                              -- username
  level       VARCHAR(20) NOT NULL DEFAULT 'info',        -- info|success|warning|error
  title       TEXT NOT NULL,
  body        TEXT,
  payload     JSONB,
  read_at     TIMESTAMPTZ,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Unread queries per recipient.
CREATE INDEX IF NOT EXISTS idx_application_notification_recipient
  ON app.application_notification(recipient, read_at);

COMMIT;

-- Migration 071: persistent event log (P3.8r)
-- The server event bus (services/workflows/event-bus.ts) is in-memory + fire-and-forget — events
-- do not survive a restart and are not auditable. This table makes the event stream
-- durable/observable (basis for audit/replay). app_id is pulled from the payload (no FK,
-- so the log is kept even after the app is deleted).
BEGIN;

CREATE TABLE IF NOT EXISTS app.application_event (
  id         BIGSERIAL PRIMARY KEY,
  name       TEXT NOT NULL,
  app_id     INTEGER,
  payload    JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX IF NOT EXISTS idx_application_event_created ON app.application_event (created_at DESC);
CREATE INDEX IF NOT EXISTS idx_application_event_app ON app.application_event (app_id, created_at DESC);

COMMIT;

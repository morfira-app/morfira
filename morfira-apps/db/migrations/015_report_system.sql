-- Migration 015: Report editor (PDF reports)
-- A report template is a JSON-first template of an app: page configuration plus an
-- ordered list of blocks (text/table/image/KPI …) inline in `application_report.config`.
-- Rendered via the shared `@autarki/report-renderer` (@react-pdf, server + client);
-- delivered as a PDF artifact via the `render_report` action step. Table names follow the
-- hierarchy (application → report).
BEGIN;

CREATE TABLE IF NOT EXISTS app.application_report (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  name        VARCHAR(100) NOT NULL,
  description TEXT,
  config      JSONB NOT NULL DEFAULT '{"page":{"size":"A4","orientation":"portrait","margin":{"top":40,"right":40,"bottom":40,"left":40}},"blocks":[]}',
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, name)
);

CREATE INDEX IF NOT EXISTS idx_application_report_app ON app.application_report(app_id);

COMMIT;

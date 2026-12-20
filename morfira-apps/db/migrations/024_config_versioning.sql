-- G4: Uniform config versioning — extend the snapshot convention of application_page_version
-- to actions, reports and workflows. Every full-PUT save writes a
-- <parent>_version snapshot in the same transaction; restore brings back an earlier state
-- and itself writes a new snapshot. Versions do NOT travel in the export bundle.

CREATE TABLE IF NOT EXISTS app.application_action_version (
  id          SERIAL PRIMARY KEY,
  action_id   INTEGER NOT NULL REFERENCES app.application_action(id) ON DELETE CASCADE,
  version     INTEGER NOT NULL,
  snapshot    JSONB NOT NULL,
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  comment     TEXT,
  UNIQUE (action_id, version)
);
CREATE INDEX IF NOT EXISTS idx_application_action_version_action
  ON app.application_action_version(action_id);

CREATE TABLE IF NOT EXISTS app.application_report_version (
  id          SERIAL PRIMARY KEY,
  report_id   INTEGER NOT NULL REFERENCES app.application_report(id) ON DELETE CASCADE,
  version     INTEGER NOT NULL,
  snapshot    JSONB NOT NULL,
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  comment     TEXT,
  UNIQUE (report_id, version)
);
CREATE INDEX IF NOT EXISTS idx_application_report_version_report
  ON app.application_report_version(report_id);

CREATE TABLE IF NOT EXISTS app.workflow_version (
  id          SERIAL PRIMARY KEY,
  workflow_id INTEGER NOT NULL REFERENCES app.workflow(id) ON DELETE CASCADE,
  version     INTEGER NOT NULL,
  snapshot    JSONB NOT NULL,
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  comment     TEXT,
  UNIQUE (workflow_id, version)
);
CREATE INDEX IF NOT EXISTS idx_workflow_version_workflow
  ON app.workflow_version(workflow_id);

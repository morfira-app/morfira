-- 022_app_template.sql
-- Template library (R9). A template is a serialized
-- app export bundle (phase 15, appBundleSchema) plus metadata — instantiable as a new app via
-- the same importApp machinery. Global/flat (like `workflow`, no app parent, hence without the
-- application_ prefix).

CREATE TABLE IF NOT EXISTS app_template (
  id          SERIAL PRIMARY KEY,
  name        TEXT NOT NULL,
  description TEXT,
  category    TEXT NOT NULL DEFAULT 'general',
  bundle      JSONB NOT NULL,         -- export bundle conforming to appBundleSchema
  created_by  TEXT,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_app_template_category ON app_template(category);

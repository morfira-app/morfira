-- G7: Runtime plugin loader (v1, element types). A manifest type is a **derived**
-- element type: it references a build-time-registered core renderer (base_type),
-- brings its own defaults + config_schema rows and becomes selectable in the editor / rendered in the viewer
-- at runtime without a redeploy. Deliberately NO code slot (no custom/eval) —
-- rendering stays bound to registered, vetted renderers.
-- Flat cross-cutting table (global, like config_schema/app_template).

CREATE TABLE IF NOT EXISTS app.element_type_manifest (
  id             SERIAL PRIMARY KEY,
  type_key       TEXT NOT NULL UNIQUE,
  base_type      TEXT NOT NULL,
  label          TEXT NOT NULL,
  category       TEXT NOT NULL DEFAULT 'data',
  description    TEXT,
  default_config JSONB NOT NULL DEFAULT '{}'::jsonb,
  is_active      BOOLEAN NOT NULL DEFAULT true,
  created_by     TEXT NOT NULL,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

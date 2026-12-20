-- Migration 100: parameterized fragments (B8) — reusable element groups that are referenced
-- instead of copied. A fragment is pure data (`config` = { params, elements, layout[, actions] });
-- a page references it via a `fragment` element ({ fragmentName, params }). On page load
-- the server expands the reference into the fragment elements (with `${param.X}` substituted) — a
-- change to the fragment thus propagates into all usages (not copied). Actions in fragments
-- (config.actions[], materialized shared) came as a follow-up slice (ADR 0062, without a new migration);
-- the `fragment` element is server-expanded and therefore has no client renderer.
BEGIN;

CREATE TABLE IF NOT EXISTS app.application_fragment (
  id         SERIAL PRIMARY KEY,
  app_id     INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  name       TEXT NOT NULL,
  config     JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (app_id, name)
);
CREATE INDEX IF NOT EXISTS idx_application_fragment_app ON app.application_fragment(app_id);

-- Builder config of the `fragment` reference element (server-expanded, no renderer).
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.fragment', 'fragmentName', '{"type":"text","label":"Fragment-Name","group":"Daten","helpText":"Name des referenzierten Fragments (app-weit eindeutig)."}', 10),
('element.fragment', 'params',       '{"type":"json","label":"Parameter","group":"Daten","helpText":"Objekt von Parameter-Werten, die im Fragment als ${param.KEY} eingesetzt werden."}', 20)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

-- 045_saved_views.sql
-- B2: saved views — an end user names and saves the current
-- page param state (filter/sort) and loads it again later; at its core a named,
-- shareable filter link. App-scoped, grouped under a `view_key` (configured by the saved-views element).
-- A view is private (only its creator sees it) or shared (all app users).
-- Follows the table naming hierarchy (application_<child>); FK cascades when the app is deleted.

BEGIN;

CREATE TABLE IF NOT EXISTS app.application_saved_view (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  view_key    TEXT NOT NULL,                    -- groups views per use case
  name        TEXT NOT NULL,
  params      JSONB NOT NULL DEFAULT '{}'::jsonb, -- snapshot of the param state
  owner       TEXT NOT NULL,                     -- creating username
  is_shared   BOOLEAN NOT NULL DEFAULT false,    -- visible to all app users
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_application_saved_view_lookup
  ON app.application_saved_view (app_id, view_key);

-- element.saved-views — view switcher (save/load/share) for a page.
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.saved-views', 'viewKey',     '{"type":"text","label":"Ansichts-Schlüssel","group":"Daten","helpText":"Gruppiert die Ansichten je Anwendungsfall (z. B. Seitenname). Pflicht."}', 10),
('element.saved-views', 'title',       '{"type":"token","label":"Titel","group":"Allgemein","localizable":true}', 20),
('element.saved-views', 'allowShared', '{"type":"boolean","label":"Teilen erlauben","group":"Verhalten","defaultValue":true,"helpText":"Erlaubt es, eine Ansicht für alle App-Nutzer sichtbar zu speichern."}', 30)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

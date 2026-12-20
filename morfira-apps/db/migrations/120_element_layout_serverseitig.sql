-- 120_element_layout_serverseitig.sql
-- ADR 0075: the personal table layout (`options.layoutPersist`) lives server-side per
-- user and element instead of in the browser's localStorage.
--
-- Why: saved in the browser, the layout is tied to one device — switching to the laptop
-- or a cleared browser storage costs the configured view. For a list with thirty
-- columns of which someone wants to see eight, that is no small matter.
--
-- One record per (element, user): the layout is **personal**. Named, shareable views
-- are a different matter and live in `application_saved_view`.

BEGIN;

CREATE TABLE IF NOT EXISTS app.application_element_layout (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  element_id  INTEGER NOT NULL REFERENCES app.application_page_element(id) ON DELETE CASCADE,
  username    TEXT NOT NULL,
  -- Sort order, hidden columns, widths, order and filter values in one piece.
  -- JSONB instead of columns, because the shape hangs on the element and is meant to grow with it.
  state       JSONB NOT NULL DEFAULT '{}'::jsonb,
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  UNIQUE (element_id, username)
);

-- Read access always runs via (element, user) — the unique key covers that. This
-- index serves cleanup per app/user.
CREATE INDEX IF NOT EXISTS idx_application_element_layout_app
  ON app.application_element_layout (app_id, username);

-- The help text names the change: “im Browser” (in the browser) is no longer true, and filter values are new.
UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Speichert Sortierung, ausgeblendete Spalten, Spaltenbreiten, Spaltenreihenfolge und gesetzte Filter je Nutzer — serverseitig, also auf jedem Gerät gleich. Zeigt zusätzlich ein Spalten-Menü in der Toolbar, über das sich die eigene Ansicht auch wieder zurücksetzen lässt.'::text))
 WHERE scope = 'element.table' AND field_key = 'options.layoutPersist';

COMMIT;

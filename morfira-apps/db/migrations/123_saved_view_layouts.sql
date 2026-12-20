-- 123_saved_view_layouts.sql
-- ADR 0080: a named view now also carries the column layout, not only the parameters.
--
-- `saved-views` saved the param state of a page; sort order, hidden columns, widths,
-- order and filters of the table lay beside it in `application_element_layout` — personal and
-- device-bound (ADR 0075), but neither nameable nor shareable. So “set an autofilter and keep it as a
-- view of your own” — the everyday gesture of every Excel user — ended at the element boundary.
--
-- As a JSONB column and not as a separate table: the content is a snapshot, not a stock of records. It is written
-- as a whole and applied as a whole; querying individual rows inside it does not happen.
-- The shape is deliberately the same as in the page load: { "<element_id>": <state> }.

BEGIN;

ALTER TABLE app.application_saved_view
  ADD COLUMN IF NOT EXISTS layouts JSONB NOT NULL DEFAULT '{}'::jsonb;

COMMENT ON COLUMN app.application_saved_view.layouts IS
  'Abzug der Element-Layouts (Sortierung/Spalten/Filter) zum Zeitpunkt des Speicherns, je element_id.';

-- The help text of the element now names what a view really takes along.
UPDATE app.config_schema
   SET definition = jsonb_set(definition, '{helpText}', to_jsonb(
         'Speichert den aktuellen Zustand der Seite als benannte Ansicht — Seiten-Parameter **und** das Spaltenlayout jeder Tabelle darauf (Sortierung, ausgeblendete Spalten, Breiten, Reihenfolge, gesetzte Filter). Eine geteilte Ansicht sehen alle Nutzer der App; das Laden setzt das Layout auf den gespeicherten Stand. Ohne geteilte Ansicht bleibt sie privat.'::text))
 WHERE scope = 'element.saved-views' AND field_key = 'viewKey';

COMMIT;

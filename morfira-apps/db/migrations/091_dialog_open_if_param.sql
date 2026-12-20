-- Migration 091: 'dialog' element extended with `openIfParam` — edit in drawer without a UI rule.
-- A table row action navigates with `?<param>=…` (+ field values), the dialog opens on load
-- if this param is not empty, and a `record-form` with `prefillFromParams` shows the row values.
-- Works around the missing edge detection of the UI rules (page_load otherwise fires on every value change).
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.dialog', 'openIfParam', '{"type":"text","label":"Öffnen bei Param","group":"Verhalten","advanced":true,"helpText":"Beim Laden öffnen, wenn dieser Seiten-Param nicht leer ist (Edit-Flow: Row-Action navigiert mit ?<param>=…, Formular nutzt prefillFromParams)."}', 45)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

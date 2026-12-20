-- Migration 092: record-form field `prefillFromDialog` (F8) — edit in a drawer without GET-one.
-- A table row action passes the row as the event `payload` to the enclosing `dialog`; the
-- `record-form` child fills its fields from it — including nested dict/list values (they land in the
-- json field), unlike `prefillFromParams` (object values do not survive URL params).
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.record-form', 'prefillFromDialog', '{"type":"boolean","label":"Aus Dialog-Zeile vorbefüllen","group":"Verhalten","advanced":true,"defaultValue":false,"helpText":"Bearbeiten im Drawer: befüllt die Felder aus der Zeile, die die öffnende Row-Action als Payload mitgibt (auch dict/list-Werte im json-Feld)."}', 200)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

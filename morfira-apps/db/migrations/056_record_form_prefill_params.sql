-- Migration 056: record-form capability — edit flow (prefill fields from page params)
-- Unlocks the edit flow in the page builder: a table row action navigates with the row values as
-- URL query → the form prefills its fields from it (`password` fields stay empty). Together with
-- `submitActionId` (mig. 055) this gives full CRUD against external APIs. Runtime in RecordFormElement.tsx;
-- the URL query has landed in the runtime `params` scope since router.tsx (PageView).
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.record-form', 'prefillFromParams', '{"type":"boolean","label":"Aus Seiten-Params vorbefüllen (Bearbeiten)","group":"Verhalten","advanced":true,"defaultValue":false,"helpText":"Ohne Datenquellen-Vorbefüllung die Felder aus dem URL-Query (${params.<feldname>}) vorbefüllen — für Bearbeiten-Flüsse via Tabellen-Row-Action (navigate)."}', 36)
ON CONFLICT (scope, field_key) DO NOTHING;

COMMIT;

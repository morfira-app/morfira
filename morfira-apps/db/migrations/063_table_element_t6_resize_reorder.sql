-- Migration 063: Table element T6 — column width & order per user (2026-06-26).
-- Pure config_schema data (coding rule 15): options.resizableColumns (drag column width)
-- and options.reorderableColumns (reorder columns by header drag). Both persist with
-- options.layoutPersist per user in the browser (localStorage). No schema change.
-- See TABLE_ELEMENT_ROADMAP.md (T6) and ADR 0005.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.resizableColumns',  '{"type":"boolean","label":"Spaltenbreite anpassbar","group":"Verhalten","defaultValue":false,"helpText":"Nutzer ziehen die Spaltenränder, um Breiten anzupassen. Mit \"Layout merken\" werden sie je Nutzer gespeichert."}', 182),
('element.table', 'options.reorderableColumns','{"type":"boolean","label":"Spalten umsortierbar","group":"Verhalten","defaultValue":false,"helpText":"Nutzer ziehen Spaltenköpfe, um die Reihenfolge zu ändern. Mit \"Layout merken\" wird sie je Nutzer gespeichert."}', 184)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

-- Migration 029: Table element T2 — row/header actions + bulk (2026-06-12).
-- Pure config_schema data (coding rule 15): rowActions/headerActions/onRowClick as
-- JSON options; options.selectable extended from boolean to select (off/single/multi)
-- (existing boolean values stay valid, the client normalizes). No schema change.
-- See TABLE_ELEMENT_ROADMAP.md (T2) and ADR 0005.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.selectable', '{"type":"select","label":"Auswählbar","group":"Verhalten","options":[{"value":"","label":"Nein"},{"value":"single","label":"Einfach (Klick)"},{"value":"multi","label":"Mehrfach (Checkboxen)"}],"helpText":"Mehrfach zeigt eine Checkbox-Spalte; die Auswahl steht Aktionen als page.elements.<ref>.selectedRows zur Verfügung."}', 60),
('element.table', 'options.rowActions', '{"type":"json","label":"Zeilen-Aktionen","group":"Aktionen","helpText":"Array von Buttons je Zeile: {label, icon (<set>:<name>), type: navigate|run_action|emit_event|reload_data, url (mit ${row.feld}-Templates), actionId, eventName, params: {KEY: \"${row.feld}\"} (werden als Aktions-Parameter übergeben), confirm: {title, text — auch mit ${row.feld}}, variant: default|danger}"}', 80),
('element.table', 'options.headerActions', '{"type":"json","label":"Kopf-Aktionen","group":"Aktionen","helpText":"Buttons in der Tabellen-Toolbar, gleiche Felder wie Zeilen-Aktionen (ohne ${row.*}); zusätzlich bulk: true — Button ist ohne Zeilen-Auswahl deaktiviert, die Auswahl reist als page.elements.<ref>.selectedRows in die Aktion."}', 90),
('element.table', 'options.onRowClick', '{"type":"json","label":"Zeilen-Klick","group":"Aktionen","advanced":true,"helpText":"{type: navigate|emit_event, url, eventName, params} mit ${row.feld}-Templates — ersetzt das Standard-Klickverhalten."}', 100)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

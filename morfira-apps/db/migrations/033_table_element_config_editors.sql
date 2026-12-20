-- Migration 033: Structured config editors for the table parameters (2026-06-13).
-- Pure config_schema data: the T1–T5 parameters that were so far maintained as raw JSON
-- get dedicated field types in the ConfigForm (action/column/sort editors
-- with action picker, icon picker and column dropdowns). No schema change.
-- Accompanying change: the faulty dependsOn condition (equality semantics could not
-- express “not empty”) is removed from groupStartOpen/pendingParamsMessage.
-- See TABLE_ELEMENT_ROADMAP.md and ADR 0005/0028.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'options.initialSort',          '{"type":"table-sort","label":"Initiale Sortierung","group":"Optionen","advanced":true}', 35),
('element.table', 'options.rowActions',           '{"type":"table-actions","label":"Zeilen-Aktionen","group":"Aktionen","helpText":"Buttons je Zeile. URL/Parameter dürfen ${row.feld}-Platzhalter enthalten."}', 80),
('element.table', 'options.headerActions',        '{"type":"table-actions","label":"Kopf-Aktionen","group":"Aktionen","helpText":"Buttons in der Toolbar. »Auf Auswahl anwenden« verarbeitet die markierten Zeilen (Mehrfach-Auswahl nötig)."}', 90),
('element.table', 'options.onRowClick',           '{"type":"table-row-click","label":"Zeilen-Klick","group":"Aktionen","advanced":true,"helpText":"Ersetzt das Standard-Klickverhalten (Auswahl)."}', 100),
('element.table', 'options.editing',              '{"type":"table-editing","label":"Bearbeitung","group":"Bearbeitung","helpText":"Inline-Edit und »Neue Zeile« laufen über Aktionen — die Tabelle schreibt nie selbst. Bearbeitbare Spalten + Eingabetyp je Spalte im Spalten-Editor."}', 110),
('element.table', 'options.groupBy',              '{"type":"table-field","label":"Gruppieren nach","group":"Darstellung","helpText":"Gruppiert Zeilen zu auf-/zuklappbaren Gruppen mit Aggregaten (deaktiviert die Paginierung)."}', 120),
('element.table', 'options.groupStartOpen',       '{"type":"boolean","label":"Gruppen anfangs offen","group":"Darstellung","defaultValue":true}', 130),
('element.table', 'options.detailFields',         '{"type":"table-fields","label":"Detail-Felder","group":"Darstellung","advanced":true,"helpText":"Zeilen erhalten eine ▸-Spalte und klappen zu einer Detail-Ansicht dieser Felder auf."}', 140),
('element.table', 'options.pendingParams',        '{"type":"table-token-list","label":"Pflicht-Parameter","group":"Daten","advanced":true,"helpText":"Token-Pfade (z. B. params.STANDORT): solange einer leer ist, zeigt die Tabelle die Meldung statt Daten."}', 190),
('element.table', 'options.pendingParamsMessage', '{"type":"text","label":"Meldung bei fehlenden Parametern","group":"Daten","advanced":true,"localizable":true}', 200)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

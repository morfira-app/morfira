-- Migration 098: new `property-grid` element (B2) — typed key/value editor. Renders per row
-- the field matching the `value_type` (bool→checkbox, int/float→number, json→JSON editor, otherwise text)
-- and saves per row via an action with `{key, value}` (value as a string; the string-based
-- settings API parses by value_type). The save action travels as `_saveActionName` (app transfer/F9).
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.property-grid', 'title',        '{"type":"text","label":"Titel","group":"Allgemein","helpText":"Kopfzeile über dem Editor (Token erlaubt)."}', 10),
('element.property-grid', 'saveActionId', '{"type":"number","label":"Speichern-Action (ID)","group":"Daten","helpText":"ID einer Action, die je Zeile mit {key, value} läuft (z. B. PUT /settings/{key})."}', 20),
('element.property-grid', 'reloadRefs',   '{"type":"text","label":"Neu laden (Refs)","group":"Verhalten","helpText":"Kommagetrennte Element-Referenzen, die nach dem Speichern neu geladen werden."}', 30),
('element.property-grid', 'keyField',     '{"type":"text","label":"Schlüssel-Feld","group":"Daten","advanced":true,"defaultValue":"key","helpText":"Feldname des Keys (Standard key)."}', 40),
('element.property-grid', 'valueField',   '{"type":"text","label":"Wert-Feld","group":"Daten","advanced":true,"defaultValue":"value","helpText":"Feldname des Werts (Standard value)."}', 50),
('element.property-grid', 'typeField',    '{"type":"text","label":"Typ-Feld","group":"Daten","advanced":true,"defaultValue":"value_type","helpText":"Feldname des Werttyps: bool/int/float/json/str (Standard value_type)."}', 60),
('element.property-grid', 'labelField',   '{"type":"text","label":"Beschriftungs-Feld","group":"Daten","advanced":true,"defaultValue":"key","helpText":"Feldname der Zeilen-Beschriftung (Standard key)."}', 70),
('element.property-grid', 'descField',    '{"type":"text","label":"Beschreibungs-Feld","group":"Daten","advanced":true,"defaultValue":"description","helpText":"Feldname der Zeilen-Beschreibung (Standard description)."}', 80)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

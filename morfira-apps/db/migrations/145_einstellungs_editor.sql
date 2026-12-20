-- 145_einstellungs_editor.sql
-- The key/value editor learns default, unit and groups — the handling for it.
--
-- Occasion: a changed setting was a one-way street. Whoever had set `log_retention_days` to 7
-- learned nowhere that 90 was intended; and whether `agent_cache_ttl_s` counts in seconds
-- or minutes was only in the name. Core has delivered both since migration 0039
-- (`default_value`, `unit`) — here it gets its handling.
--
-- `groupField` is added because 76 settings in an unstructured list are a ribbon without a hold.
-- Grouping is in order of first appearance, not alphabetical: the
-- order of the data source is rarely random.
--
-- Classification per rule 15l: slot “Daten” (data), `rank`, `sort_order` in the number range of the slot —
-- directly after the other field assignments (2050), not behind everything at the end.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.property-grid', 'defaultField',
 '{"type":"text","label":"Feld mit dem Standardwert","group":"Daten","rank":"normal","sortOrder":2060,"helpText":"Spalte der Datenquelle, die den vorgesehenen Wert trägt (z. B. default_value). Jede Zeile zeigt ihn dann an — und bietet „Zurücksetzen\", sobald der aktuelle Wert abweicht."}', 2060),
('element.property-grid', 'unitField',
 '{"type":"text","label":"Feld mit der Einheit","group":"Daten","rank":"normal","sortOrder":2070,"helpText":"Spalte der Datenquelle, die die Einheit trägt (z. B. unit). Sie erscheint neben dem Eingabefeld — eine Zahl ohne Einheit ist eine Zumutung."}', 2070),
('element.property-grid', 'groupField',
 '{"type":"text","label":"Feld zum Gruppieren","group":"Daten","rank":"normal","sortOrder":2080,"helpText":"Spalte, nach der Überschriften gebildet werden (z. B. category). Ohne Angabe steht alles in einer Liste."}', 2080)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

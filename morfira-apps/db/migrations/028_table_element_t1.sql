-- Migration 028: Table element T1 — formatter catalog & column basics (2026-06-12).
-- Pure config_schema data (coding rule 15): extended column help (new formatters
-- traffic/progress/star/image/color/rownum/downloadLink, filter types, footer aggregates,
-- declarative computed columns) + new option "Initiale Sortierung" (initial sort). No schema change.
-- See TABLE_ELEMENT_ROADMAP.md (T1) and ADR 0005.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'columns', '{"type":"json","label":"Spalten","group":"Daten","helpText":"Array von Spalten-Definitionen: field, title, width, align (left|right|center), visible, sortable, formatter {type, params} mit type = money|datetime|tickCross|badge|link|traffic|progress|star|image|color|rownum|downloadLink, filter {type: text|select|number|date, options: [...]}, footer (sum|avg|min|max|count), computed {op: add|subtract|multiply|divide|percent|concat, fields: [...], separator, precision}. downloadLink-Params: urlTemplate/labelTemplate mit ${row.feld}, icon als <set>:<name>."}', 10),
('element.table', 'options.initialSort', '{"type":"json","label":"Initiale Sortierung","group":"Optionen","advanced":true,"helpText":"Array von Sortier-Stufen: [{\"column\":\"feldname\",\"dir\":\"asc|desc\"}]"}', 35)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

-- Migration 013: config_schema seed data for the `form` element type (Phase 12).
-- Form/Filter groups input children (by ID, like the container) and applies their
-- values together via an "Anwenden" (apply) button. Pure data — no renderer/editor code
-- (plugin architecture, coding rule 15). The filter itself is expressed via the existing
-- token system (${page.elements.<ref>.value}); the form builds no WHERE clause.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.form', 'title',      '{"type":"token","label":"Titel","group":"Allgemein","localizable":true}', 10),
('element.form', 'children',   '{"type":"json","label":"Kind-Elemente (IDs)","group":"Inhalt","helpText":"Array von Element-IDs der gruppierten Eingaben, z.B. [12, 13]. Diese Eingaben lösen erst beim Anwenden ein Neuladen aus."}', 20),
('element.form', 'layout',     '{"type":"select","label":"Anordnung","group":"Darstellung","defaultValue":"row","options":[{"value":"row","label":"Zeile"},{"value":"column","label":"Spalte"},{"value":"grid","label":"Raster"}]}', 30),
('element.form', 'gridCols',   '{"type":"number","label":"Raster-Spalten","group":"Darstellung","defaultValue":3,"advanced":true,"helpText":"Nur bei Anordnung = Raster."}', 40),
('element.form', 'gap',        '{"type":"number","label":"Abstand (px)","group":"Darstellung","defaultValue":12,"advanced":true}', 50),
('element.form', 'applyLabel', '{"type":"token","label":"Anwenden-Text","group":"Verhalten","localizable":true,"placeholder":"Anwenden"}', 60),
('element.form', 'showReset',  '{"type":"boolean","label":"Zurücksetzen-Button","group":"Verhalten","defaultValue":true}', 70),
('element.form', 'resetLabel', '{"type":"token","label":"Zurücksetzen-Text","group":"Verhalten","localizable":true,"advanced":true,"placeholder":"Zurücksetzen"}', 80)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

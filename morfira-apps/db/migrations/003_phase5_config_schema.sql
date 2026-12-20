-- Migration 003: config_schema seed data for Phase 5 element types (computed, container)
BEGIN;

-- ── element.computed ─────────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.computed', 'label',          '{"type":"text","label":"Bezeichnung","group":"Allgemein","placeholder":"Ergebnis"}', 10),
('element.computed', 'expression',     '{"type":"text","label":"Ausdruck","group":"Berechnung","multiline":true,"placeholder":"price * qty","helpText":"Referenznamen als Variablen, z.B. price * qty. Funktionen: round, max, min, abs, sqrt …"}', 20),
('element.computed', 'format',         '{"type":"select","label":"Format","group":"Darstellung","defaultValue":"number","options":[{"value":"number","label":"Zahl"},{"value":"currency","label":"Währung"},{"value":"percent","label":"Prozent"},{"value":"text","label":"Text"}]}', 30),
('element.computed', 'decimals',       '{"type":"number","label":"Nachkommastellen","group":"Darstellung","defaultValue":2}', 40),
('element.computed', 'currencySymbol', '{"type":"text","label":"Währungssymbol","group":"Darstellung","defaultValue":"€","dependsOn":{"field":"format","value":"currency"}}', 50),
('element.computed', 'prefix',         '{"type":"text","label":"Präfix","group":"Darstellung","advanced":true}', 60),
('element.computed', 'suffix',         '{"type":"text","label":"Suffix","group":"Darstellung","advanced":true}', 70)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── element.container ────────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.container', 'layout',       '{"type":"select","label":"Anordnung","group":"Layout","defaultValue":"row","options":[{"value":"row","label":"Reihe"},{"value":"column","label":"Spalte"},{"value":"grid","label":"Raster"}]}', 10),
('element.container', 'gap',          '{"type":"number","label":"Abstand (px)","group":"Layout","defaultValue":8}', 20),
('element.container', 'gridCols',     '{"type":"number","label":"Raster-Spalten","group":"Layout","defaultValue":2,"dependsOn":{"field":"layout","value":"grid"}}', 30),
('element.container', 'children',     '{"type":"json","label":"Kind-Element-IDs","group":"Inhalt","helpText":"Array von Element-IDs, z.B. [12, 13]"}', 40),
('element.container', 'padding',      '{"type":"text","label":"Innenabstand","group":"Darstellung","placeholder":"8px","advanced":true}', 50),
('element.container', 'background',   '{"type":"color","label":"Hintergrund","group":"Darstellung","advanced":true}', 60),
('element.container', 'borderRadius', '{"type":"text","label":"Eckenradius","group":"Darstellung","placeholder":"8px","advanced":true}', 70),
('element.container', 'border',       '{"type":"text","label":"Rahmen","group":"Darstellung","placeholder":"1px solid #e5e7eb","advanced":true}', 80)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

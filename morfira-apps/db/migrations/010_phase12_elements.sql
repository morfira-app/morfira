-- Migration 010: config_schema seed data for Phase 12 element types
-- gauge, progress, status, link, html, iframe. Pure data — no renderer/editor code
-- (plugin architecture, coding rule 15). The editor generates the forms from here.
BEGIN;

-- ── element.gauge ────────────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.gauge', 'label',       '{"type":"token","label":"Bezeichnung","group":"Allgemein","localizable":true}', 10),
('element.gauge', 'valueColumn', '{"type":"text","label":"Wertespalte","group":"Daten","defaultValue":"value","placeholder":"value"}', 20),
('element.gauge', 'min',         '{"type":"number","label":"Minimum","group":"Skala","defaultValue":0}', 30),
('element.gauge', 'max',         '{"type":"number","label":"Maximum","group":"Skala","defaultValue":100}', 40),
('element.gauge', 'unit',        '{"type":"text","label":"Einheit","group":"Darstellung","placeholder":"%"}', 50),
('element.gauge', 'thresholds',  '{"type":"json","label":"Schwellenwerte","group":"Darstellung","advanced":true,"helpText":"Array: [{\"value\":80,\"color\":\"#22c55e\"}]"}', 60)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── element.progress ─────────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.progress', 'label',       '{"type":"token","label":"Bezeichnung","group":"Allgemein","localizable":true}', 10),
('element.progress', 'valueColumn', '{"type":"text","label":"Wertespalte","group":"Daten","defaultValue":"value","placeholder":"value"}', 20),
('element.progress', 'max',         '{"type":"number","label":"Maximum","group":"Skala","defaultValue":100}', 30),
('element.progress', 'showValue',   '{"type":"boolean","label":"Wert anzeigen","group":"Darstellung","defaultValue":true}', 40),
('element.progress', 'unit',        '{"type":"text","label":"Einheit","group":"Darstellung","placeholder":"%"}', 50),
('element.progress', 'thresholds',  '{"type":"json","label":"Schwellenwerte","group":"Darstellung","advanced":true,"helpText":"Array: [{\"value\":80,\"color\":\"#22c55e\"}]"}', 60)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── element.status ───────────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.status', 'label',        '{"type":"token","label":"Bezeichnung","group":"Allgemein","localizable":true}', 10),
('element.status', 'valueColumn',  '{"type":"text","label":"Wertespalte","group":"Daten","defaultValue":"value","placeholder":"value"}', 20),
('element.status', 'mappings',     '{"type":"json","label":"Zuordnungen","group":"Darstellung","helpText":"Array: [{\"value\":\"ok\",\"label\":\"OK\",\"color\":\"#22c55e\"}]"}', 30),
('element.status', 'defaultLabel', '{"type":"text","label":"Standard-Text","group":"Darstellung","advanced":true}', 40),
('element.status', 'defaultColor', '{"type":"color","label":"Standard-Farbe","group":"Darstellung","advanced":true}', 50)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── element.link ─────────────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.link', 'label',   '{"type":"token","label":"Beschriftung","group":"Allgemein","localizable":true}', 10),
('element.link', 'url',     '{"type":"token","label":"Ziel-URL","group":"Allgemein","placeholder":"/seite oder https://…"}', 20),
('element.link', 'target',  '{"type":"select","label":"Ziel","group":"Verhalten","defaultValue":"_self","options":[{"value":"_self","label":"Gleiches Fenster"},{"value":"_blank","label":"Neues Fenster"}]}', 30),
('element.link', 'variant', '{"type":"select","label":"Stil","group":"Darstellung","defaultValue":"link","options":[{"value":"link","label":"Link"},{"value":"button","label":"Button"}]}', 40)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── element.html ─────────────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.html', 'content', '{"type":"token","label":"HTML-Inhalt","group":"Daten","multiline":true,"localizable":true,"helpText":"Wird mit DOMPurify bereinigt (XSS-sicher). Tokens ${…} werden aufgelöst."}', 10)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

-- ── element.iframe ───────────────────────────────────────────────────────────
INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.iframe', 'url',            '{"type":"token","label":"URL","group":"Allgemein","placeholder":"https://…"}', 10),
('element.iframe', 'heightPx',       '{"type":"number","label":"Höhe (px)","group":"Darstellung","defaultValue":400}', 20),
('element.iframe', 'allowedDomains', '{"type":"json","label":"Erlaubte Domains","group":"Sicherheit","helpText":"Array, z.B. [\"example.com\"]. Leer = alle http(s) erlaubt."}', 30),
('element.iframe', 'allowScripts',   '{"type":"boolean","label":"Skripte erlauben","group":"Sicherheit","defaultValue":false,"advanced":true}', 40),
('element.iframe', 'allowSameOrigin','{"type":"boolean","label":"Same-Origin erlauben","group":"Sicherheit","defaultValue":false,"advanced":true}', 50),
('element.iframe', 'allowForms',     '{"type":"boolean","label":"Formulare erlauben","group":"Sicherheit","defaultValue":false,"advanced":true}', 60),
('element.iframe', 'allowPopups',    '{"type":"boolean","label":"Popups erlauben","group":"Sicherheit","defaultValue":false,"advanced":true}', 70)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

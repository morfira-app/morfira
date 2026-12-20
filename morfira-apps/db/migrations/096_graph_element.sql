-- Migration 096: new `graph` element (B4) — draws a node/edge graph (force-directed,
-- pure layout) as SVG. The data comes as ONE data row `{ nodes, edges }` from the data source
-- (e.g. Core's /notes/graph); field names are configurable. Read-only.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.graph', 'title',      '{"type":"text","label":"Titel","group":"Allgemein","helpText":"Kopfzeile über dem Graphen (Token erlaubt)."}', 10),
('element.graph', 'nodesField', '{"type":"text","label":"Knoten-Feld","group":"Daten","advanced":true,"defaultValue":"nodes","helpText":"Feld der ersten Datenzeile mit dem Knoten-Array (Standard nodes)."}', 20),
('element.graph', 'edgesField', '{"type":"text","label":"Kanten-Feld","group":"Daten","advanced":true,"defaultValue":"edges","helpText":"Feld der ersten Datenzeile mit dem Kanten-Array (Standard edges)."}', 30),
('element.graph', 'idField',    '{"type":"text","label":"Knoten-ID-Feld","group":"Daten","advanced":true,"defaultValue":"id","helpText":"Feldname der Knoten-ID (Standard id)."}', 40),
('element.graph', 'labelField', '{"type":"text","label":"Knoten-Label-Feld","group":"Daten","advanced":true,"defaultValue":"title","helpText":"Feldname der Knoten-Beschriftung (Standard title)."}', 50),
('element.graph', 'fromField',  '{"type":"text","label":"Kante von-Feld","group":"Daten","advanced":true,"defaultValue":"from","helpText":"Feldname des Kanten-Startknotens (Standard from)."}', 60),
('element.graph', 'toField',    '{"type":"text","label":"Kante nach-Feld","group":"Daten","advanced":true,"defaultValue":"to","helpText":"Feldname des Kanten-Zielknotens (Standard to)."}', 70)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

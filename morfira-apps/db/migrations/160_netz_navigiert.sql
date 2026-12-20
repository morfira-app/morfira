-- 160_netz_navigiert.sql
-- The graph (`graph`) navigates and places unconnected nodes beside it (ADR 0196).
--
-- Measured on the instance (2026-10-02): in the knowledge graph almost every point stuck to the edge,
-- the labels overlapped, and a click did nothing. The layout now has a pull toward the center and
-- fits the viewport; this migration offers the two new fields in the editor.
--
-- `itemUrl`: target on a click on a node (`${row.<field>}` from the node), as on the tree (mig. 159).
-- `isolatedMode`: nodes without a connection as a list under the graph (default) or in the graph.
--
-- Placement per rule 15l: `itemUrl` into the “Verhalten” (Behavior) slot (5010), `isolatedMode` into
-- the “Darstellung” (Appearance) slot (3010).

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.graph', 'itemUrl',
 '{"type":"token","label":"Beim Klick öffnen","group":"Verhalten","rank":"primary","sortOrder":5010,"placeholder":"/${app.APP_SLUG}/notizen?note_id=${row.id}","helpText":"Ziel beim Klick auf einen Punkt. ${row.<feld>} kommt aus dem Knoten; eine Adresse, die mit ? beginnt, bleibt auf der Seite. Leer = das Netz ist eine reine Darstellung."}', 5010),
('element.graph', 'isolatedMode',
 '{"type":"select","label":"Einträge ohne Verbindung","group":"Darstellung","rank":"normal","sortOrder":3010,"defaultValue":"list","options":[{"value":"list","label":"Als Liste unter dem Netz"},{"value":"inline","label":"Im Netz"}],"helpText":"Ein Punkt ohne Linie sagt im Netz nichts — als Liste bleibt er auffindbar, und das Netz zeigt nur, was zusammenhängt."}', 3010)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

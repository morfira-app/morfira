-- 300_wissensnetz_ordnen.sql
-- Element `graph`: color and filter by group, tag filter, missing nodes hollow, arrows.
-- ADR 0531.
--
-- Search, labels by available space and the layout in the web worker need no setting — they apply
-- to every network.
--
-- Placement by rule 15l: the three field names in the group “Daten” (Data) (2070–2090), depth of the group and
-- arrows in the group “Darstellung” (Appearance) (3020, 3030).

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.graph', 'groupField',
 '{"type":"text","label":"Gruppen-Feld","group":"Daten","rank":"normal","sortOrder":2070,"placeholder":"folder","helpText":"Feld des Knotens, nach dem gefärbt wird (z. B. folder). Über dem Netz steht je Gruppe ein Knopf, der sie aus- und einblendet. Leer = eine Farbe für alle."}', 2070),
('element.graph', 'tagsField',
 '{"type":"text","label":"Schlagwort-Feld","group":"Daten","rank":"normal","sortOrder":2080,"placeholder":"tags","helpText":"Feld des Knotens mit einer Liste von Schlagworten. Gesetzt, gibt es eine Auswahl, die nur Knoten mit diesem Schlagwort zeigt."}', 2080),
('element.graph', 'missingField',
 '{"type":"text","label":"Feld „fehlt noch“","group":"Daten","rank":"expert","sortOrder":2090,"placeholder":"missing","helpText":"Feld, das einen Knoten als fehlend markiert (true) — etwa ein Verweis auf eine Notiz, die es noch nicht gibt. Er wird hohl gezeichnet und öffnet nichts."}', 2090),
('element.graph', 'groupDepth',
 '{"type":"number","label":"Ebenen der Gruppe","group":"Darstellung","rank":"expert","sortOrder":3020,"defaultValue":1,"helpText":"Ist der Gruppenwert ein Pfad (Kunden/Meier/2026), bilden so viele Ebenen die Gruppe. 1 = nur die oberste (Kunden)."}', 3020),
('element.graph', 'directed',
 '{"type":"boolean","label":"Pfeile","group":"Darstellung","rank":"normal","sortOrder":3030,"defaultValue":false,"helpText":"Linien mit Pfeil vom Start- zum Zielknoten — bei Verweisen zeigt er, wer auf wen verweist."}', 3030)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

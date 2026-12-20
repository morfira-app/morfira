-- 229_notizbuch_am_arbeitsort.sql
-- Element `notebook` at the workplace (ADR 0384).
--
-- With a table the notebook shows only the pages attached to a record (otherwise a field,
-- otherwise the table) — property `data_ref` in Core (ADR-063), the same anchors as
-- `knowledge-context` (ADR 0349). New pages carry the anchor in the YAML header. A construction-site
-- notebook per job in the roofer app is thus one element with three fields.
--
-- Placement per rule 15l:
--   collection  Daten (Data)  2030 primary
--   recordKey   Daten (Data)  2040 primary
--   field       Daten (Data)  2050

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.notebook', 'collection',
 '{"type":"text","label":"Tabelle (Arbeitsort)","group":"Daten","rank":"primary","sortOrder":2030,"placeholder":"auftraege","helpText":"Gesetzt, wird das Notizbuch zum Notizbuch eines Datensatzes: Es zeigt nur Seiten, die an diesem Datensatz (sonst am Feld, sonst an der Tabelle) hängen, und neue Seiten bekommen den Anker. Fest eingetragen, kein Token — eine Tabelle einer anderen App mit deren Schema davor (stammdaten.kunden). Leer = Notizbuch nach Ordnern."}', 2030),
('element.notebook', 'recordKey',
 '{"type":"token","label":"Datensatz-Schlüssel","group":"Daten","rank":"primary","sortOrder":2040,"placeholder":"${params.nr}","helpText":"Token für den Datensatz, an dem gerade gearbeitet wird, z. B. ${params.nr}. Leer oder nicht auflösbar → die Seiten zur Tabelle."}', 2040),
('element.notebook', 'field',
 '{"type":"text","label":"Feld","group":"Daten","rank":"normal","sortOrder":2050,"helpText":"Optional: ein Feld der Tabelle (z. B. dachart) — ohne Datensatz zeigt das Notizbuch die Seiten zu diesem Feld."}', 2050)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

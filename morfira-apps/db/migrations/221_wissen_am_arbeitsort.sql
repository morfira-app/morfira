-- 221_wissen_am_arbeitsort.sql
-- Element `knowledge-context` — Knowledge at the workplace (ADR 0349, Knowledge expansion M4; Core ADR-063).
--
-- A roofer did not see, at the job, what is noted about this customer or this kind of roof: the
-- knowledge lay in the Knowledge app, i.e. where nobody is at that moment. The element shows in **every** app
-- the notes attached to a table, a field or a record (property `data_ref`
-- in Core), and creates new ones with the anchor. It reads via the same app variables as the
-- user assistant (WISSEN_CONNECTOR, WISSEN_COLLECTION, ADR 0159).
--
-- Placement per rule 15l:
--   title        Inhalt (Content)     1010
--   collection   Daten (Data)         2010 primary
--   recordKey    Daten (Data)         2020 primary
--   field        Daten (Data)         2030
--   allowCreate  Verhalten (Behavior) 5010
--   notePage     Verhalten (Behavior) 5020 expert

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.knowledge-context', 'title',
 '{"type":"token","label":"Titel","group":"Inhalt","rank":"normal","sortOrder":1010,"localizable":true,"helpText":"Kopfzeile über der Liste. Leer = „Wissen dazu“."}', 1010),
('element.knowledge-context', 'collection',
 '{"type":"text","label":"Tabelle","group":"Daten","rank":"primary","sortOrder":2010,"helpText":"Die Tabelle, um deren Wissen es geht (z. B. auftraege). Gezeigt werden die Notizen, die an ihr, an einem ihrer Felder oder am gewählten Datensatz hängen. Eine Tabelle einer anderen App mit deren Schema davor (stammdaten.kunden)."}', 2010),
('element.knowledge-context', 'recordKey',
 '{"type":"token","label":"Datensatz-Schlüssel","group":"Daten","rank":"primary","sortOrder":2020,"placeholder":"${params.id}","helpText":"Token für den Datensatz, an dem gerade gearbeitet wird — dann stehen seine Notizen zuerst, und „Notiz anlegen“ hängt die neue an ihn. Leer → erste Zeile der Datenquelle, sonst nur das Wissen zur Tabelle."}', 2020),
('element.knowledge-context', 'field',
 '{"type":"text","label":"Feld","group":"Daten","rank":"normal","sortOrder":2030,"helpText":"Optional: ein Feld der Tabelle (z. B. dachart). Notizen zu diesem Feld stehen vor den übrigen, und eine neue Notiz ohne Datensatz hängt an ihm."}', 2030),
('element.knowledge-context', 'allowCreate',
 '{"type":"boolean","label":"Notiz anlegen erlauben","group":"Verhalten","rank":"normal","sortOrder":5010,"defaultValue":true,"helpText":"Knopf „Notiz anlegen“: legt eine Notiz mit Anker an und öffnet sie in der Wissen-App. Ob jemand schreiben darf, entscheidet autarKI Core."}', 5010),
('element.knowledge-context', 'notePage',
 '{"type":"text","label":"Seite der Notiz","group":"Verhalten","rank":"expert","sortOrder":5020,"defaultValue":"/wissen/notizen","helpText":"Wohin „In Wissen öffnen“ führt; die Notiz kommt als ?note_id= dazu. Vorgabe: die Notizen-Seite der App „Wissen“."}', 5020)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

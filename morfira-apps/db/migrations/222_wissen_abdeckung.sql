-- 222_wissen_abdeckung.sql
-- Element `knowledge-coverage` — Knowledge per table and anchors without a target (ADR 0350, Knowledge expansion
-- M4b; Core ADR-063).
--
-- Since M4 notes attach to tables, fields and records (property `data_ref` in Core). Where
-- knowledge is missing, and which anchor points to a table that no longer exists, nobody could
-- see: Core knows the anchors, Apps knows the tables. The element puts both side by side. It
-- reads via the same app variables as the user assistant (WISSEN_CONNECTOR, WISSEN_COLLECTION,
-- ADR 0159).
--
-- Placement per rule 15l:
--   title        Inhalt (Content)     1010
--   notePage     Verhalten (Behavior) 5020 expert

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.knowledge-coverage', 'title',
 '{"type":"token","label":"Titel","group":"Inhalt","rank":"normal","sortOrder":1010,"localizable":true,"helpText":"Kopfzeile über der Übersicht. Leer = „Wissen in den Apps“."}', 1010),
('element.knowledge-coverage', 'notePage',
 '{"type":"token","label":"Seite der Notiz","group":"Verhalten","rank":"expert","sortOrder":5020,"defaultValue":"/wissen/notizen","helpText":"Wohin ein Klick auf eine Notiz mit totem Anker führt; die Notiz kommt als ?note_id= dazu, Tokens wie ${app.APP_SLUG} werden aufgelöst. Vorgabe: die Notizen-Seite der App „Wissen“."}', 5020)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

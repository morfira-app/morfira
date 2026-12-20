-- 223_wissen_interview.sql
-- Element `knowledge-interview` — the AI asks, the human answers (ADR 0351, Knowledge expansion M8,
-- K15).
--
-- Company knowledge stays unwritten because documenting is an activity of its own and unrewarded. The
-- element reverses the initiative: a profiler without a model reads the data of a table and reports
-- anomalies (gaps, clusters, abbreviations, outliers); for each finding the AI formulates exactly one question
-- (spike V8). Every answer becomes a note in the person's own words, anchored to a field or table
-- (ADR 0349). It reads via the same app variables as the user assistant.
--
-- Placement per rule 15l:
--   title        Inhalt (Content)     1010
--   collection   Daten (Data)         2010 primary
--   app          Daten (Data)         2020
--   aiModel      Verhalten (Behavior) 5010 expert
--   notePage     Verhalten (Behavior) 5020 expert
-- Plus on the coverage element (ADR 0350): interviewPage  Verhalten (Behavior)  5030 expert
-- And on the note editor (M8b): proposeActionId  Verhalten (Behavior)  5030 expert

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.knowledge-interview', 'title',
 '{"type":"token","label":"Titel","group":"Inhalt","rank":"normal","sortOrder":1010,"localizable":true,"helpText":"Kopfzeile über dem Interview. Leer = „Interview“."}', 1010),
('element.knowledge-interview', 'collection',
 '{"type":"token","label":"Tabelle","group":"Daten","rank":"primary","sortOrder":2010,"placeholder":"${params.table}","helpText":"Die Tabelle, über die gefragt wird (z. B. auftraege). Leer = die Person wählt unter allen Tabellen, die sie sehen darf. Eine feste Tabelle lässt nur Fragen zu ihr zu."}', 2010),
('element.knowledge-interview', 'app',
 '{"type":"token","label":"App der Tabelle","group":"Daten","rank":"normal","sortOrder":2020,"placeholder":"${params.app}","helpText":"Kürzel der App, der die Tabelle gehört. Leer = diese App."}', 2020),
('element.knowledge-interview', 'aiModel',
 '{"type":"core-model","label":"Modell der Fragen","group":"Verhalten","rank":"expert","sortOrder":5010,"helpText":"Leer = Standardmodell der Funktion „Erzeugen“. Tokens erlaubt; eingesetzt wird am Server. Die Fragen hängen vor allem an den Befunden, nicht am Modell — ein kleines genügt."}', 5010),
('element.knowledge-interview', 'notePage',
 '{"type":"token","label":"Seite der Notiz","group":"Verhalten","rank":"expert","sortOrder":5020,"defaultValue":"/wissen/notizen","helpText":"Wohin „In Wissen öffnen“ nach dem Festhalten führt; die Notiz kommt als ?note_id= dazu. Tokens wie ${app.APP_SLUG} werden aufgelöst."}', 5020),
('element.note-editor', 'proposeActionId',
 '{"type":"action","label":"Vorschlags-Aktion","group":"Verhalten","rank":"expert","sortOrder":5030,"helpText":"Aktion, die einen Änderungsvorschlag an Core gibt (POST /api/v1/notes/{id}/proposals). Gesetzt, bietet die KI-Hilfe „Vervollständigen …“: Die KI stellt die Fragen, die die Notiz offenlässt, die Antworten werden ein Vorschlag. Sie bekommt id, body_md, base_version und reason."}', 5030),
('element.knowledge-coverage', 'interviewPage',
 '{"type":"token","label":"Seite des Interviews","group":"Verhalten","rank":"expert","sortOrder":5030,"helpText":"Seite mit einem Interview-Element. Gesetzt, führt je Tabelle „Interview führen“ dorthin, mit ?app= und ?table=. Leer = kein Link."}', 5030)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

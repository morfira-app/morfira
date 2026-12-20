-- 228_notizbuch_element.sql
-- Element `notebook` — the notebook (ADR 0380).
--
-- The notes page of the “Wissen” (Knowledge) app consisted of 26 elements and ten actions, coupled only via
-- `?note_id=`. The notebook is **one** element: sections → pages → page → sidebar, via
-- the facade `/api/apps/:appId/knowledge/notebook` (app variables WISSEN_CONNECTOR and
-- WISSEN_COLLECTION as with the user assistant, ADR 0159). `readOnly` is not a build field: the
-- page load sets it on a read-only page (ADR 0335).
--
-- Placement per rule 15l:
--   emptyText       Inhalt (Content)      1010
--   scope           Daten (Data)          2010 primary
--   visibility      Daten (Data)          2020
--   panels          Darstellung (Appearance) 3010
--   allowCreate     Verhalten (Behavior)  5010
--   noteParam       Verhalten (Behavior)  5020 expert
--   saveDebounceMs  Ausgabe (Output)      6020 expert

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.notebook', 'emptyText',
 '{"type":"text","label":"Text, wenn keine Seite offen ist","group":"Inhalt","rank":"normal","sortOrder":1010,"localizable":true,"placeholder":"Links eine Seite wählen oder eine neue anlegen.","helpText":"Steht an Stelle der Seite, solange keine gewählt ist."}', 1010),
('element.notebook', 'scope',
 '{"type":"text","label":"Bereich (Ordner)","group":"Daten","rank":"primary","sortOrder":2010,"placeholder":"Kunden","helpText":"Begrenzt das Notizbuch auf einen Ordner des Wissens und alles darunter, z. B. Kunden. Pfade im Notizbuch gelten dann relativ dazu, und es liest und schreibt nur dort — auch am Server. Leer = das ganze Wissen der App."}', 2010),
('element.notebook', 'visibility',
 '{"type":"select","label":"Sichtbarkeit","group":"Daten","rank":"normal","sortOrder":2020,"defaultValue":"","options":[{"label":"Auswahl im Notizbuch","value":""},{"label":"Nur meine privaten","value":"private"},{"label":"Nur gemeinsame","value":"shared"}],"helpText":"Fest eingestellt verschwindet die Auswahl im Notizbuch. Ein Notizbuch „Nur meine privaten“ legt neue Seiten privat an."}', 2020),
('element.notebook', 'panels',
 '{"type":"text","label":"Reiter der Seitenleiste","group":"Darstellung","rank":"normal","sortOrder":3010,"placeholder":"backlinks,revisions,proposals,related,mentions","helpText":"Welche Reiter neben der Seite stehen, kommagetrennt: backlinks (Verweise), revisions (Versionen), proposals (Vorschläge), related (Verwandt), mentions (Erwähnt). Leer = alle."}', 3010),
('element.notebook', 'allowCreate',
 '{"type":"boolean","label":"Anlegen erlauben","group":"Verhalten","rank":"normal","sortOrder":5010,"defaultValue":true,"helpText":"Knöpfe „+ Seite“ und „+ Abschnitt“. Ob jemand schreiben darf, entscheidet Morfira Core; auf einer Seite nur zum Lesen ist das Notizbuch ohnehin nur zum Lesen."}', 5010),
('element.notebook', 'noteParam',
 '{"type":"text","label":"Adress-Parameter der Seite","group":"Verhalten","rank":"expert","sortOrder":5020,"defaultValue":"note","helpText":"Unter diesem Namen steht die offene Seite in der Adresse (?note=…) — für Zurück, Lesezeichen und Verweise von anderen Seiten. Zwei Notizbücher auf einer Seite brauchen verschiedene Namen."}', 5020),
('element.notebook', 'saveDebounceMs',
 '{"type":"number","label":"Speichern nach (ms)","group":"Ausgabe","rank":"expert","sortOrder":6020,"defaultValue":1500,"helpText":"Wartezeit nach dem letzten Tastendruck, bevor gespeichert wird. 0 = nur über Strg+S."}', 6020)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

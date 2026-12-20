-- 161_eingabe_erfolg_leere.sql
-- Input, success, emptiness: the fields of the building blocks from ADR 0197 in the editor.
--
-- Measured on the instance (2026-10-02): Enter did nothing in search and quick capture, the field
-- stayed filled after “Anhängen” (append), after “Anlegen” (create) one was left facing the empty
-- editor, and empty elements showed users the build hint “Die Datenquelle wurde abgefragt …”
-- (the data source was queried).
--
-- Placement per rule 15l:
--   input.submitRef        Verhalten (Behavior) 5040 (after debounceMs)
--   button.clearRefs       Ausgabe (Output)     6020 (after reloadRefs, mig. 158)
--   button.successUrl      Ausgabe (Output)     6030
--   tree.emptyText         Inhalt (Content)     1010 (the tree had nothing yet in the “Inhalt” slot)
--   note-editor.emptyText  Inhalt (Content)     1010
-- The fields on row actions of the table (`clearRefs`/`successUrl`) live in the action's JSON,
-- like `reloadRefs`; there is no config_schema row of their own.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.input', 'submitRef',
 '{"type":"text","label":"Enter löst aus","group":"Verhalten","rank":"normal","sortOrder":5040,"placeholder":"suchen_knopf","helpText":"Name eines Knopfs auf derselben Seite. Enter im Feld wirkt dann wie ein Klick darauf — wer etwas eintippt, greift nicht erst zur Maus."}', 5040),
('element.button', 'clearRefs',
 '{"type":"text","label":"Danach leeren","group":"Ausgabe","rank":"normal","sortOrder":6020,"dependsOn":{"field":"action.type","value":"run_action"},"placeholder":"erfassung","helpText":"Nach erfolgreichem Lauf diese Eingabefelder leeren — Namen durch Komma getrennt. Sonst bleibt der Text stehen, und ein zweiter Klick schickt ihn noch einmal."}', 6020),
('element.button', 'successUrl',
 '{"type":"token","label":"Danach öffnen","group":"Ausgabe","rank":"normal","sortOrder":6030,"dependsOn":{"field":"action.type","value":"run_action"},"placeholder":"?note_id=${result.notiz.body.id}","helpText":"Ziel nach erfolgreichem Lauf. ${result.<variable>.<pfad>} liest aus dem Ergebnis des Ablaufs (z. B. die Kennung des eben Angelegten), andere Tokens aus der Seite. Fehlt ein Teil, wird nicht gesprungen."}', 6030),
('element.tree', 'emptyText',
 '{"type":"text","label":"Text, wenn leer","group":"Inhalt","rank":"normal","sortOrder":1010,"placeholder":"Noch keine Notizen — oben eine anlegen.","helpText":"Steht da, wenn die Datenquelle nichts liefert. Ohne Angabe sieht man den allgemeinen Hinweis der Plattform."}', 1010),
('element.note-editor', 'emptyText',
 '{"type":"text","label":"Text, wenn nichts gewählt ist","group":"Inhalt","rank":"normal","sortOrder":1010,"placeholder":"Links eine Notiz wählen oder eine neue anlegen.","helpText":"Steht an Stelle des Editors, solange die Datenquelle keinen Datensatz liefert — etwa bevor eine Notiz gewählt ist."}', 1010)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

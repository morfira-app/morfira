-- 218_notiz_editor_leiste.sql
-- Formatting bar and section suggestions in the note editor (ADR 0339, Knowledge expansion M12).
--
-- The editor presupposed knowledge of Markdown: `## ` for a heading, `- [ ] ` for a
-- task. The bar writes the same characters on click. And `[[Title#` suggested nothing,
-- although Core knows the headings of every note — now the note list delivers them.
--
-- Placement per rule 15l:
--   note-editor.linkHeadingsField  Daten (Data)         2120 (after privateValue)
--   note-editor.toolbar            Darstellung (Appearance)  3030 (after height)

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.note-editor', 'linkHeadingsField',
 '{"type":"text","label":"Überschriften-Feld","group":"Daten","rank":"expert","sortOrder":2120,"placeholder":"headings","helpText":"Feld der Zeilen aus „Titel aus Element“ mit den Überschriften einer Notiz (Liste). Daraus schlägt [[Titel# die Abschnitte vor; [[# die Abschnitte der offenen Notiz. Ohne Angabe „headings“."}', 2120),
('element.note-editor', 'toolbar',
 '{"type":"boolean","label":"Formatierungsleiste","group":"Darstellung","rank":"normal","sortOrder":3030,"defaultValue":true,"helpText":"Knöpfe für Überschrift, Fett, Listen, Aufgaben, Verweis und Tabelle über dem Text. Sie schreiben dieselben Markdown-Zeichen, die man sonst tippt; Strg+B und Strg+I gehen auch. Im Nur-Lesen-Modus ausgeblendet."}', 3030)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

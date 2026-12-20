-- 297_notizbuch_editor.sql
-- Element `notebook` and `note-editor`: help texts after the editor was extended (ADR 0520, 0521).
--
-- No new fields — the sidebar knows two more tabs (`outline` = outline, `comments` =
-- comments), the AI help five more actions, and images now also appear in the text while writing.
-- Group, rank and number sequence (rule 15l) stay as they were.

BEGIN;

UPDATE app.config_schema SET definition = '{"rank":"normal","type":"text","group":"Darstellung","label":"Reiter der Seitenleiste","helpText":"Welche Reiter neben der Seite stehen, kommagetrennt: outline (Gliederung), backlinks (Verweise), comments (Kommentare), revisions (Versionen), proposals (Vorschläge), related (Verwandt), mentions (Erwähnt). Leer = alle.","sortOrder":3010,"placeholder":"outline,backlinks,comments,revisions,proposals,related,mentions"}'::jsonb
 WHERE scope = 'element.notebook' AND field_key = 'panels';

UPDATE app.config_schema SET definition = '{"rank":"normal","type":"boolean","group":"Verhalten","label":"KI-Hilfe im Text","helpText":"Knopf „✨ KI“ in der Leiste über dem Text: glätten, gliedern, kürzen, in Schritte, „Was fehlt?“, aus Stichpunkten Text, als Tabelle, übersetzen, weiterschreiben, freier Auftrag und „Vervollständigen …“ (als Vorschlag). Ergebnis immer als Vergleich zum Übernehmen. Nicht auf einer Seite nur zum Lesen.","sortOrder":5030,"defaultValue":false}'::jsonb
 WHERE scope = 'element.notebook' AND field_key = 'aiAssist';

UPDATE app.config_schema SET definition = '{"rank":"expert","type":"text","group":"Verhalten","label":"Connector für Anhänge","helpText":"Name des HTTP-Connectors zu Morfira Core (meist derselbe wie WISSEN_CONNECTOR). Gesetzt, lassen sich Bilder und Dateien an eine Seite hängen — per Knopf, Ablegen oder Einfügen; Bilder stehen beim Schreiben und Lesen im Text und lassen sich in der Breite ziehen. Leer = keine Anhänge.","sortOrder":5040,"placeholder":"core-notes"}'::jsonb
 WHERE scope = 'element.notebook' AND field_key = 'attachmentConnector';

UPDATE app.config_schema SET definition = '{"rank":"normal","type":"boolean","group":"Verhalten","label":"KI-Hilfe","helpText":"Knopf „KI“ über dem Text: glätten, gliedern, kürzen, in Schritte umwandeln, „Was fehlt?“, aus Stichpunkten Text, als Tabelle, übersetzen, weiterschreiben, freier Auftrag — an der Markierung oder der ganzen Notiz. Das Ergebnis erscheint als Vergleich und wird erst mit „Übernehmen“ eingesetzt. Braucht eine Speicher-Aktion; im Nur-Lesen-Modus ausgeblendet. Kontingent und Datenschutz der KI gelten wie überall.","sortOrder":5010,"defaultValue":false}'::jsonb
 WHERE scope = 'element.note-editor' AND field_key = 'aiAssist';

COMMIT;

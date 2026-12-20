-- Migration 103: new element `note-editor` — Markdown workspace with live preview,
-- [[ completion and debounced saving.
-- The element is deliberately NOT wired to Core's note API: it reads its text from
-- the configured data source and writes back via a configured action (rule 15).
-- Automatic saving is only viable since Core re-embeds only changed sections.
BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.note-editor', 'valueField', '{"type":"text","label":"Textfeld","group":"Daten","helpText":"Spalte der Datenquelle mit dem Markdown-Text (Standard: body_md). Der Wert reist unter diesem Namen auch als param an die Speicher-Aktion."}', 10),
('element.note-editor', 'idField', '{"type":"text","label":"Id-Feld","group":"Daten","helpText":"Spalte mit der Datensatz-Id; reist als param `id` an die Speicher-Aktion (Standard: id)."}', 20),
('element.note-editor', 'versionField', '{"type":"text","label":"Versions-Feld","group":"Daten","advanced":true,"helpText":"Spalte mit dem Versionsstand; reist als param `base_version` mit. Speichert jemand anderes zwischenzeitlich, meldet der Server einen Konflikt statt still zu ueberschreiben."}', 30),
('element.note-editor', 'saveActionId', '{"type":"action","label":"Speicher-Aktion","group":"Verhalten","helpText":"Aktion, die den Text schreibt. Ohne Aktion ist der Editor eine reine Ansicht."}', 40),
('element.note-editor', 'saveDebounceMs', '{"type":"number","label":"Automatisch speichern nach (ms)","group":"Verhalten","helpText":"Wartezeit nach dem letzten Tastendruck (Standard 2000). 0 = nur ueber den Knopf bzw. Strg+S."}', 50),
('element.note-editor', 'preview', '{"type":"boolean","label":"Live-Vorschau","group":"Darstellung","helpText":"Zeigt den gerenderten Text neben dem Editor."}', 60),
('element.note-editor', 'height', '{"type":"text","label":"Hoehe","group":"Darstellung","helpText":"CSS-Hoehe des Editors, z. B. 400px oder 60vh."}', 70),
('element.note-editor', 'linkTitles', '{"type":"text","label":"Titel fuer [[-Vorschlaege","group":"Verweise","advanced":true,"helpText":"Kommagetrennte Titel; Token erlaubt. Fuer eine dynamische Liste stattdessen ein Element referenzieren."}', 80),
('element.note-editor', 'linkTitlesRef', '{"type":"text","label":"Titel aus Element","group":"Verweise","advanced":true,"helpText":"ref_name eines Elements (z. B. der Notizliste), dessen Zeilen die Titel fuer die [[-Vervollstaendigung liefern."}', 90),
('element.note-editor', 'linkTitleField', '{"type":"text","label":"Titel-Spalte","group":"Verweise","advanced":true,"helpText":"Feld der Zeilen aus `Titel aus Element`, das den Titel enthaelt (Standard: title)."}', 100)
ON CONFLICT (scope, field_key) DO NOTHING;

COMMIT;

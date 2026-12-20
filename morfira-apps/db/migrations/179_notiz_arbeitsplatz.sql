-- 179_notiz_arbeitsplatz.sql
-- The note editor as a workplace and a comparison from an answer (ADR 0225).
--
-- From the visual check of the Knowledge app (2026-10-04): above the open note there was neither its
-- title nor its folder nor whether it is private; links in the preview were bold text without a
-- target; an earlier version could only be restored blind.
--
-- Placement per rule 15l:
--   note-editor.titleField    Daten (Data)    2080
--   note-editor.metaFields    Daten (Data)    2090
--   note-editor.privateField  Daten (Data)    2100
--   note-editor.privateValue  Daten (Data)    2110
--   note-editor.linkUrl       Ausgabe (Output)  6030 (after saveDebounceMs)
--   diff.beforeField          Daten (Data)    2070
--   diff.afterField           Daten (Data)    2080

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.note-editor', 'titleField',
 '{"type":"text","label":"Titel-Spalte","group":"Daten","rank":"normal","sortOrder":2080,"placeholder":"title","helpText":"Spalte der Datenquelle, deren Wert als Titel über dem Editor steht — so sieht man, welche Notiz offen ist."}', 2080),
('element.note-editor', 'metaFields',
 '{"type":"text","label":"Weitere Angaben","group":"Daten","rank":"expert","sortOrder":2090,"placeholder":"folder","helpText":"Spalten, deren Werte gedämpft neben dem Titel stehen (Namen durch Komma getrennt), etwa der Ordner."}', 2090),
('element.note-editor', 'privateField',
 '{"type":"text","label":"Sichtbarkeits-Spalte","group":"Daten","rank":"expert","sortOrder":2100,"placeholder":"visibility","helpText":"Hat diese Spalte den Wert aus „Wert für privat“, zeigt der Kopf „Nur für mich“."}', 2100),
('element.note-editor', 'privateValue',
 '{"type":"text","label":"Wert für privat","group":"Daten","rank":"expert","sortOrder":2110,"placeholder":"private","helpText":"Ohne Angabe gilt „private“."}', 2110),
('element.note-editor', 'linkUrl',
 '{"type":"token","label":"Verweis öffnet","group":"Ausgabe","rank":"normal","sortOrder":6030,"placeholder":"?note_id=${row.id}","helpText":"Ziel eines [[Verweises]] in der Vorschau. ${row.<spalte>} liest aus der Zeile des Bestands mit diesem Titel (Element unter „Titel aus Element“). Gibt es keine Notiz mit dem Titel, ist der Verweis gestrichelt."}', 6030),
('element.diff', 'beforeField',
 '{"type":"text","label":"Alter Wert (Spalte)","group":"Daten","rank":"expert","sortOrder":2070,"placeholder":"body_md","helpText":"Spalte der eigenen Datenquelle (erste Zeile) für die linke Seite — statt einer Referenz auf ein anderes Element."}', 2070),
('element.diff', 'afterField',
 '{"type":"text","label":"Neuer Wert (Spalte)","group":"Daten","rank":"expert","sortOrder":2080,"placeholder":"current_body_md","helpText":"Spalte der eigenen Datenquelle (erste Zeile) für die rechte Seite."}', 2080)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

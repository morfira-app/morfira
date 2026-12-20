-- 149_zellformate_und_titel.sql
-- Cell formats that turn a database value into a statement — and headings that actually exist.
--
-- Occasion (appearance review): **0 of 120 columns** of the Core Console
-- carried a format. This showed up as ISO timestamps with microseconds across two lines,
-- as `duration_ms: 12394` and as full UUIDs that fill a column without saying anything.
-- The catalog knew nothing for this: `money` and `datetime`, but no number, no duration, no
-- relative time.
--
-- In addition `title` on table and chart. The field was in eight configurations of the bundle and
-- was **never rendered** — whoever wanted a heading put a `markdown` element next to it:
-- one more element in the layout, one more line of height, one more reference that can
-- slip when reordering.
--
-- Classification per rule 15l: `title` into the slot “Inhalt” (content), at the start. The label is “Titel” (title)
-- as with the sixteen other elements that carry the field — the Duden guard from ADR 0082
-- insists on it, and rightly so: “Überschrift” (heading) here and “Titel” there would be exactly the inconsistency
-- that this canon eliminated. It is the first thing that

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.table', 'title',
 '{"type":"text","label":"Titel","group":"Inhalt","rank":"normal","sortOrder":1005,"helpText":"Steht über der Tabelle. Erspart ein eigenes Text-Element daneben — das kostet eine Layout-Zeile und kann beim Umsortieren verrutschen."}', 1005),
('element.chart', 'title',
 '{"type":"text","label":"Titel","group":"Inhalt","rank":"normal","sortOrder":1005,"helpText":"Steht über dem Diagramm. Erspart ein eigenes Text-Element daneben."}', 1005)
ON CONFLICT (scope, field_key) DO UPDATE SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

COMMIT;

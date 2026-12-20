-- 227_fokus_nach_aktion.sql
-- “Danach Fokus auf” (afterward focus on) on the button (ADR 0372).
--
-- Whoever captures serially — on the “Bücher” (books) page scanning one book after another — had to click back into the
-- first field after every save: after an action nobody could set the cursor.
-- `focusRef` names the element the cursor jumps to after a successful run; sibling of
-- `clearRefs` (mig. 161) in the Output slot.
--
-- Placement per rule 15l: Danach leeren (afterward clear) 6020 → Danach Fokus auf (afterward focus on) 6030 → Danach öffnen (afterward open) 6040
-- (previously 6030). The row actions of the table carry the field like `clearRefs` in the action's JSON.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.button', 'focusRef',
 '{"type":"text","label":"Danach Fokus auf","group":"Ausgabe","rank":"normal","sortOrder":6030,"dependsOn":{"field":"action.type","value":"run_action"},"placeholder":"isbn_scan","helpText":"Nach erfolgreichem Lauf steht der Cursor in diesem Element — Name eines Elements auf derselben Seite, meist das erste Eingabefeld. So lässt sich eins nach dem anderen erfassen, ohne zur Maus zu greifen. Wird zuletzt ausgeführt, also nach »Danach leeren«."}', 6030)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

UPDATE app.config_schema
   SET definition = definition || '{"sortOrder":6040}'::jsonb, sort_order = 6040
 WHERE scope = 'element.button' AND field_key = 'successUrl';

COMMIT;

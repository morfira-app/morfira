-- 224_container_faecher_editor.sql
-- Container children are maintained in the editor via cards instead of as JSON with identifiers (ADR 0362).
--
-- Five types carry element identifiers as children: container/form/dialog in `children`, tabs in
-- `tabs[].children`, wizard in `steps[].children`. All five fields were `type: json` — whoever filled a
-- tab typed `[{"label":"Übersicht","children":[19964]}]` with identifiers that one learned only from
-- the element header. Now the editor shows, per slot, a card with the elements as tiles.
--
-- The stored format stays unchanged; the help text still names it, because the
-- admin assistant learns it via the help and writes via `update_element`.

BEGIN;

UPDATE app.config_schema
   SET definition = definition
       || '{"type":"container-slots","helpText":"Reiter mit ihren Elementen. Im Editor über die Karten pflegen oder Elemente auf der Leinwand in einen Reiter ziehen. Gespeichert als [{\"label\":\"Übersicht\",\"children\":[12,13]}] — children sind Element-IDs, in Anzeigereihenfolge."}'::jsonb
 WHERE scope = 'element.tabs' AND field_key = 'tabs';

UPDATE app.config_schema
   SET definition = definition
       || '{"type":"container-slots","helpText":"Schritte mit ihren Elementen. Im Editor über die Karten pflegen oder Elemente auf der Leinwand in einen Schritt ziehen. Gespeichert als [{\"label\":\"Identität\",\"children\":[3,4]}] — children sind Element-IDs, in Anzeigereihenfolge."}'::jsonb
 WHERE scope = 'element.wizard' AND field_key = 'steps';

UPDATE app.config_schema
   SET definition = definition
       || '{"type":"container-children","label":"Kind-Elemente","helpText":"Elemente in diesem Container. Im Editor über die Karte pflegen oder Elemente auf der Leinwand hineinziehen. Gespeichert als Array von Element-IDs, z. B. [12, 13]."}'::jsonb
 WHERE scope = 'element.container' AND field_key = 'children';

UPDATE app.config_schema
   SET definition = definition
       || '{"type":"container-children","label":"Kind-Elemente","helpText":"Elemente im Dialog — sie stehen nicht zusätzlich im Seitenlayout. Im Editor über die Karte pflegen oder auf der Leinwand hineinziehen. Gespeichert als Array von Element-IDs, z. B. [12, 13]."}'::jsonb
 WHERE scope = 'element.dialog' AND field_key = 'children';

UPDATE app.config_schema
   SET definition = definition
       || '{"type":"container-children","label":"Kind-Elemente","helpText":"Gruppierte Eingaben — sie lösen erst beim Anwenden ein Neuladen aus. Im Editor über die Karte pflegen oder auf der Leinwand hineinziehen. Gespeichert als Array von Element-IDs, z. B. [12, 13]."}'::jsonb
 WHERE scope = 'element.form' AND field_key = 'children';

COMMIT;

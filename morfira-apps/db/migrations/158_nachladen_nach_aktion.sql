-- 158_nachladen_nach_aktion.sql
-- An action reloads what its `reloadRefs` names after a successful run (ADR 0189).
--
-- The form and the property list had long known `reloadRefs` (“Danach neu laden”, reload afterward).
-- Button and table action carried it in 42 cases of the shipped bundles, but nobody read it there:
-- after “Löschen” (delete), “Freigeben” (approve) or “Bestätigen” (confirm) the list stayed as it was.
-- Now it takes effect in `run_action`, and the editor offers it on the button (slot “Ausgabe” (Output),
-- as on the form; the table action gets the field in its own form, `action-fields.tsx`).
--
-- Also the source link of `knowledge` and `ai-chat`: it is now token-resolved. The placeholder
-- pointed to a hard-coded app address, exactly the form that, among other things, makes shortcuts
-- jump to nowhere.

BEGIN;

INSERT INTO app.config_schema (scope, field_key, definition, sort_order) VALUES
('element.button', 'reloadRefs',
 '{"type":"text","label":"Danach neu laden","group":"Ausgabe","rank":"normal","sortOrder":6010,"dependsOn":{"field":"action.type","value":"run_action"},"placeholder":"liste, details","helpText":"Nach erfolgreichem Lauf diese Elemente neu laden — Namen durch Komma getrennt. Leer lädt nichts neu."}', 6010)
ON CONFLICT (scope, field_key) DO UPDATE
  SET definition = EXCLUDED.definition, sort_order = EXCLUDED.sort_order;

UPDATE app.config_schema
   SET definition = definition
       || '{"placeholder":"/${app.APP_SLUG}/notizen?note_id=","helpText":"Adresse, an die die Notiz-Kennung angehängt wird. Tokens erlaubt — ${app.APP_SLUG} ist das Kürzel dieser App. Leer = Fundstellen werden genannt, aber nicht verlinkt."}'::jsonb
 WHERE scope IN ('element.knowledge', 'element.ai-chat') AND field_key = 'sourceLinkPrefix';

COMMIT;

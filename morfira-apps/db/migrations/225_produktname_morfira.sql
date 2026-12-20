-- 225_produktname_morfira.sql
-- The product name changes from “autarKI” to “Morfira” (DPMA filing 302026261446.9, ADR 0365).
--
-- Source text and help files follow with the code; this migration catches up the texts that
-- earlier migrations wrote into the database and that the code no longer reaches:
-- help texts in config_schema, the factory template “autarKI entdecken” (discover autarKI) (name, description,
-- bundle) and an app of the same name created from it. The instance title is changed only
-- if it still has the old default — an own title of the operator it does not touch.
--
-- The builder help (help_doc) needs no row of its own: the migration run re-imports it from the
-- files (ADR 0060). The bundle apps (Knowledge, Core console) lift their seeds with `--update`.
--
-- Only the brand spelling `autarKI` is replaced; technical identifiers in lowercase
-- (`autarkiExport`, `autarki.user`) stay as they are.

BEGIN;

UPDATE app.config_schema
   SET definition = replace(replace(replace(definition::text,
         'autarKI-Apps', 'Morfira'), 'autarKI Apps', 'Morfira'), 'autarKI', 'Morfira')::jsonb
 WHERE definition::text LIKE '%autarKI%';

UPDATE app.app_template
   SET name        = replace(name, 'autarKI', 'Morfira'),
       description = replace(replace(description, 'autarKI Apps', 'Morfira'), 'autarKI', 'Morfira'),
       bundle      = replace(replace(replace(bundle::text,
         'autarKI-Apps', 'Morfira'), 'autarKI Apps', 'Morfira'), 'autarKI', 'Morfira')::jsonb
 WHERE name LIKE '%autarKI%' OR description LIKE '%autarKI%' OR bundle::text LIKE '%autarKI%';

UPDATE app.application
   SET name = 'Morfira entdecken'
 WHERE name = 'autarKI entdecken';

UPDATE app.instance_setting
   SET value = 'Morfira', updated_at = NOW()
 WHERE key = 'branding.title' AND value IN ('autarKI Apps', 'autarKI');

COMMIT;

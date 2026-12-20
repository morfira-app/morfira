-- 301_shell_bestand_klassisch.sql
-- Existing instances keep the shell “Klassisch” (Classic); only new ones get the default (Tinted, Morfira).
-- ADR 0539.
--
-- Without the setting `ui.appearance.shell` the default of new installations applies. So that an existing
-- instance does not change color on upgrade, this migration explicitly writes `{ "stil": "klassisch" }`
-- into it — existing entries (accent, neutral row …) stay.
--
-- How “existing” is recognized (spike V3): by an existing app. No migration creates apps,
-- the built-in parts (Knowledge, Core administration) come into being only when the backend starts (ADR 0451) — on
-- a fresh installation `app.application` is still empty here. Upgrade, restore of a backup and the
-- copy of a test stack have apps. A shell that is already set is never overwritten.

BEGIN;

INSERT INTO app.instance_setting (key, value, updated_by)
SELECT 'ui.appearance', '{"shell":{"stil":"klassisch"}}', 'migration:301'
WHERE EXISTS (SELECT 1 FROM app.application)
ON CONFLICT (key) DO UPDATE
  SET value = (app.instance_setting.value::jsonb || '{"shell":{"stil":"klassisch"}}'::jsonb)::text,
      updated_by = 'migration:301',
      updated_at = NOW()
  WHERE jsonb_typeof(app.instance_setting.value::jsonb) = 'object'
    AND NOT (app.instance_setting.value::jsonb ? 'shell');

COMMIT;

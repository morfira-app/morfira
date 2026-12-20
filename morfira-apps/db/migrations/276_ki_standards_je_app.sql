-- 276 — An app chooses default models instead of a default connection (ADR 0470).
--
-- Until now an app had a default **connection** (`ai.default_connection.app.<id>`, ADR 0065). But the
-- chain resolves the model first, then the connection: if the instance's default model names a
-- connection (`@slug/…`), no call without its own model reached the app's connection (ADR 0467).
-- From now on an app chooses default **models** (`ai.app.<id>.default_model[.<function>]`) that name
-- their connection themselves.
--
-- Existing data (on the reference instance on 2026-11-16: one setting, equal to the instance default):
--   * Equal to the instance's default connection, or covered by the instance's default model with
--     `@slug` ⇒ it had no effect on calls without a model ⇒ removed without replacement.
--   * Otherwise ⇒ `ai.app.<id>.default_model = '@<slug>'` (this connection's default model) — the app
--     ends up at its connection as before. Setting it created its grant back then (ADR 0223).
-- What changes and is documented: a model name **without** a connection in an element used to go to
-- the app's default connection, now to the instance's.

BEGIN;

DO $$
DECLARE
  s record;
  ziel_app int;
  std_slug text := (SELECT value FROM app.instance_setting WHERE key = 'ai.default_connection');
  std_modell text := (SELECT value FROM app.instance_setting WHERE key = 'ai.default_model');
  ueberdeckt boolean;
BEGIN
  ueberdeckt := coalesce(left(std_modell, 1) = '@', false);
  FOR s IN SELECT key, value FROM app.instance_setting
            WHERE key LIKE 'ai.default\_connection.app.%' ESCAPE '\' LOOP
    ziel_app := nullif(substring(s.key FROM '^ai\.default_connection\.app\.([0-9]+)$'), '')::int;
    IF ziel_app IS NOT NULL
       AND coalesce(s.value, '') <> ''
       AND s.value IS DISTINCT FROM std_slug
       AND NOT ueberdeckt
       AND EXISTS (SELECT 1 FROM app.application WHERE id = ziel_app) THEN
      INSERT INTO app.instance_setting (key, value, updated_by)
        VALUES ('ai.app.' || ziel_app || '.default_model', '@' || s.value, 'migration-276')
        ON CONFLICT (key) DO NOTHING;
      RAISE NOTICE 'App %: Standardverbindung „%“ ist jetzt das Standardmodell „@%“',
        ziel_app, s.value, s.value;
    ELSE
      RAISE NOTICE 'App %: Standardverbindung „%“ wirkte nicht und entfällt', ziel_app, s.value;
    END IF;
    DELETE FROM app.instance_setting WHERE key = s.key;
  END LOOP;
END $$;

COMMIT;

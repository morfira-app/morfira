-- 275 — Only the instance creates AI connections (ADR 0469).
--
-- Until now an app could create its own LLM connections (`llm_connection.app_id`, migration 108). They
-- lay outside every overview of the instance (the list shows only `app_id IS NULL`) and outside the
-- grant check (ADR 0223: “own connections free”) — yet provider, key, data location and PII
-- protection are the operator's business. From now on every connection is global; which app uses it is
-- decided by the grant (ADR 0468).
--
-- Existing data (on the reference instance on 2026-11-16: none): every app-owned connection becomes
-- global and is fully granted to exactly its app — so afterwards it can do the same as before, other
-- apps cannot. Its key moves along: a `db:` reference pointed at the app's secret store, which a
-- global connection does not read (ADR 0064). It is copied as a global secret (same ciphertext, same
-- master key); if the name is taken there, the copy gets a suffix.
-- The app secret stays in place — it may still be used elsewhere.

BEGIN;

CREATE OR REPLACE FUNCTION app.ki_verbindungen_globalisieren() RETURNS integer
LANGUAGE plpgsql AS $$
DECLARE
  v record;
  alt text;
  neu text;
  n integer := 0;
  versuch integer;
BEGIN
  FOR v IN SELECT id, app_id, slug, secret_ref FROM app.llm_connection WHERE app_id IS NOT NULL
           ORDER BY id LOOP
    IF v.secret_ref LIKE 'db:%' THEN
      alt := substr(v.secret_ref, 4);
      IF EXISTS (SELECT 1 FROM app.application_secret WHERE app_id = v.app_id AND key = alt) THEN
        neu := alt;
        versuch := 0;
        WHILE EXISTS (SELECT 1 FROM app.application_secret WHERE app_id IS NULL AND key = neu) LOOP
          versuch := versuch + 1;
          neu := alt || '_app' || v.app_id || CASE WHEN versuch > 1 THEN '_' || versuch ELSE '' END;
        END LOOP;
        INSERT INTO app.application_secret (app_id, key, ciphertext, created_by)
          SELECT NULL, neu, ciphertext, 'migration-275'
            FROM app.application_secret WHERE app_id = v.app_id AND key = alt;
        UPDATE app.llm_connection SET secret_ref = 'db:' || neu WHERE id = v.id;
      END IF;
    END IF;
    UPDATE app.llm_connection SET app_id = NULL WHERE id = v.id;
    INSERT INTO app.application_llm_grant
        (app_id, connection_slug, llm_connection_id, model, erteilt_von)
      VALUES (v.app_id, v.slug, v.id, NULL, 'migration-275')
      ON CONFLICT (app_id, connection_slug, (coalesce(model, ''))) DO NOTHING;
    RAISE NOTICE 'KI-Verbindung „%“ (App %) ist jetzt global und für ihre App freigegeben',
      v.slug, v.app_id;
    n := n + 1;
  END LOOP;
  RETURN n;
END $$;

SELECT app.ki_verbindungen_globalisieren();

-- The latch: a connection with an app can no longer come into being — not even around the route.
ALTER TABLE app.llm_connection DROP CONSTRAINT IF EXISTS llm_connection_nur_global;
ALTER TABLE app.llm_connection
  ADD CONSTRAINT llm_connection_nur_global CHECK (app_id IS NULL);

COMMIT;

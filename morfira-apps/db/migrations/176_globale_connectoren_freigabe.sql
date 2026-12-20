-- 176 — Global connectors only after approval (ADR 0222).
--
-- A global connector (`app_id IS NULL` — database or HTTP) was usable by EVERY app until here:
-- the same gap that ADR 0217 closes for foreign schemas, at a second entrance. From now on
-- an app needs a grant — a row here, maintained in the “Datenzugriff” (Data access) tab, audited.
--
-- No break for existing data: for every global connector that an app ACTUALLY uses,
-- `app.globale_connectoren_freigeben` creates the grant and reports it (NOTICE + audit entry). The
-- migration calls it for every app; the import of a bundle (which docks onto global connectors
-- by name) and the version rollback call it for their app — one rule, one place.
-- It searches everything an app executes: data sources and configuration of the page elements,
-- fragments, actions, reports and — per `targetAppId` — workflow steps. `httpConnectorId` means
-- an HTTP connector, `connectionId`/`connectorId` a database connector.

BEGIN;

CREATE TABLE IF NOT EXISTS app.application_connector_grant (
  id                SERIAL PRIMARY KEY,
  app_id            INT NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  db_connector_id   INT REFERENCES app.application_connector(id) ON DELETE CASCADE,
  http_connector_id INT REFERENCES app.application_http_connector(id) ON DELETE CASCADE,
  erteilt_von       TEXT,
  erteilt_am        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((db_connector_id IS NULL) <> (http_connector_id IS NULL))
);
CREATE UNIQUE INDEX IF NOT EXISTS application_connector_grant_db_key
  ON app.application_connector_grant (app_id, db_connector_id) WHERE db_connector_id IS NOT NULL;
CREATE UNIQUE INDEX IF NOT EXISTS application_connector_grant_http_key
  ON app.application_connector_grant (app_id, http_connector_id) WHERE http_connector_id IS NOT NULL;

-- Create grants for the actual use of global connectors by ONE app. Returns the number of
-- newly created grants; existing ones stay as they are.
CREATE OR REPLACE FUNCTION app.globale_connectoren_freigeben(p_app_id int, p_von text) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  r record;
  angelegt int := 0;
BEGIN
  FOR r IN
    WITH docs AS (
      SELECT data_source AS doc FROM app.application_page_element
       WHERE app_id = p_app_id AND data_source IS NOT NULL
      UNION ALL SELECT config FROM app.application_page_element WHERE app_id = p_app_id AND config IS NOT NULL
      UNION ALL SELECT config FROM app.application_fragment WHERE app_id = p_app_id AND config IS NOT NULL
      UNION ALL SELECT config FROM app.application_action WHERE app_id = p_app_id AND config IS NOT NULL
      UNION ALL SELECT config FROM app.application_report WHERE app_id = p_app_id AND config IS NOT NULL
      -- Workflows belong to no app; their steps name the target app per step.
      UNION ALL
      SELECT s FROM app.workflow w, LATERAL jsonb_path_query(w.config, 'strict $.**') AS s
       WHERE jsonb_typeof(s) = 'object' AND s ? 'targetAppId' AND s->>'targetAppId' = p_app_id::text
    ),
    verweise AS (
      SELECT DISTINCT 'http' AS art, (v #>> '{}')::int AS connector_id
        FROM docs d, LATERAL jsonb_path_query(d.doc, 'strict $.**.httpConnectorId') AS v
       WHERE (v #>> '{}') ~ '^[0-9]+$'
      UNION
      SELECT DISTINCT 'db', (v #>> '{}')::int
        FROM docs d,
             LATERAL (SELECT jsonb_path_query(d.doc, 'strict $.**.connectionId')
                      UNION ALL SELECT jsonb_path_query(d.doc, 'strict $.**.connectorId')) AS t(v)
       WHERE (v #>> '{}') ~ '^[0-9]+$'
    )
    SELECT v.art, v.connector_id, coalesce(h.name, c.name) AS name
      FROM verweise v
      LEFT JOIN app.application_http_connector h
             ON v.art = 'http' AND h.id = v.connector_id AND h.app_id IS NULL
      LEFT JOIN app.application_connector c
             ON v.art = 'db' AND c.id = v.connector_id AND c.app_id IS NULL
     WHERE h.id IS NOT NULL OR c.id IS NOT NULL
  LOOP
    IF r.art = 'http' THEN
      INSERT INTO app.application_connector_grant (app_id, http_connector_id, erteilt_von)
      VALUES (p_app_id, r.connector_id, p_von) ON CONFLICT DO NOTHING;
    ELSE
      INSERT INTO app.application_connector_grant (app_id, db_connector_id, erteilt_von)
      VALUES (p_app_id, r.connector_id, p_von) ON CONFLICT DO NOTHING;
    END IF;
    IF FOUND THEN
      angelegt := angelegt + 1;
      INSERT INTO app.audit_log (app_id, username, action, object_type, object_id, after)
      VALUES (p_app_id, p_von, 'grant', 'connector_grant', r.connector_id::text,
              jsonb_build_object('art', r.art, 'name', r.name, 'grund', 'Nutzung im Bestand'));
      RAISE NOTICE 'Freigabe angelegt: App #% darf den globalen %-Connector „%" (#%) nutzen',
        p_app_id, CASE r.art WHEN 'http' THEN 'HTTP' ELSE 'Datenbank' END, r.name, r.connector_id;
    END IF;
  END LOOP;
  RETURN angelegt;
END $$;

DO $$
DECLARE a record; summe int := 0;
BEGIN
  FOR a IN SELECT id FROM app.application ORDER BY id LOOP
    summe := summe + app.globale_connectoren_freigeben(a.id, 'migration-176');
  END LOOP;
  RAISE NOTICE 'Globale Connectoren: % Freigabe(n) für die Nutzung im Bestand angelegt', summe;
END $$;

COMMIT;

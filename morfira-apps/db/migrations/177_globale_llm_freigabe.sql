-- 177 — Global AI connections only after approval, the default AI stays free (ADR 0223).
--
-- A global LLM connection (`llm_connection.app_id IS NULL`, plus the implicit connection `env`
-- from the process environment) was usable by EVERY app with EVERY model until here — the same open
-- entrance that ADR 0222 closes for global connectors. From now on:
--   * The default AI of the instance stays free: every instance-wide default model
--     (`ai.default_model`, `ai.default_model.<function>`) and — as long as `ai.default_model` is
--     missing — the own default model of the default connection (`ai.default_connection`). It is
--     still limited via the AI quota (ADR 0181).
--   * Every further model of a global connection — also another model of the
--     default connection and every core setup — needs a grant per app: a row here,
--     maintained in the “Datenzugriff” (Data access) tab, audited. `model IS NULL` releases all models of the connection
--     (where the app leaves the choice to the user: `@env/${page.elements.x.value}`).
-- The check happens at the one chokepoint of all model calls (`llm-client.ts`), not here.
--
-- No break for existing data: `app.globale_llm_freigeben` searches everything an app executes for
-- model identifiers — in the fields that carry a model (`model` of ai-chat/ai-summary/council,
-- `knowledgeBase` of knowledge; `model` of the AI steps ai_generate/ai_summarize/ai_classify/
-- ai_extract/ai_vision_extract) — substitutes app variables (`${app.X}`) and creates the grant for every
-- non-default model of a global connection (NOTICE + audit). Likewise for an
-- app-specific default connection (`ai.default_connection.app.<id>`) that points to a global one.
-- The migration calls it for every app; import and version rollback call it for their app — one
-- rule, one place (like mig. 176). Workflows stay out: their AI steps run without an app.

BEGIN;

CREATE TABLE IF NOT EXISTS app.application_llm_grant (
  id                SERIAL PRIMARY KEY,
  app_id            INT NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  -- The slug is in every stored model identifier (`@<slug>/<model>`) and is unique across the
  -- instance and immutable. `env` is the implicit connection without a row in `llm_connection`.
  connection_slug   TEXT NOT NULL,
  -- Only for cleanup: if the connection is deleted, its grants go with it (its slug
  -- becomes free again — a new connection of the same name should not inherit old grants).
  llm_connection_id INT REFERENCES app.llm_connection(id) ON DELETE CASCADE,
  -- Model name without connection prefix; NULL = all models of the connection.
  model             TEXT,
  erteilt_von       TEXT,
  erteilt_am        TIMESTAMPTZ NOT NULL DEFAULT now(),
  CHECK ((connection_slug = 'env') = (llm_connection_id IS NULL)),
  CHECK (model IS NULL OR model <> '')
);
CREATE UNIQUE INDEX IF NOT EXISTS application_llm_grant_key
  ON app.application_llm_grant (app_id, connection_slug, (coalesce(model, '')));

-- Splits a model identifier like `parseModelRef` (llm-connections.ts): `@<slug>/<model>` or
-- only `<model>` (then `p_standard` applies, the default connection of the call). `vorlage` reports a
-- token in the model part — the choice is then with the user, the whole connection is granted.
CREATE OR REPLACE FUNCTION app.llm_ref_zerlegen(
  p_ref text, p_standard text, OUT slug text, OUT modell text, OUT vorlage boolean
) LANGUAGE plpgsql IMMUTABLE AS $$
DECLARE
  rest text := btrim(coalesce(p_ref, ''));
  pos int;
BEGIN
  vorlage := false;
  IF rest = '' THEN RETURN; END IF;
  IF left(rest, 1) = '@' THEN
    pos := position('/' IN rest);
    IF pos = 0 THEN
      slug := substr(rest, 2);
    ELSE
      slug := substr(rest, 2, pos - 2);
      modell := nullif(substr(rest, pos + 1), '');
    END IF;
  ELSE
    slug := p_standard;
    modell := rest;
  END IF;
  IF slug = '' THEN slug := NULL; END IF;
  IF position('${' IN coalesce(modell, '')) > 0 THEN
    modell := NULL;
    vorlage := true;
  END IF;
END $$;

-- Create grants for the use of global AI connections by ONE app. Returns the number of newly
-- created grants; existing ones stay as they are.
CREATE OR REPLACE FUNCTION app.globale_llm_freigeben(p_app_id int, p_von text) RETURNS int
LANGUAGE plpgsql AS $$
DECLARE
  r record;
  v record;
  angelegt int := 0;
  ref text;
  -- The default connection of the instance. Without a setting the runtime takes the first active one —
  -- in the bundle the environment connection `env`. If the assumption is off, at most
  -- one superfluous grant results, never a missing one.
  std_slug text := coalesce(
    (SELECT value FROM app.instance_setting WHERE key = 'ai.default_connection'), 'env');
  app_slug text := (SELECT value FROM app.instance_setting
                     WHERE key = 'ai.default_connection.app.' || p_app_id);
  std_modelle text[];
  std_ueberdeckt boolean := EXISTS (
    SELECT 1 FROM app.instance_setting WHERE key = 'ai.default_model' AND value <> '');
  z record;
  conn_id int;
  conn_app int;
  modell text;
  grund text;
BEGIN
  -- The default models: every instance-wide one and — as long as `ai.default_model` is missing — the
  -- own one of the default connection (a global default model covers it; no call without its own
  -- choice reaches it then).
  SELECT array_agg(DISTINCT x) INTO std_modelle FROM (
    SELECT std_slug || E'\n' || (config->>'defaultModel') AS x
      FROM app.llm_connection WHERE slug = std_slug AND coalesce(config->>'defaultModel', '') <> ''
       AND NOT std_ueberdeckt
    UNION ALL
    SELECT t.slug || E'\n' || t.modell
      FROM app.instance_setting s, LATERAL app.llm_ref_zerlegen(s.value, std_slug) t
     WHERE (s.key = 'ai.default_model' OR s.key LIKE 'ai.default_model.%')
       AND t.slug IS NOT NULL AND t.modell IS NOT NULL
  ) q;

  FOR r IN
    WITH docs AS (
      -- A page element with its type: its model field depends on the type (MODELL_FELD in element-model.ts).
      SELECT jsonb_build_object('element_type', element_type, 'config', config) AS doc
        FROM app.application_page_element WHERE app_id = p_app_id AND config IS NOT NULL
      UNION ALL SELECT config FROM app.application_fragment WHERE app_id = p_app_id AND config IS NOT NULL
      UNION ALL SELECT config FROM app.application_action WHERE app_id = p_app_id AND config IS NOT NULL
      UNION ALL SELECT config FROM app.application_report WHERE app_id = p_app_id AND config IS NOT NULL
    ),
    objekte AS (
      SELECT o FROM docs d, LATERAL jsonb_path_query(d.doc, 'strict $.**') AS o
       WHERE jsonb_typeof(o) = 'object'
    )
    SELECT DISTINCT bezug, quelle, ganz FROM (
      SELECT o->'config'->>(CASE o->>'element_type' WHEN 'knowledge' THEN 'knowledgeBase'
                                                     ELSE 'model' END) AS bezug,
             'Element ' || (o->>'element_type') AS quelle, false AS ganz
        FROM objekte
       WHERE o->>'element_type' IN ('ai-chat', 'ai-summary', 'council', 'knowledge')
         AND jsonb_typeof(o->'config') = 'object'
      UNION ALL
      SELECT o->>'model', 'Schritt ' || (o->>'type'), false
        FROM objekte
       WHERE o->>'type' IN ('ai_generate', 'ai_summarize', 'ai_classify', 'ai_extract',
                            'ai_vision_extract')
         AND jsonb_typeof(o->'model') = 'string'
      UNION ALL
      -- The app-specific default connection, if it points to a global one: whole connection — every
      -- model name without prefix in this app ends up there.
      SELECT '@' || app_slug, 'Standardverbindung der App', true WHERE app_slug IS NOT NULL
    ) b
    WHERE coalesce(bezug, '') <> ''
  LOOP
    -- Substitute app variables, as the server does at runtime (`${app.WISSENS_SETUP}`).
    ref := r.bezug;
    FOR v IN SELECT key, value FROM app.application_variable WHERE app_id = p_app_id LOOP
      ref := replace(ref, '${app.' || v.key || '}', v.value);
    END LOOP;
    SELECT * INTO z FROM app.llm_ref_zerlegen(ref, coalesce(app_slug, std_slug));
    IF z.slug IS NULL THEN CONTINUE; END IF;
    IF position('${' IN z.slug) > 0 THEN
      RAISE NOTICE 'App #%: Modellbezeichner „%" (%) nennt seine Verbindung erst zur Laufzeit — keine Freigabe angelegt',
        p_app_id, r.bezug, r.quelle;
      CONTINUE;
    END IF;

    -- Only global connections need a grant; own ones are free, foreign ones invisible anyway.
    conn_id := NULL;
    IF z.slug <> 'env' THEN
      SELECT id, app_id INTO conn_id, conn_app FROM app.llm_connection WHERE slug = z.slug;
      IF NOT FOUND OR conn_app IS NOT NULL THEN CONTINUE; END IF;
    END IF;

    -- The default connection of the instance as the app's default needs nothing: its models are
    -- checked individually (identifier without prefix above), its default model is free.
    IF r.ganz AND z.slug = std_slug THEN CONTINUE; END IF;

    -- `@<slug>` without a model means, as at runtime, the default model of this connection. For `env`
    -- it is in the .env and unknown here — then the whole connection (better one grant too
    -- many than a missing one).
    modell := z.modell;
    IF modell IS NULL AND NOT z.vorlage AND NOT r.ganz AND conn_id IS NOT NULL THEN
      SELECT nullif(config->>'defaultModel', '') INTO modell FROM app.llm_connection WHERE id = conn_id;
    END IF;

    -- The default AI stays free — without a template token: every instance-wide default model
    -- and, as long as it is not covered, that of the default connection.
    IF NOT z.vorlage AND NOT r.ganz AND (
         (modell IS NULL AND z.slug = std_slug AND NOT std_ueberdeckt)
         OR (modell IS NOT NULL AND (z.slug || E'\n' || modell) = ANY (coalesce(std_modelle, '{}')))
       ) THEN
      CONTINUE;
    END IF;

    INSERT INTO app.application_llm_grant (app_id, connection_slug, llm_connection_id, model, erteilt_von)
    VALUES (p_app_id, z.slug, conn_id, modell, p_von)
    ON CONFLICT (app_id, connection_slug, (coalesce(model, ''))) DO NOTHING;
    IF FOUND THEN
      angelegt := angelegt + 1;
      grund := 'Nutzung im Bestand: ' || r.quelle;
      INSERT INTO app.audit_log (app_id, username, action, object_type, object_id, after)
      VALUES (p_app_id, p_von, 'grant', 'llm_grant', z.slug,
              jsonb_build_object('verbindung', z.slug, 'modell', modell, 'grund', grund));
      RAISE NOTICE 'Freigabe angelegt: App #% darf % der Verbindung „%" nutzen (%)',
        p_app_id, CASE WHEN modell IS NULL THEN 'alle Modelle' ELSE 'das Modell „' || modell || '"' END,
        z.slug, r.quelle;
    END IF;
  END LOOP;
  RETURN angelegt;
END $$;

DO $$
DECLARE a record; summe int := 0;
BEGIN
  FOR a IN SELECT id FROM app.application ORDER BY id LOOP
    summe := summe + app.globale_llm_freigeben(a.id, 'migration-177');
  END LOOP;
  RAISE NOTICE 'Globale KI-Verbindungen: % Freigabe(n) für die Nutzung im Bestand angelegt', summe;
END $$;

COMMIT;

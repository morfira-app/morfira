-- 226_kennungen_morfira_datenbank.sql
-- Renaming phase 2c-1 (ADR 0368): triggers and session variables are named “morfira”.
--
-- 1. The triggers that the backend creates per table (`autarki_protokoll`, `_geaendert`, `_auto`,
--    `_schutz`, `_schutz_leeren`, `_ressource_schutz`, `_app_schutz`) are named `morfira_*`. Existing ones are
--    renamed — not re-created, so that no write is unprotected between DROP and CREATE.
-- 2. The functions that create or remove triggers name the new names. Their body is otherwise the
--    state after mig. 211 (read from the database, not rewritten).
-- 3. The log reads `morfira.user`/`.run`/`.ruecknahme` and falls back to `autarki.*`: during
--    rollout the migration runs before the new backend, the old one still sets the old names — without
--    the fallback the history would lose its author in this window.

DO $$
DECLARE
  t record;
BEGIN
  FOR t IN
    SELECT tg.tgname, n.nspname, c.relname
      FROM pg_trigger tg
      JOIN pg_class c ON c.oid = tg.tgrelid
      JOIN pg_namespace n ON n.oid = c.relnamespace
     WHERE NOT tg.tgisinternal
       AND tg.tgname IN ('autarki_protokoll', 'autarki_geaendert', 'autarki_auto', 'autarki_schutz',
                         'autarki_schutz_leeren', 'autarki_ressource_schutz', 'autarki_app_schutz')
  LOOP
    EXECUTE format('ALTER TRIGGER %I ON %I.%I RENAME TO %I',
                   t.tgname, t.nspname, t.relname, 'morfira_' || substr(t.tgname, 9));
  END LOOP;
END $$;

CREATE OR REPLACE FUNCTION app.collection_attach_triggers(app_id integer, schema_name text, collection text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
BEGIN
  PERFORM app.collection_ensure_search(schema_name);
  EXECUTE format('DROP TRIGGER IF EXISTS morfira_geaendert ON %I.%I', schema_name, collection);
  EXECUTE format('CREATE TRIGGER morfira_geaendert BEFORE UPDATE ON %I.%I
    FOR EACH ROW EXECUTE FUNCTION app.collection_geaendert()', schema_name, collection);
  EXECUTE format('DROP TRIGGER IF EXISTS morfira_protokoll ON %I.%I', schema_name, collection);
  EXECUTE format('CREATE TRIGGER morfira_protokoll AFTER INSERT OR UPDATE OR DELETE ON %I.%I
    FOR EACH ROW EXECUTE FUNCTION app.collection_protokoll(%L, %L)',
    schema_name, collection, app_id::text, collection);
END $function$;

CREATE OR REPLACE FUNCTION app.collection_sync_auto(p_app integer, p_schema text, p_collection text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  f jsonb;
  hat boolean := false;
BEGIN
  FOR f IN
    SELECT value FROM app.application_record_schema s, jsonb_array_elements(s.fields)
     WHERE s.app_id = p_app AND s.collection = p_collection AND jsonb_typeof(value->'auto') = 'object'
  LOOP
    hat := true;
    EXECUTE format(
      'INSERT INTO app.application_record_counter AS c (app_id, collection, field, period, value)
       SELECT $1, $2, $3, p.period, max(p.n)
         FROM %I.%I t, LATERAL app.collection_auto_parse($4, t.%I::text) p
        WHERE p.n IS NOT NULL
        GROUP BY p.period
       ON CONFLICT (app_id, collection, field, period)
         DO UPDATE SET value = greatest(c.value, EXCLUDED.value)',
      p_schema, p_collection, f->>'name')
      USING p_app, p_collection, f->>'name', f->'auto';
  END LOOP;
  DELETE FROM app.application_record_counter c
   WHERE c.app_id = p_app AND c.collection = p_collection
     AND app.collection_auto_of(p_app, p_collection, c.field) IS NULL;
  EXECUTE format('DROP TRIGGER IF EXISTS morfira_auto ON %I.%I', p_schema, p_collection);
  IF hat THEN
    EXECUTE format('CREATE TRIGGER morfira_auto BEFORE INSERT OR UPDATE ON %I.%I
      FOR EACH ROW EXECUTE FUNCTION app.collection_auto(%L, %L)', p_schema, p_collection, p_app, p_collection);
  END IF;
END $function$;

CREATE OR REPLACE FUNCTION app.collection_sync_schutz(p_app integer, p_schema text, p_collection text)
 RETURNS void
 LANGUAGE plpgsql
AS $function$
DECLARE
  cfg jsonb;
BEGIN
  SELECT app.collection_schutz_cfg(s.meta) INTO cfg
    FROM app.application_record_schema s
   WHERE s.app_id = p_app AND s.collection = p_collection;
  EXECUTE format('DROP TRIGGER IF EXISTS morfira_schutz ON %I.%I', p_schema, p_collection);
  EXECUTE format('DROP TRIGGER IF EXISTS morfira_schutz_leeren ON %I.%I', p_schema, p_collection);
  IF cfg IS NULL THEN RETURN; END IF;
  EXECUTE format('CREATE TRIGGER morfira_schutz BEFORE UPDATE OR DELETE ON %I.%I
    FOR EACH ROW EXECUTE FUNCTION app.collection_schutz(%L)', p_schema, p_collection, cfg::text);
  EXECUTE format('CREATE TRIGGER morfira_schutz_leeren BEFORE TRUNCATE ON %I.%I
    FOR EACH STATEMENT EXECUTE FUNCTION app.collection_schutz_leeren(%L)', p_schema, p_collection, cfg::text);
END $function$;

CREATE OR REPLACE FUNCTION app.aufbewahrung_aufheben(p_app integer, p_grund text, p_wer text, p_collection text DEFAULT NULL::text)
 RETURNS TABLE(collection text, records bigint)
 LANGUAGE plpgsql
AS $function$
DECLARE
  r record;
  schema_name text;
  dateien bigint;
BEGIN
  IF length(trim(coalesce(p_grund, ''))) < 10 THEN
    RAISE EXCEPTION 'a reason of at least 10 characters is required';
  END IF;
  SELECT a.db_schema INTO schema_name FROM app.application a WHERE a.id = p_app;
  IF NOT FOUND THEN RAISE EXCEPTION 'app % does not exist', p_app; END IF;
  RETURN QUERY SELECT a.collection, a.records FROM app.app_aufbewahrung(p_app) a
                WHERE p_collection IS NULL OR a.collection = p_collection;
  FOR r IN
    SELECT s.collection AS c FROM app.application_record_schema s
     WHERE s.app_id = p_app AND app.collection_schutz_cfg(s.meta) IS NOT NULL
       AND (p_collection IS NULL OR s.collection = p_collection)
  LOOP
    UPDATE app.application_record_schema s SET meta = s.meta - 'lock' - 'retention', updated_at = now()
     WHERE s.app_id = p_app AND s.collection = r.c;
    IF to_regclass(format('%I.%I', schema_name, r.c)) IS NOT NULL THEN
      PERFORM app.collection_sync_schutz(p_app, schema_name, r.c);
    END IF;
  END LOOP;
  dateien := 0;
  IF p_collection IS NULL THEN
    -- The trigger would not allow a shorter deadline — off for this one act, in the same transaction.
    ALTER TABLE app.application_resource DISABLE TRIGGER morfira_ressource_schutz;
    UPDATE app.application_resource x SET retain_until = NULL
     WHERE x.app_id = p_app AND x.retain_until IS NOT NULL;
    GET DIAGNOSTICS dateien = ROW_COUNT;
    ALTER TABLE app.application_resource ENABLE TRIGGER morfira_ressource_schutz;
  END IF;
  INSERT INTO app.audit_log (app_id, username, action, object_type, object_id, after)
  VALUES (p_app, p_wer, 'retention_release', 'application', coalesce(p_collection, p_app::text),
          jsonb_build_object('reason', p_grund, 'collection', p_collection, 'files', dateien));
END $function$;

CREATE OR REPLACE FUNCTION app.collection_protokoll()
 RETURNS trigger
 LANGUAGE plpgsql
 SECURITY DEFINER
 SET search_path TO 'pg_catalog', 'public'
AS $function$
DECLARE
  zeile jsonb;
  schluessel text;
  text_neu text;
  lauf integer := nullif(coalesce(nullif(current_setting('morfira.run', true), ''), current_setting('autarki.run', true)), '')::integer;
  alt jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    schluessel := OLD.record_key;
  ELSE
    schluessel := NEW.record_key;
    zeile := jsonb_strip_nulls(to_jsonb(NEW) - 'record_key' - '_erstellt' - '_geaendert' - '_anonymisiert');
  END IF;
  -- Not stripped: an empty field belongs to the state that the undo restores.
  IF lauf IS NOT NULL AND TG_OP <> 'INSERT' THEN
    alt := to_jsonb(OLD) - 'record_key' - '_erstellt' - '_geaendert' - '_anonymisiert';
  END IF;

  INSERT INTO app.application_record_history
    (app_id, collection, record_key, action, data, changed_by, run_id, ruecknahme_von, vorher)
  VALUES (TG_ARGV[0]::int, TG_ARGV[1], schluessel,
          CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'UPDATE' THEN 'update' ELSE 'delete' END,
          zeile, nullif(coalesce(nullif(current_setting('morfira.user', true), ''), current_setting('autarki.user', true)), ''), lauf,
          nullif(coalesce(nullif(current_setting('morfira.ruecknahme', true), ''), current_setting('autarki.ruecknahme', true)), '')::integer, alt);

  IF TG_OP <> 'INSERT' AND (TG_OP = 'DELETE' OR OLD.record_key IS DISTINCT FROM NEW.record_key) THEN
    EXECUTE format('DELETE FROM %I._suche WHERE collection = $1 AND record_key = $2', TG_TABLE_SCHEMA)
      USING TG_ARGV[1], OLD.record_key;
  END IF;
  IF TG_OP <> 'DELETE' THEN
    SELECT coalesce(string_agg(value, ' '), '') INTO text_neu FROM jsonb_each_text(zeile);
    EXECUTE format(
      'INSERT INTO %I._suche (collection, record_key, text) VALUES ($1, $2, $3)
       ON CONFLICT (collection, record_key) DO UPDATE SET text = EXCLUDED.text', TG_TABLE_SCHEMA)
      USING TG_ARGV[1], schluessel, text_neu;
  END IF;
  RETURN NULL;
END $function$;

-- 4. The own check codes of the e-invoice are named `MORFIRA-*` (decision E10). They are stored
--    only in template help texts (`rechnungen-handwerk`, mig. 213). Records stay as they are: a
--    locked invoice is immutable (`morfira_schutz`, GoBD), and a check result
--    documents what was reported at its time.
--    Only where the templates table exists (PG tests also play this migration onto a partial schema).
DO $$
BEGIN
  IF to_regclass('app.app_template') IS NOT NULL THEN
    UPDATE app.app_template
       SET bundle = regexp_replace(bundle::text, 'AUTARKI-([A-Z0-9]+(-[A-Z0-9]+)*)', 'MORFIRA-\1', 'g')::jsonb
     WHERE bundle::text ~ 'AUTARKI-[A-Z0-9]';
  END IF;
END $$;

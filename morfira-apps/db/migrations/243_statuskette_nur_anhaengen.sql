-- 243_statuskette_nur_anhaengen.sql
-- Status chains and “append only” in the database (ADR 0406, demo finding U13).
--
-- The demo runs (village shop, architecture office, electrician) and the test-bench cases FR showed the same
-- gap: a pre-order could go from “offen” (open) directly to “abgeholt” (picked up), a defect from “gemeldet” (reported) to
-- “abgenommen” (accepted), and a test report could be changed afterward. A `CHECK` cannot
-- hold that — it does not see the old value. Like locking (ADR 0320) it therefore lives as a platform trigger
-- in the database and applies on every write path.
--
-- Two entries in `application_record_schema.meta`:
--   appendOnly  = true — rows can be created, never changed or deleted (lock for every
--                 row; with a retention obligation a row may go after the deadline expires).
--   transitions = { "<field>": { "": [initial values], "<from>": [<to>, …], … } } — which value may change into
--                 which. If `""` is missing, the start is free; a value without an entry is
--                 a final state; clearing a set value is not possible.

BEGIN;

-- ── Append only: building blocks from mig. 211/235 extended ─────────────────────

-- A row is also locked if the table is append-only.
CREATE OR REPLACE FUNCTION app.collection_gesperrt(cfg jsonb, wert text)
RETURNS boolean LANGUAGE sql IMMUTABLE AS $$
  SELECT coalesce((cfg->>'appendOnly')::boolean, false)
      OR (cfg ? 'lock' AND wert IS NOT NULL AND (cfg->'lock'->'values') ? wert)
$$;

CREATE OR REPLACE FUNCTION app.collection_schutz_cfg(meta jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT nullif(
    jsonb_strip_nulls(jsonb_build_object(
      'lock', CASE WHEN jsonb_typeof(meta->'lock') = 'object' THEN meta->'lock' END,
      'retention', CASE WHEN jsonb_typeof(meta->'retention') = 'object' THEN meta->'retention' END,
      'appendOnly', CASE WHEN meta->'appendOnly' = 'true'::jsonb THEN true END)),
    '{}'::jsonb)
$$;

-- Like mig. 235, plus “append only”. Without a lock field `NULL` used to be in `erlaubt`, and
-- `k <> ALL (…)` with a NULL is never true — every change would have gone through. That is why the
-- lock field is in the list only if there is one.
CREATE OR REPLACE FUNCTION app.collection_schutz()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cfg jsonb := TG_ARGV[0]::jsonb;
  feld text := cfg->'lock'->>'field';
  nur_anhaengen boolean := coalesce((cfg->>'appendOnly')::boolean, false);
  alt jsonb := to_jsonb(OLD);
  neu jsonb;
  alt_wert text;
  gesperrt boolean;
  erlaubt text[];
  geaendert text[];
  ende date;
BEGIN
  -- Demo records (ADR 0394) are no receipt: no lock, no retention.
  IF app.collection_ist_demo(TG_TABLE_SCHEMA, TG_TABLE_NAME, OLD.record_key, OLD._erstellt) THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  alt_wert := CASE WHEN feld IS NOT NULL THEN alt->>feld END;
  gesperrt := app.collection_gesperrt(cfg, alt_wert);

  IF TG_OP = 'DELETE' THEN
    IF app.collection_geschuetzt(cfg, OLD._erstellt, alt_wert, 'loeschen') THEN
      IF app.collection_in_pflicht(cfg, OLD._erstellt, alt_wert) THEN
        ende := app.collection_pflicht_ende((cfg->'retention'->>'years')::int, OLD._erstellt);
        RAISE EXCEPTION 'record "%" must be kept until %', OLD.record_key, ende - 1
          USING ERRCODE = 'AK002',
                DETAIL = jsonb_build_object('recordKey', OLD.record_key, 'keepUntil', ende - 1)::text;
      END IF;
      IF nur_anhaengen THEN
        RAISE EXCEPTION 'record "%" belongs to an append-only table and cannot be deleted', OLD.record_key
          USING ERRCODE = 'AK001',
                DETAIL = jsonb_build_object('recordKey', OLD.record_key, 'appendOnly', true)::text;
      END IF;
      RAISE EXCEPTION 'record "%" is locked and cannot be deleted', OLD.record_key
        USING ERRCODE = 'AK001',
              DETAIL = jsonb_build_object('recordKey', OLD.record_key, 'field', feld)::text;
    END IF;
    RETURN OLD;
  END IF;

  neu := to_jsonb(NEW);
  IF gesperrt THEN
    -- Only the lock field (within the locked values) and `editable` may be changed.
    erlaubt := ARRAY['_geaendert']
      || CASE WHEN feld IS NOT NULL THEN ARRAY[feld] ELSE ARRAY[]::text[] END
      || coalesce(ARRAY(SELECT jsonb_array_elements_text(cfg->'lock'->'editable')), ARRAY[]::text[]);
    SELECT coalesce(array_agg(k ORDER BY k), ARRAY[]::text[]) INTO geaendert
      FROM jsonb_object_keys(neu) k
     WHERE k <> ALL (erlaubt) AND neu->k IS DISTINCT FROM alt->k;
    IF feld IS NOT NULL AND NOT app.collection_gesperrt(cfg, neu->>feld) THEN
      geaendert := geaendert || feld;
    END IF;
    IF cardinality(geaendert) > 0 THEN
      IF nur_anhaengen THEN
        RAISE EXCEPTION 'record "%" belongs to an append-only table — % cannot change', OLD.record_key, array_to_string(geaendert, ', ')
          USING ERRCODE = 'AK001',
                DETAIL = jsonb_build_object('recordKey', OLD.record_key, 'appendOnly', true,
                                            'fields', to_jsonb(geaendert))::text;
      END IF;
      RAISE EXCEPTION 'record "%" is locked — % cannot change', OLD.record_key, array_to_string(geaendert, ', ')
        USING ERRCODE = 'AK001',
              DETAIL = jsonb_build_object('recordKey', OLD.record_key, 'field', feld,
                                          'fields', to_jsonb(geaendert))::text;
    END IF;
  END IF;
  -- The deadline hangs on `_erstellt` — whoever moves it shortens it.
  IF NEW._erstellt IS DISTINCT FROM OLD._erstellt
     AND app.collection_in_pflicht(cfg, OLD._erstellt, alt_wert) THEN
    RAISE EXCEPTION 'record "%" is under a retention obligation — its creation time cannot change', OLD.record_key
      USING ERRCODE = 'AK002',
            DETAIL = jsonb_build_object('recordKey', OLD.record_key, 'fields', jsonb_build_array('_erstellt'))::text;
  END IF;
  RETURN NEW;
END $$;

-- Like mig. 226 — the operator's release takes “append only” away too, otherwise a
-- log would stay locked after lifting.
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
    UPDATE app.application_record_schema s
       SET meta = s.meta - 'lock' - 'retention' - 'appendOnly', updated_at = now()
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

-- ── Status chain ───────────────────────────────────────────────────────────────

-- BEFORE INSERT OR UPDATE, argument: the chains per field (JSON). SECURITY DEFINER like the
-- protection trigger, so that the write role of an app (ADR 0216) can call the function.
-- Error code AK003, details as JSON in DETAIL: recordKey, field, from, to, allowed.
CREATE OR REPLACE FUNCTION app.collection_ablauf()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cfg jsonb := TG_ARGV[0]::jsonb;
  feld text;
  kette jsonb;
  neu_wert text;
  alt_wert text;
  von text;
  erlaubt jsonb;
BEGIN
  FOR feld, kette IN SELECT key, value FROM jsonb_each(cfg) LOOP
    neu_wert := nullif(to_jsonb(NEW)->>feld, '');
    IF TG_OP = 'INSERT' THEN
      alt_wert := NULL;
    ELSE
      alt_wert := nullif(to_jsonb(OLD)->>feld, '');
      IF neu_wert IS NOT DISTINCT FROM alt_wert THEN CONTINUE; END IF;
    END IF;
    von := coalesce(alt_wert, '');
    -- From the empty state without a specification of the initial values: free. An empty new value on creation
    -- is a matter of the required flag, not of the chain.
    IF von = '' AND (neu_wert IS NULL OR NOT kette ? '') THEN CONTINUE; END IF;
    erlaubt := coalesce(kette->von, '[]'::jsonb);
    IF neu_wert IS NULL OR NOT erlaubt ? neu_wert THEN
      RAISE EXCEPTION '%: "%" cannot change to "%"', feld, von, coalesce(neu_wert, '')
        USING ERRCODE = 'AK003',
              DETAIL = jsonb_build_object('recordKey', NEW.record_key, 'field', feld,
                                          'from', von, 'to', coalesce(neu_wert, ''),
                                          'allowed', erlaubt)::text;
    END IF;
  END LOOP;
  RETURN NEW;
END $$;

-- The chains from `meta` — NULL if the table has none.
CREATE OR REPLACE FUNCTION app.collection_ablauf_cfg(meta jsonb)
RETURNS jsonb LANGUAGE sql IMMUTABLE AS $$
  SELECT CASE WHEN jsonb_typeof(meta->'transitions') = 'object' AND meta->'transitions' <> '{}'::jsonb
              THEN meta->'transitions' END
$$;

-- Align triggers with the state of the schema (idempotent; called by the DDL service after every save).
CREATE OR REPLACE FUNCTION app.collection_sync_ablauf(p_app int, p_schema text, p_collection text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  cfg jsonb;
BEGIN
  SELECT app.collection_ablauf_cfg(s.meta) INTO cfg
    FROM app.application_record_schema s
   WHERE s.app_id = p_app AND s.collection = p_collection;
  EXECUTE format('DROP TRIGGER IF EXISTS morfira_ablauf ON %I.%I', p_schema, p_collection);
  IF cfg IS NULL THEN RETURN; END IF;
  EXECUTE format('CREATE TRIGGER morfira_ablauf BEFORE INSERT OR UPDATE ON %I.%I
    FOR EACH ROW EXECUTE FUNCTION app.collection_ablauf(%L)', p_schema, p_collection, cfg::text);
END $$;

COMMIT;

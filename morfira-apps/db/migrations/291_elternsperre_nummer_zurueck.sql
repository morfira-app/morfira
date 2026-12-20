-- 291_elternsperre_nummer_zurueck.sql
-- Findings of the GaLaBau demo run (ADR 0501).
--
-- GL6 — Locked with the parent record (`meta.parentLock = { via }`): the line items of an
-- issued invoice could be added to, the total stayed old. The lock of a child table hung on
-- its own status copy — a **new** row starts with the initial value and was therefore never locked.
-- Now a trigger of the child table checks the parent record that the reference field points to: if it is
-- locked under **its** rule (`lock` of the parent table), creating, changing and deleting are not possible.
-- Like locking (“Festschreiben”, migration 211) in the database, so on every write path; demo parent records (migration 235)
-- lock nothing. The trigger reads the parent table's rule at runtime — if it changes, the
-- new one applies immediately, without the child table having to be realigned.
--
-- GL7 — Returning a number: the record store draws an auto number “eindeutig” (unique) in advance, in its own,
-- immediately committed statement (migration 191, ADR 0259) — a rejected creation (rule across several
-- rows) used up AU-2026-0011, the next order was named 0012. `collection_counter_return` gives
-- the number back **if it is still the most recently drawn one**: if someone has drawn further in the meantime,
-- the gap stays (as before). That way nobody has to wait for the counter any longer.

BEGIN;

-- ── GL6: locked with the parent record ────────────────────────────────────────

-- Argument: { "app": <app_id>, "via": "<reference field>", "parent": "<parent table>" }.
CREATE OR REPLACE FUNCTION app.collection_eltern_schutz()
RETURNS trigger LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  cfg jsonb := TG_ARGV[0]::jsonb;
  via text := cfg->>'via';
  eltern text := cfg->>'parent';
  ecfg jsonb;
  feld text;
  schluessel text[] := ARRAY[]::text[];
  k text;
  zeile jsonb;
  eigen text;
BEGIN
  IF TG_OP = 'INSERT' THEN eigen := NEW.record_key; ELSE eigen := OLD.record_key; END IF;
  SELECT s.meta->'lock' INTO ecfg
    FROM app.application_record_schema s
   WHERE s.app_id = (cfg->>'app')::int AND s.collection = eltern;
  IF ecfg IS NULL OR jsonb_typeof(ecfg) <> 'object' THEN
    RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
  END IF;
  feld := ecfg->>'field';
  IF TG_OP IN ('UPDATE', 'DELETE') THEN schluessel := schluessel || (to_jsonb(OLD)->>via); END IF;
  IF TG_OP IN ('INSERT', 'UPDATE') THEN schluessel := schluessel || (to_jsonb(NEW)->>via); END IF;
  FOREACH k IN ARRAY schluessel LOOP
    CONTINUE WHEN k IS NULL;
    EXECUTE format('SELECT to_jsonb(p) FROM %I.%I p WHERE p.record_key = $1', TG_TABLE_SCHEMA, eltern)
      INTO zeile USING k;
    CONTINUE WHEN zeile IS NULL;
    CONTINUE WHEN app.collection_ist_demo(TG_TABLE_SCHEMA, eltern, k, (zeile->>'_erstellt')::timestamptz);
    IF feld IS NOT NULL AND zeile->>feld IS NOT NULL AND (ecfg->'values') ? (zeile->>feld) THEN
      RAISE EXCEPTION 'record belongs to "%" "%", which is locked (%: %) — its rows cannot change',
        eltern, k, feld, zeile->>feld
        USING ERRCODE = 'AK001',
              DETAIL = jsonb_build_object(
                'recordKey', eigen,
                'field', via, 'fields', jsonb_build_array(via),
                'parent', eltern, 'parentKey', k)::text;
    END IF;
  END LOOP;
  RETURN CASE WHEN TG_OP = 'DELETE' THEN OLD ELSE NEW END;
END $$;

-- Like migration 226, plus the trigger `morfira_eltern_schutz` — every path that aligns the protection
-- (saving the schema, import, lifting the retention) aligns it too.
CREATE OR REPLACE FUNCTION app.collection_sync_schutz(p_app integer, p_schema text, p_collection text)
RETURNS void LANGUAGE plpgsql AS $$
DECLARE
  cfg jsonb;
  via text;
  eltern text;
BEGIN
  SELECT app.collection_schutz_cfg(s.meta), s.meta->'parentLock'->>'via',
         (SELECT f->'reference'->>'collection' FROM jsonb_array_elements(s.fields) f
           WHERE f->>'name' = s.meta->'parentLock'->>'via' AND f->>'type' = 'reference' LIMIT 1)
    INTO cfg, via, eltern
    FROM app.application_record_schema s
   WHERE s.app_id = p_app AND s.collection = p_collection;
  EXECUTE format('DROP TRIGGER IF EXISTS morfira_schutz ON %I.%I', p_schema, p_collection);
  EXECUTE format('DROP TRIGGER IF EXISTS morfira_schutz_leeren ON %I.%I', p_schema, p_collection);
  EXECUTE format('DROP TRIGGER IF EXISTS morfira_eltern_schutz ON %I.%I', p_schema, p_collection);
  IF via IS NOT NULL AND eltern IS NOT NULL THEN
    EXECUTE format('CREATE TRIGGER morfira_eltern_schutz BEFORE INSERT OR UPDATE OR DELETE ON %I.%I
      FOR EACH ROW EXECUTE FUNCTION app.collection_eltern_schutz(%L)', p_schema, p_collection,
      jsonb_build_object('app', p_app, 'via', via, 'parent', eltern)::text);
  END IF;
  IF cfg IS NULL THEN RETURN; END IF;
  EXECUTE format('CREATE TRIGGER morfira_schutz BEFORE UPDATE OR DELETE ON %I.%I
    FOR EACH ROW EXECUTE FUNCTION app.collection_schutz(%L)', p_schema, p_collection, cfg::text);
  EXECUTE format('CREATE TRIGGER morfira_schutz_leeren BEFORE TRUNCATE ON %I.%I
    FOR EACH STATEMENT EXECUTE FUNCTION app.collection_schutz_leeren(%L)', p_schema, p_collection, cfg::text);
END $$;

-- ── GL7: return a number drawn in advance ─────────────────────────────────────

-- `p_wert` is the drawn value (formatted). It goes back only if the counter is still exactly on it
-- — then nobody has drawn further since, and the number is safe to free.
CREATE OR REPLACE FUNCTION app.collection_counter_return(
  p_app int, p_collection text, p_field text, p_wert text)
RETURNS boolean LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  auto jsonb := app.collection_auto_of(p_app, p_collection, p_field);
  ts timestamptz := clock_timestamp();
  n integer;
BEGIN
  IF auto IS NULL OR p_wert IS NULL THEN RETURN false; END IF;
  UPDATE app.application_record_counter c SET value = c.value - 1
   WHERE c.app_id = p_app AND c.collection = p_collection AND c.field = p_field
     AND c.period = app.collection_auto_period(auto, ts)
     AND c.value >= greatest(coalesce((auto->>'start')::bigint, 1), 1)
     AND app.collection_auto_format(auto, c.value, ts) = p_wert;
  GET DIAGNOSTICS n = ROW_COUNT;
  RETURN n > 0;
END $$;

COMMIT;

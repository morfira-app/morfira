-- 324_papierkorb.sql
-- Recycle bin for deleted records (README limitation “deleted records go to no recycle bin”,
-- ADR 0612). Decision of 2026-12-16: deleted records can be restored for 30 days, by the app's
-- managers.
--
-- 1. The log trigger records the state before **every** delete in `vorher` — until now only inside an
--    AI or workflow run. That state is what the recycle bin shows and restores.
--    Unlike mig. 251, the function no longer falls back to the settings under the former product
--    name: since PR #858 nothing sets them any more.
-- 2. `app.papierkorb_leeren(cutoff)` removes that content again after the period: deleted personal
--    data must not stay in the history for as long as the history itself. Only deletes outside a run
--    (inside one, `vorher` serves the undo of the run, as before) and never in tables with a
--    protection rule (mig. 211). The history is append-only for the runtime role, so the function
--    runs as its owner.

BEGIN;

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
  lauf integer := nullif(current_setting('morfira.run', true), '')::integer;
  workflow_lauf integer := nullif(current_setting('morfira.workflow_run', true), '')::integer;
  nachweis jsonb := nullif(current_setting('morfira.nachweis', true), '')::jsonb;
  alt jsonb;
BEGIN
  IF TG_OP = 'DELETE' THEN
    schluessel := OLD.record_key;
  ELSE
    schluessel := NEW.record_key;
    zeile := jsonb_strip_nulls(to_jsonb(NEW) - 'record_key' - '_erstellt' - '_geaendert' - '_anonymisiert');
  END IF;
  -- Not stripped: an empty field belongs to the state that the undo restores.
  -- A workflow run also records the state before: its log shows what it changed.
  -- A delete always records it (mig. 324): it is the content of the recycle bin.
  IF ((lauf IS NOT NULL OR workflow_lauf IS NOT NULL) AND TG_OP <> 'INSERT') OR TG_OP = 'DELETE' THEN
    alt := to_jsonb(OLD) - 'record_key' - '_erstellt' - '_geaendert' - '_anonymisiert';
  END IF;

  INSERT INTO app.application_record_history
    (app_id, collection, record_key, action, data, changed_by, run_id, ruecknahme_von, vorher,
     workflow_run_id, verantwortlich, ausfuehrend)
  VALUES (TG_ARGV[0]::int, TG_ARGV[1], schluessel,
          CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'UPDATE' THEN 'update' ELSE 'delete' END,
          zeile, nullif(current_setting('morfira.user', true), ''), lauf,
          nullif(current_setting('morfira.ruecknahme', true), '')::integer, alt,
          workflow_lauf, nullif(nachweis->>'verantwortlich', ''), nullif(nachweis->>'ausfuehrend', ''));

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

CREATE OR REPLACE FUNCTION app.papierkorb_leeren(p_cutoff timestamptz)
RETURNS bigint LANGUAGE plpgsql SECURITY DEFINER SET search_path = pg_catalog, public AS $$
DECLARE
  anzahl bigint;
BEGIN
  UPDATE app.application_record_history h
     SET vorher = NULL
   WHERE h.action = 'delete' AND h.vorher IS NOT NULL
     AND h.run_id IS NULL AND h.workflow_run_id IS NULL
     AND h.changed_at < p_cutoff
     AND NOT EXISTS (
       SELECT 1 FROM app.application_record_schema s
        WHERE s.app_id = h.app_id AND s.collection = h.collection
          AND app.collection_schutz_cfg(s.meta) IS NOT NULL);
  GET DIAGNOSTICS anzahl = ROW_COUNT;
  RETURN anzahl;
END $$;

REVOKE ALL ON FUNCTION app.papierkorb_leeren(timestamptz) FROM PUBLIC;
DO $$ BEGIN
  IF EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_rt') THEN
    GRANT EXECUTE ON FUNCTION app.papierkorb_leeren(timestamptz) TO app_rt;
  END IF;
END $$;

COMMIT;

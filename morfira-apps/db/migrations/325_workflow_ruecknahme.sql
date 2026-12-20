-- 325_workflow_ruecknahme.sql
-- Undo of the data changes of a workflow run (README limitation “workflows with AI steps write
-- without approval and cannot be undone”, ADR 0615).
--
-- The history has known which workflow run wrote an entry since mig. 246 (`workflow_run_id`), and the
-- trigger records the state before (`vorher`) inside a workflow run. What was missing is the mark of
-- the undo itself. `ruecknahme_von` cannot carry it: it names an AI run, and the identifiers of AI
-- runs and workflow runs come from two tables and overlap (mig. 246) — the undo of workflow run 77
-- would count as the undo of AI run 77. Hence a column of its own, filled from the session setting
-- `morfira.ruecknahme_workflow`.

BEGIN;

ALTER TABLE app.application_record_history
  ADD COLUMN IF NOT EXISTS ruecknahme_von_workflow integer;

COMMENT ON COLUMN app.application_record_history.ruecknahme_von_workflow IS
  'Workflow-Lauf, dessen Änderungen dieser Eintrag zurücknimmt (ADR 0615); getrennt von ruecknahme_von (KI-Lauf).';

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
     workflow_run_id, verantwortlich, ausfuehrend, ruecknahme_von_workflow)
  VALUES (TG_ARGV[0]::int, TG_ARGV[1], schluessel,
          CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'UPDATE' THEN 'update' ELSE 'delete' END,
          zeile, nullif(current_setting('morfira.user', true), ''), lauf,
          nullif(current_setting('morfira.ruecknahme', true), '')::integer, alt,
          workflow_lauf, nullif(nachweis->>'verantwortlich', ''), nullif(nachweis->>'ausfuehrend', ''),
          nullif(current_setting('morfira.ruecknahme_workflow', true), '')::integer);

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

COMMIT;

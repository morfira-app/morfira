-- 246_workflow_lauf_gedaechtnis.sql
-- The memory of a workflow run (ADR 0414).
--
-- 1. `workflow_run.vars`: the state of the variables at the end of the run (or at the wait point), as an image —
--    files without content, long values truncated and marked. Until here the variables lived only in
--    memory and in `resume_state`, which is emptied on resuming; after the run it was no longer possible
--    to say which data it had worked with. The column `context` (mig. 009) was never
--    written and stays untouched.
-- 2. `workflow_run_step.vars_diff`: what a step changed in the variables (new, changed with
--    before/after, removed).
-- 3. `application_record_history.workflow_run_id`: which workflow run changed a record.
--    A column of its own beside `run_id` (AI run, mig. 188): the identifiers come from two tables and
--    overlap, and the undo applies only to AI runs. No foreign key — the history
--    survives the cleanup of the runs (retention `workflow_runs`), as with `run_id`.
--    Set via `set_config('morfira.workflow_run', …)` on every write path (`laufSetzenSql`).

BEGIN;

ALTER TABLE app.workflow_run ADD COLUMN IF NOT EXISTS vars jsonb;
ALTER TABLE app.workflow_run_step ADD COLUMN IF NOT EXISTS vars_diff jsonb;
ALTER TABLE app.application_record_history ADD COLUMN IF NOT EXISTS workflow_run_id integer;

CREATE INDEX IF NOT EXISTS idx_application_record_history_workflow_run
  ON app.application_record_history (workflow_run_id, id) WHERE workflow_run_id IS NOT NULL;

COMMENT ON COLUMN app.workflow_run.vars IS
  'Abbild der Variablen am Ende des Laufs bzw. am Wartepunkt (ADR 0414).';
COMMENT ON COLUMN app.workflow_run_step.vars_diff IS
  'Was der Schritt an den Variablen geändert hat: neu, geaendert {vorher, nachher}, entfernt (ADR 0414).';
COMMENT ON COLUMN app.application_record_history.workflow_run_id IS
  'Workflow-Lauf (workflow_run.id), der die Änderung verantwortet (ADR 0414).';

-- The log trigger from mig. 226, extended by the workflow run. Otherwise unchanged.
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
  workflow_lauf integer := nullif(current_setting('morfira.workflow_run', true), '')::integer;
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
  IF (lauf IS NOT NULL OR workflow_lauf IS NOT NULL) AND TG_OP <> 'INSERT' THEN
    alt := to_jsonb(OLD) - 'record_key' - '_erstellt' - '_geaendert' - '_anonymisiert';
  END IF;

  INSERT INTO app.application_record_history
    (app_id, collection, record_key, action, data, changed_by, run_id, ruecknahme_von, vorher,
     workflow_run_id)
  VALUES (TG_ARGV[0]::int, TG_ARGV[1], schluessel,
          CASE TG_OP WHEN 'INSERT' THEN 'create' WHEN 'UPDATE' THEN 'update' ELSE 'delete' END,
          zeile, nullif(coalesce(nullif(current_setting('morfira.user', true), ''), current_setting('autarki.user', true)), ''), lauf,
          nullif(coalesce(nullif(current_setting('morfira.ruecknahme', true), ''), current_setting('autarki.ruecknahme', true)), '')::integer, alt,
          workflow_lauf);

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

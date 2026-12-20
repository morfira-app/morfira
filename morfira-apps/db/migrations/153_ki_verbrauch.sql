-- 153_ki_verbrauch.sql
-- The usage record of the AI: one row per model call (ADR 0180).
--
-- Until now three places recorded usage, and none completely: `ai_run` for the build agent
-- (one row per run, sum over up to fourteen turns) and since ADR 0176 for the runtime routes,
-- the `audit_log` for the user assistant — and AI steps in actions and workflows,
-- data enrichment and document extraction not at all. A sum over everything would have needed three sources,
-- of which two know the same call, depending on the path, once or not at all.
--
-- Now the facade `llm-client.ts` writes **exactly one row per call** here. `ai_run` remains
-- the bracket around a run (tools, checkpoint, rating); `run_id` links instead of
-- duplicating. Counting happens only here.
--
-- No wording (ADR 0102/0176): bearer, app, kind, model, tokens, cost, duration.
--
-- `bearer` is the cost bearer: a login name or a system bearer (`webhook`, `system:cron`,
-- `system:event:<name>`, `workflow:<id>` — as `started_by` carries it), `unbekannt` (unknown) if no
-- entry point set one. `app_id` with SET NULL like `ai_run` (mig. 137): a record survives
-- the app, otherwise deleting an app would also make what it cost disappear. `action_id` and
-- `workflow_id` are log columns without a foreign key (like `request_id`) — deleted actions
-- should not take their usage with them and should not be prevented from being deleted.
--
-- `calls` is 1 for every row captured on the fly; only the sums taken over from existing data below
-- summarize a whole run. This way “calls” stays a sum instead of a row count.
--
-- `cost`/`currency` only if the provider reports them (OpenRouter: credits = USD). Apps does not
-- compute prices; euro is a later phase.

BEGIN;

CREATE TABLE IF NOT EXISTS app.ai_usage (
  id              BIGSERIAL PRIMARY KEY,
  created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
  bearer          TEXT NOT NULL,
  app_id          INTEGER REFERENCES app.application(id) ON DELETE SET NULL,
  -- chat | fill | council | skill | builder | assistant | step | enrich | extract | probe
  kind            TEXT NOT NULL,
  run_id          INTEGER REFERENCES app.ai_run(id) ON DELETE SET NULL,
  action_id       INTEGER,
  workflow_id     INTEGER,
  model           TEXT,
  connection_slug TEXT,
  calls           INTEGER NOT NULL DEFAULT 1,
  input_tokens    INTEGER NOT NULL DEFAULT 0,
  output_tokens   INTEGER NOT NULL DEFAULT 0,
  -- characters / 4 instead of provider figure (abort, gateway without counting).
  estimated       BOOLEAN NOT NULL DEFAULT false,
  -- Ten decimal places: a small call costs millionths of a dollar at OpenRouter; with six
  -- places every single one would be rounded, and the sum over thousands would deviate noticeably.
  cost            NUMERIC(18, 10),
  currency        TEXT,
  duration_ms     INTEGER,
  ok              BOOLEAN NOT NULL DEFAULT true,
  error_code      TEXT,
  request_id      TEXT
);

-- Spike V2: the instance's daily sum without an index is a seq scan (60 ms at 100,000 rows), with
-- an index on the timestamp ~2 ms. The sums per user and per app (the later quotas)
-- each get their own, because with many users they would otherwise filter the day rows of all of them.
CREATE INDEX IF NOT EXISTS idx_ai_usage_created ON app.ai_usage(created_at);
CREATE INDEX IF NOT EXISTS idx_ai_usage_bearer ON app.ai_usage(bearer, created_at);
CREATE INDEX IF NOT EXISTS idx_ai_usage_app ON app.ai_usage(app_id, created_at)
  WHERE app_id IS NOT NULL;
-- The thread (ADR 0144) finds the calls of a request, the bracket its turns.
CREATE INDEX IF NOT EXISTS idx_ai_usage_run ON app.ai_usage(run_id) WHERE run_id IS NOT NULL;

COMMENT ON TABLE app.ai_usage IS
  'Verbrauchsnachweis der KI: eine Zeile je Modellaufruf, geschrieben nur von llm-client.ts '
  '(ADR 0180). Einzige Quelle für Verbrauchssummen und spätere Kontingente.';

-- The existing data is pulled in once so that the view does not start at zero: one row per `ai_run`
-- with the sum of the run (`calls` = its turns), one per assistant record in the audit log.
-- Only as long as the table is empty — a second run of this file duplicates nothing.
DO $$
BEGIN
  IF NOT EXISTS (SELECT 1 FROM app.ai_usage) THEN
    INSERT INTO app.ai_usage
      (created_at, bearer, app_id, kind, run_id, model, connection_slug, calls, input_tokens,
       output_tokens, duration_ms, ok, request_id)
    SELECT r.started_at, r.username, r.app_id, r.kind, r.id, r.model, r.connection_slug,
           GREATEST(COALESCE(r.iterations, 1), 1), COALESCE(r.input_tokens, 0),
           COALESCE(r.output_tokens, 0), r.duration_ms, COALESCE(r.stop_reason, '') <> 'error',
           r.request_id
      FROM app.ai_run r;

    INSERT INTO app.ai_usage
      (created_at, bearer, app_id, kind, calls, input_tokens, output_tokens, duration_ms)
    SELECT l.created_at, l.username, l.app_id, 'assistant',
           GREATEST(COALESCE((l.after->>'iterations')::numeric::int, 1), 1),
           COALESCE((l.after->'usage'->>'inputTokens')::numeric::int, 0),
           COALESCE((l.after->'usage'->>'outputTokens')::numeric::int, 0),
           (l.after->>'durationMs')::numeric::int
      FROM app.audit_log l
     WHERE l.action = 'assistant_query';
  END IF;
END $$;

COMMIT;

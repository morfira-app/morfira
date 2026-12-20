-- 138_der_faden.sql
-- The thread from the click to the log line (ADR 0144).
--
-- ADR 0061 promised “a session reference that ties to a server log line”. The identifier
-- did come into being — and then stayed in the response header: it was in **no** log line, in
-- **no** table (`grep request_id db/migrations/` = 0 hits) and did not travel any further. The
-- link between “I got an error message” and what the server did existed
-- only via the time of day.
--
-- Four columns and one table close that:
--
--  * `request_id` on the four logs that a request leaves behind. Nullable — what the
--    scheduler, the intake or a startup process writes had no request, and an
--    invented identifier would be worse than none.
--  * `diagnostic_error` as a **rolling** error buffer. It takes in both: 5xx of the server **and**
--    errors from the browser that so far made it nowhere. Retention via the existing
--    retention rules (ADR 0045) — this log ages like any other.

BEGIN;

ALTER TABLE app.application_action_run ADD COLUMN IF NOT EXISTS request_id TEXT;
ALTER TABLE app.workflow_run           ADD COLUMN IF NOT EXISTS request_id TEXT;
ALTER TABLE app.application_event      ADD COLUMN IF NOT EXISTS request_id TEXT;
ALTER TABLE app.ai_run                 ADD COLUMN IF NOT EXISTS request_id TEXT;

-- The thread is read via the identifier, never via a time range — hence one slim index each
-- and none of them unique (one request may trigger several runs).
CREATE INDEX IF NOT EXISTS idx_action_run_request ON app.application_action_run(request_id)
  WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_workflow_run_request ON app.workflow_run(request_id)
  WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_application_event_request ON app.application_event(request_id)
  WHERE request_id IS NOT NULL;
CREATE INDEX IF NOT EXISTS idx_ai_run_request ON app.ai_run(request_id)
  WHERE request_id IS NOT NULL;

-- The error buffer. Deliberately **one** table for server and browser: the question is “what failed
-- last?”, not “where did the code run?”. The origin sits next to it as a column.
CREATE TABLE IF NOT EXISTS app.diagnostic_error (
  id         SERIAL PRIMARY KEY,
  at         TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- 'server' | 'client' — where the error occurred.
  source     VARCHAR(10) NOT NULL,
  request_id TEXT,
  username   VARCHAR(100),
  app_id     INTEGER REFERENCES app.application(id) ON DELETE SET NULL,
  -- Route **pattern** or page slug; never the raw path with query (inputs are in there).
  route      TEXT,
  status     INTEGER,
  code       VARCHAR(60),
  -- Redacted (allowlist + `redact`) before it lands here.
  message    TEXT NOT NULL,
  -- Only the head, not the whole stack: it should show the spot, not be a log.
  stack_head TEXT
);

CREATE INDEX IF NOT EXISTS idx_diagnostic_error_at ON app.diagnostic_error(at DESC);
CREATE INDEX IF NOT EXISTS idx_diagnostic_error_request ON app.diagnostic_error(request_id)
  WHERE request_id IS NOT NULL;

COMMIT;

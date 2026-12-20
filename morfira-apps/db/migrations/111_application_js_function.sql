-- 111_application_js_function.sql
-- Stored computation rules for the `js_transform` step (ADR 0068).
--
-- Why a table instead of inline code in the step: the use case is “an LLM writes the
-- computation rule”. If the code were generated fresh on every run and executed immediately,
-- every run would be attackable — the security audit names exactly this path (S-01): whoever
-- can poison the RAG/user content co-writes the executed code. As a stored artifact
-- the attack surface narrows to **one** reviewable process: generate, inspect, test,
-- save. After that the step only executes what a human has approved.
--
-- Second reason: “deterministic” only becomes true over time through freezing. The same
-- model delivers different code tomorrow; the same stored function does not.
--
-- Follows the table naming hierarchy (application_<child>) and the cascade rule: app-scoped
-- FKs on application(id) carry ON DELETE CASCADE.

CREATE TABLE IF NOT EXISTS app.application_js_function (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  name        VARCHAR(100) NOT NULL,      -- natural key within the app (step reference)
  description TEXT,
  code        TEXT NOT NULL,              -- must define `function transform(input)`
  -- SHA-256 of the code: travels into the audit entry of every run. Without it it could not later be
  -- proven WHICH version produced a result — for a computation rule the core of
  -- traceability.
  code_hash   TEXT NOT NULL,
  -- Sample input for the test run in the editor. The test run is the place where a human
  -- reviews the LLM code before it goes live — without a sample it would stay theory.
  input_example JSONB,
  timeout_ms  INTEGER NOT NULL DEFAULT 1000,
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  created_by  TEXT,
  updated_by  TEXT,
  UNIQUE (app_id, name)
);

CREATE INDEX IF NOT EXISTS idx_application_js_function_app
  ON app.application_js_function(app_id);

-- Migration 009: Workflow-Engine (Phase 11)
-- Event/cron-driven, cross-app orchestration on top of the action engine. `workflow` is a
-- GLOBAL (flat) root type — like `config_schema`/`user_session` deliberately without the `application_`
-- prefix, because a workflow orchestrates across apps (steps carry `targetAppId` in the JSON).
-- Steps live JSON-first inline in `workflow.config` ({ steps: [...], timeoutMs? }) — analogous to
-- `application_action`, hence NO normalized `workflow_step` table.
BEGIN;

CREATE TABLE IF NOT EXISTS app.workflow (
  id             SERIAL PRIMARY KEY,
  name           VARCHAR(100) NOT NULL UNIQUE,
  description    TEXT,
  trigger_type   VARCHAR(20) NOT NULL DEFAULT 'manual',   -- manual|event|cron
  trigger_config JSONB NOT NULL DEFAULT '{}',             -- cron: { intervalSeconds }
  config         JSONB NOT NULL DEFAULT '{"steps":[]}',
  is_active      BOOLEAN NOT NULL DEFAULT true,
  created_by     TEXT,
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Event subscription: matches an emitted domain event (pattern, e.g. `action:*`) to a workflow.
CREATE TABLE IF NOT EXISTS app.workflow_subscription (
  id            SERIAL PRIMARY KEY,
  workflow_id   INTEGER NOT NULL REFERENCES app.workflow(id) ON DELETE CASCADE,
  event_pattern TEXT NOT NULL,
  filter_config JSONB NOT NULL DEFAULT '{}',   -- e.g. { appId, actionId }
  is_active     BOOLEAN NOT NULL DEFAULT true,
  created_at    TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Run instance of a workflow.
CREATE TABLE IF NOT EXISTS app.workflow_run (
  id           SERIAL PRIMARY KEY,
  workflow_id  INTEGER NOT NULL REFERENCES app.workflow(id) ON DELETE CASCADE,
  status       VARCHAR(20) NOT NULL DEFAULT 'pending',  -- running|success|error|aborted
  started_by   TEXT,
  context      JSONB NOT NULL DEFAULT '{}',
  error        TEXT,
  started_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at  TIMESTAMPTZ
);

-- Result of a single workflow step within a run.
CREATE TABLE IF NOT EXISTS app.workflow_run_step (
  id           SERIAL PRIMARY KEY,
  run_id       INTEGER NOT NULL REFERENCES app.workflow_run(id) ON DELETE CASCADE,
  step_index   INTEGER NOT NULL,
  step_type    VARCHAR(50) NOT NULL,
  status       VARCHAR(20) NOT NULL DEFAULT 'pending',   -- success|error|skipped
  output       JSONB,
  error        TEXT,
  started_at   TIMESTAMPTZ,
  finished_at  TIMESTAMPTZ
);

CREATE INDEX IF NOT EXISTS idx_workflow_subscription_active
  ON app.workflow_subscription(is_active) WHERE is_active = true;
CREATE INDEX IF NOT EXISTS idx_workflow_run_workflow ON app.workflow_run(workflow_id);
CREATE INDEX IF NOT EXISTS idx_workflow_run_step_run ON app.workflow_run_step(run_id);

COMMIT;

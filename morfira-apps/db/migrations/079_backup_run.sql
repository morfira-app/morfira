-- 079_backup_run.sql
-- Backup scheduler in the software (ADR 0046): log per
-- backup run. Like retention_run a flat cross-cutting table (no app parent) — the
-- backup covers the whole instance (DB of both schemas + resources), not one app. The
-- log supports monitoring the backup age: a backup whose absence nobody
-- notices does not exist.

CREATE TABLE IF NOT EXISTS app.backup_run (
  id          SERIAL PRIMARY KEY,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  status      VARCHAR(20) NOT NULL DEFAULT 'running',  -- running|success|error
  directory   TEXT,                                    -- target folder (autarki-<timestamp>)
  size_bytes  BIGINT,                                  -- total size of the backup
  started_by  VARCHAR(100),                            -- 'system:backup' | 'user:<name>'
  error       TEXT
);

CREATE INDEX IF NOT EXISTS idx_backup_run_started ON app.backup_run(started_at DESC);

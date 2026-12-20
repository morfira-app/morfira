-- 078_retention_policy.sql
-- Deletion concept (ADR 0045): declarative retention rules per “table” — record-store collections
-- (user data) or curated system tables. When the period expires, records are deleted, archived or
-- anonymized; every run is verifiable via retention_run (deletion proof). Cross-cutting tables
-- deliberately without the application_ prefix (like audit_log/instance_setting), because a policy
-- can also address system tables that are not app-scoped.

CREATE TABLE IF NOT EXISTS app.retention_policy (
  id             SERIAL PRIMARY KEY,
  target_kind    VARCHAR(20) NOT NULL,     -- 'records' (app collection) | 'system' (catalog table)
  app_id         INTEGER REFERENCES app.application(id) ON DELETE CASCADE,  -- only for 'records'
  collection     TEXT,                     -- only for 'records' (= application_record.collection)
  system_table   TEXT,                     -- only for 'system' (key from SYSTEM_RETENTION_TARGETS)
  date_field     TEXT NOT NULL DEFAULT 'created_at',  -- date anchor: created_at | updated_at | data field
  retention_days INTEGER NOT NULL CHECK (retention_days >= 1),
  action         VARCHAR(20) NOT NULL,     -- 'delete' | 'archive' | 'anonymize' (registry key)
  action_config  JSONB NOT NULL DEFAULT '{}'::jsonb,  -- anonymize: { fields: [...], strategy }
  note           TEXT,                     -- purpose/legal basis of the period (deletion concept docs)
  is_active      BOOLEAN NOT NULL DEFAULT false,      -- newly created policies start inactive
  created_by     VARCHAR(100),
  created_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at     TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  -- Target consistency: records needs app + collection, system needs the catalog key.
  CONSTRAINT retention_policy_target_ck CHECK (
    (target_kind = 'records' AND app_id IS NOT NULL AND collection IS NOT NULL)
    OR (target_kind = 'system' AND system_table IS NOT NULL)
  )
);

CREATE INDEX IF NOT EXISTS idx_retention_policy_app ON app.retention_policy(app_id);

-- Log per execution — the deletion proof (itself limitable via a system target).
CREATE TABLE IF NOT EXISTS app.retention_run (
  id          SERIAL PRIMARY KEY,
  policy_id   INTEGER NOT NULL REFERENCES app.retention_policy(id) ON DELETE CASCADE,
  started_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  finished_at TIMESTAMPTZ,
  status      VARCHAR(20) NOT NULL DEFAULT 'running',  -- running|success|error
  affected    INTEGER NOT NULL DEFAULT 0,              -- rows handled (deleted/archived/anonymized)
  started_by  VARCHAR(100),                            -- 'system:retention' | 'user:<name>'
  error       TEXT
);

CREATE INDEX IF NOT EXISTS idx_retention_run_policy ON app.retention_run(policy_id, started_at DESC);

-- Target of the archive action: structure like application_record, but cold — deliberately without
-- a GIN index and without a unique constraint on record_key (restore + re-archiving may keep
-- historical versions).
CREATE TABLE IF NOT EXISTS app.application_record_archive (
  id          SERIAL PRIMARY KEY,
  app_id      INTEGER NOT NULL REFERENCES app.application(id) ON DELETE CASCADE,
  collection  TEXT NOT NULL,
  record_key  TEXT NOT NULL,
  data        JSONB NOT NULL DEFAULT '{}'::jsonb,
  created_at  TIMESTAMPTZ NOT NULL,
  updated_at  TIMESTAMPTZ NOT NULL,
  archived_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  policy_id   INTEGER REFERENCES app.retention_policy(id) ON DELETE SET NULL
);

CREATE INDEX IF NOT EXISTS idx_application_record_archive_app_collection
  ON app.application_record_archive(app_id, collection);

-- Idempotency marker of the anonymize action: handled records are marked instead of moving
-- updated_at (that would distort other periods with an updated_at anchor).
ALTER TABLE app.application_record ADD COLUMN IF NOT EXISTS anonymized_at TIMESTAMPTZ;

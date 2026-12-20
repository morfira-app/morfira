-- 035_action_step_type_manifest.sql
-- G7 v2: runtime plugin loader for action step types (codeless macro steps). A manifest defines
-- a **derived** step type as pure data: declared `params` (input fields) + a `body`
-- of existing core steps that reference `${vars.<param>}`. At runtime the one generic
-- `macro` step (part of the step union) expands the manifest and runs the body steps linearly
-- on the same transaction. Deliberately NO code slot (no eval), no branching/recursion in the body.
-- Flat cross-cutting table (global, like element_type_manifest/config_schema).

CREATE TABLE IF NOT EXISTS app.action_step_type_manifest (
  id          SERIAL PRIMARY KEY,
  type_key    TEXT NOT NULL UNIQUE,        -- snake_case key of the macro type (e.g. archive_contact)
  label       TEXT NOT NULL,
  description TEXT,
  params      JSONB NOT NULL DEFAULT '[]'::jsonb,  -- [{ key, label, default? }]
  body        JSONB NOT NULL DEFAULT '[]'::jsonb,  -- [coreStep, …] (reference ${vars.<param>})
  is_active   BOOLEAN NOT NULL DEFAULT true,
  created_by  TEXT NOT NULL,
  created_at  TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at  TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

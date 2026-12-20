-- 047_skill.sql
-- Stage A (AGENTIC_LOWCODE_ROADMAP AL1, ADR 0032): `skill` is a **third flat root type**
-- (next to `application` and `workflow`) — instance-wide, because one skill can extend several apps.
-- A skill is a versioned bundle of **declarative** seam artifacts (`manifest.provides[]`) plus
-- a permission declaration (`manifest.requires[]` → `skill_grant`, placeholder in AL1, enforced in
-- AL3). Installation applies the `provides` transactionally through the **existing**
-- manifest paths (element_type_manifest / action_step_type_manifest) — NO code in the manifest, no
-- second apply mechanism, no eval. Flat cross-cutting table (global, like workflow).

CREATE TABLE IF NOT EXISTS app.skill (
  id           SERIAL PRIMARY KEY,
  key          TEXT NOT NULL UNIQUE,           -- kebab-case skill key (e.g. geocode-addresses)
  name         TEXT NOT NULL,
  version      TEXT NOT NULL,                  -- semver of the skill (from manifest.meta.version)
  description  TEXT,
  author       TEXT,
  source       TEXT NOT NULL DEFAULT 'manual', -- manual | agent | catalog (origin)
  status       TEXT NOT NULL DEFAULT 'draft',  -- draft | active (apply happens only on activation)
  manifest     JSONB NOT NULL,                 -- complete, validated skill manifest
  signature    TEXT,                           -- optional (provenance, enforced in AL4)
  installed_at TIMESTAMPTZ,                    -- set on activation (apply)
  installed_by TEXT,
  created_by   TEXT NOT NULL,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  updated_at   TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

-- Version snapshot per activation/update (G4 convention, shared config-versioning.ts helper).
CREATE TABLE IF NOT EXISTS app.skill_version (
  id         SERIAL PRIMARY KEY,
  skill_id   INTEGER NOT NULL REFERENCES app.skill(id) ON DELETE CASCADE,
  version    INTEGER NOT NULL,                 -- monotonic snapshot number (not the semver)
  snapshot   JSONB NOT NULL,                   -- { manifest, version }
  created_by TEXT NOT NULL,
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW(),
  comment    TEXT,
  UNIQUE (skill_id, version)
);

-- One granted capability per row (from manifest.requires[]). AL1: declaration without enforcement;
-- enforcement at the existing guards (RBAC/SSRF/read-only/resolveSecret) comes in AL3.
CREATE TABLE IF NOT EXISTS app.skill_grant (
  id         SERIAL PRIMARY KEY,
  skill_id   INTEGER NOT NULL REFERENCES app.skill(id) ON DELETE CASCADE,
  capability TEXT NOT NULL,                    -- e.g. seam:register:action-step-macro
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_skill_grant_skill ON app.skill_grant(skill_id);
CREATE INDEX IF NOT EXISTS idx_skill_status ON app.skill(status);

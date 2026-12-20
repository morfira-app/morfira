-- Migration 106: MCP accesses as data — one access per consuming project.
--
-- Why at all: the MCP endpoint was so far behind **one** env token (`APPS_MCP_TOKEN`).
-- That works for the suite-internal path (Core's agent uses Apps as its hands, P6), but not for
-- external projects: a shared secret cannot be revoked individually, never expires and
-- never answers the question “who read that?”. An access is therefore a row here.
--
-- Why a flat root type (`mcp_client`, not `application_mcp_client`): an access applies
-- instance-wide and can span several apps — the same reasoning as for `workflow` (cross-app)
-- and `skill` (instance-wide). Hence also **no** FK on `application(id)` and so no
-- CASCADE rule: the assignment is an allowlist in the JSONB, because deleting an app should not
-- delete an access that still serves three other apps.
--
-- Why hashed: the plain-text token is shown exactly once and cannot be restored afterwards —
-- mirrored on Core's `api_keys` (ADR-010), so the suite has one pattern and
-- not two. A ciphertext would be wrong here: nobody ever needs to read the token back.
--
-- Why soft delete (`revoked_at`) instead of DELETE: a revoked access must remain resolvable in old
-- audit entries. A log whose originator has vanished no longer
-- answers the question it was written for.
BEGIN;

CREATE TABLE IF NOT EXISTS app.mcp_client (
  id           SERIAL PRIMARY KEY,
  name         TEXT NOT NULL,
  token_hash   TEXT NOT NULL UNIQUE,
  scopes       JSONB NOT NULL DEFAULT '[]'::jsonb,
  -- Empty array = all apps that have released MCP tools (AGENT_TOOLS_ENABLED).
  -- Filled = exclusively these app IDs, in addition to the app opt-in.
  app_ids      JSONB NOT NULL DEFAULT '[]'::jsonb,
  is_active    BOOLEAN NOT NULL DEFAULT true,
  expires_at   TIMESTAMPTZ,
  last_used_at TIMESTAMPTZ,
  created_at   TIMESTAMPTZ NOT NULL DEFAULT now(),
  revoked_at   TIMESTAMPTZ
);

-- The lookup runs exclusively via the hash; UNIQUE already brings the index along.
-- Additionally a partial index for the management list (active accesses first).
CREATE INDEX IF NOT EXISTS mcp_client_active_idx
  ON app.mcp_client (name)
  WHERE revoked_at IS NULL;

COMMIT;

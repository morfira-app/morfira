-- 217 — Bind an MCP account to a role (ADR 0331).
--
-- An MCP account has no person; it triggers the actions of the pages “like an editor” of all
-- pages (ADR 0254). That stays the default (E10a). Optionally the operator now names a
-- role: then MCP offers, in every app of the account, only the actions of the pages that this
-- role sees, and only up to its level. If the role does not exist in an app, MCP
-- offers nothing there.
--
-- A name, no foreign key: roles belong to one app each, an account spans several.

BEGIN;

ALTER TABLE app.mcp_client ADD COLUMN IF NOT EXISTS fachrolle VARCHAR(64);

COMMIT;

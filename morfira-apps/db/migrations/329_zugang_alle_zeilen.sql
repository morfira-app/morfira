-- 329_zugang_alle_zeilen.sql
-- Row rules and MCP accesses without a person (ADR 0627).
--
-- A project's access and the house key stand for no person. A table with a row rule (migration 328)
-- shows such an access no row — otherwise the agent of a project would be the way around the rule.
-- The instance admin can give one access “all rows” explicitly; that is this column. A personal
-- access never carries it: its person's rows apply (the backend ignores the column there).

BEGIN;

ALTER TABLE app.mcp_client
  ADD COLUMN IF NOT EXISTS alle_zeilen BOOLEAN NOT NULL DEFAULT false;

COMMENT ON COLUMN app.mcp_client.alle_zeilen IS
  'Access without a person reads every row of tables with a row rule (ADR 0627, E9). Default: none.';

COMMIT;

-- Migration 189: own retention period for the read accesses of the MCP accounts (ADR 0254,
-- security review MCP S-24).
--
-- Every MCP call writes an audit entry (ADR 0063). Reading (`mcp_read`), with an
-- active foreign agent, these are thousands of routine rows; without a period of their own they lie around for a year next to
-- the entries one looks for in an emergency. 90 days from the factory — like action and workflow runs.
-- Writing MCP entries (`mcp_write`) stay under the general period of the audit log.
-- Idempotent and with operator precedence like mig. 080: only if no rule exists for the target yet.

BEGIN;

INSERT INTO app.retention_policy
  (target_kind, system_table, retention_days, action, note, is_active, created_by)
SELECT 'system', 'mcp_read_audit', 90, 'delete',
       'Ab-Werk-Regel (ADR 0254): Lesezugriffe der MCP-Zugänge nach 90 Tagen löschen.',
       true, 'system:factory-default'
WHERE NOT EXISTS (
  SELECT 1 FROM app.retention_policy p
  WHERE p.target_kind = 'system' AND p.system_table = 'mcp_read_audit'
);

COMMIT;

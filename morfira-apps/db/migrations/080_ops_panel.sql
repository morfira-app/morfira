-- Migration 080: operations panel + housekeeping out of the box (ADR 0047)
--
-- (a) Intake channels log their last poll (last_polled_at/last_error) — the basis of the
--     “intake backlog” metric in the operations panel and of proactive alerts. So far
--     poll errors only landed in the server console, which nobody reads at the target customer (mid-market without IT).
--
-- (b) Out-of-the-box retention rules for the system tables (deletion concept ADR 0045): disks
--     filling up are the most common creeping cause of death of unattended installations. Deliberately
--     conservative periods; `application_record_history` is left out (business data — the period
--     is an operator decision). Idempotent + operator precedence: per system target only if
--     there is NO policy yet (active or inactive).

BEGIN;

ALTER TABLE app.application_intake
  ADD COLUMN IF NOT EXISTS last_polled_at TIMESTAMPTZ,
  ADD COLUMN IF NOT EXISTS last_error     TEXT;

INSERT INTO app.retention_policy
  (target_kind, system_table, retention_days, action, note, is_active, created_by)
SELECT 'system', v.system_table, v.retention_days, 'delete', v.note, true, 'system:factory-default'
FROM (VALUES
  ('action_runs',    90,  'Ab-Werk-Regel (Betriebskonzept Stufe 1): abgeschlossene Action-Läufe nach 90 Tagen löschen.'),
  ('workflow_runs',  90,  'Ab-Werk-Regel (Betriebskonzept Stufe 1): abgeschlossene Workflow-Läufe nach 90 Tagen löschen.'),
  ('events',         60,  'Ab-Werk-Regel (Betriebskonzept Stufe 1): Event-Log nach 60 Tagen löschen.'),
  ('notifications',  90,  'Ab-Werk-Regel (Betriebskonzept Stufe 1): Benachrichtigungen nach 90 Tagen löschen.'),
  ('audit_log',      365, 'Ab-Werk-Regel (Betriebskonzept Stufe 1): Audit-Log nach 1 Jahr löschen (Speicherbegrenzung, DSGVO Art. 5 (1) e).'),
  ('retention_runs', 365, 'Ab-Werk-Regel (Betriebskonzept Stufe 1): Löschnachweis-Protokoll nach 1 Jahr löschen.')
) AS v(system_table, retention_days, note)
WHERE NOT EXISTS (
  SELECT 1 FROM app.retention_policy p
  WHERE p.target_kind = 'system' AND p.system_table = v.system_table
);

COMMIT;

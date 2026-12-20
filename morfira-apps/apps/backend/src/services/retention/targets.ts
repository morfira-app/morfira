/**
 * Curated catalog of the system table targets of the deletion concept (ADR 0045). A `system` policy
 * references an entry via its stable `key` — never a free table name (the
 * table/column names here are code, not user input, and may therefore be interpolated into the SQL).
 * New system target = new entry here, no runner change.
 */
export interface SystemRetentionTarget {
  /** Stable key (retention_policy.system_table). */
  key: string;
  /** Qualifizierter Tabellenname. */
  table: string;
  /** Column against which the period is measured. */
  dateColumn: string;
  /** Additional due condition — e.g. never delete running/waiting runs. */
  extraWhere?: string;
  /**
   * Delete via a function instead of `DELETE` (ADR 0320): `$1` cutoff date, `$2` portion size, result
   * `n`. The runtime role may only append to history and audit log; the functions of
   * migration 211 delete and leave protected records in place.
   */
  purge?: string;
}

export const SYSTEM_RETENTION_TARGETS: readonly SystemRetentionTarget[] = [
  {
    key: 'action_runs',
    table: 'app.application_action_run',
    dateColumn: 'started_at',
    extraWhere: "status NOT IN ('pending', 'running')",
  },
  {
    key: 'workflow_runs',
    table: 'app.workflow_run',
    dateColumn: 'started_at',
    extraWhere: "status NOT IN ('pending', 'running', 'waiting')",
  },
  { key: 'events', table: 'app.application_event', dateColumn: 'created_at' },
  { key: 'notifications', table: 'app.application_notification', dateColumn: 'created_at' },
  {
    key: 'audit_log',
    table: 'app.audit_log',
    dateColumn: 'created_at',
    purge: 'SELECT app.audit_log_purge_before($1, NULL, $2) AS n',
  },
  // The read accesses of the MCP connections (review S-24, ADR 0254): an active foreign agent produces
  // thousands of routine rows between which the entries being looked for disappear. A separate, shorter
  // period; write accesses (`mcp_write`) stay in the general audit log.
  {
    key: 'mcp_read_audit',
    table: 'app.audit_log',
    dateColumn: 'created_at',
    extraWhere: "action = 'mcp_read'",
    purge: "SELECT app.audit_log_purge_before($1, 'mcp_read', $2) AS n",
  },
  {
    key: 'record_history',
    table: 'app.application_record_history',
    dateColumn: 'changed_at',
    purge: 'SELECT app.history_purge_before($1, $2) AS n',
  },
  {
    key: 'diagnostic_errors',
    table: 'app.diagnostic_error',
    dateColumn: 'at',
  },
  // The AI usage record (ADR 0180) grows with every model call. A later quota
  // needs only the current day, the view the last 30 days — older rows may be removed by a rule
  // that the operator creates.
  { key: 'ai_usage', table: 'app.ai_usage', dateColumn: 'created_at' },
  // Log of the connector calls (ADR 0446): the service itself keeps 90 days at most; a
  // rule of the operator can keep it shorter.
  { key: 'connector_calls', table: 'app.connector_aufruf', dateColumn: 'zeit' },
  {
    key: 'retention_runs',
    table: 'app.retention_run',
    dateColumn: 'started_at',
    extraWhere: "status <> 'running'",
  },
];

export function getSystemTarget(key: string): SystemRetentionTarget | undefined {
  return SYSTEM_RETENTION_TARGETS.find((t) => t.key === key);
}

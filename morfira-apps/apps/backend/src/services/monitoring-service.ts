import { pool } from '../db/pool.js';
import { getConnectionStats } from './sse-manager.js';
import { fehlerFuer, type SchrittFehlerInfo } from './schritt-fehler.js';

/**
 * Monitoring / Observability (R8). Read-only, aggregated ops view derived entirely from the
 * existing run/audit tables — no own state, no schema beyond the perf indexes in migration 040.
 * Everything is scoped by a fixed time range; an optional `appId` narrows the action-scoped data
 * (workflows are cross-app and only appear in the global, unfiltered view, ADR 0019).
 */

export type MonitoringRange = '1h' | '24h' | '7d' | '30d';

/** Range → SQL fragments. Values come from this fixed whitelist, never from request input,
 *  so interpolating them into the query text is safe (no injection surface). */
const RANGES: Record<MonitoringRange, { interval: string; trunc: string }> = {
  '1h': { interval: '1 hour', trunc: 'minute' },
  '24h': { interval: '24 hours', trunc: 'hour' },
  '7d': { interval: '7 days', trunc: 'day' },
  '30d': { interval: '30 days', trunc: 'day' },
};

export function parseRange(value: unknown): MonitoringRange {
  return value === '1h' || value === '7d' || value === '30d' ? value : '24h';
}

const ERROR_STATES = `('error','aborted')`;

interface StatusCount {
  status: string;
  count: number;
}

interface RunSummary {
  total: number;
  success: number;
  error: number;
  running: number;
  /** Created, not yet started (query trigger, ADR 0445) — not counted as “running” (K6). */
  pending: number;
  avgMs: number;
}

interface TimeBucket {
  bucket: string;
  actionSuccess: number;
  actionError: number;
  workflowSuccess: number;
  workflowError: number;
}

export interface MonitoringOverview {
  range: MonitoringRange;
  appId: number | null;
  generatedAt: string;
  actions: RunSummary;
  workflows: RunSummary;
  auditCount: number;
  sse: { users: number; connections: number };
  actionRunsByStatus: StatusCount[];
  workflowRunsByStatus: StatusCount[];
  timeSeries: TimeBucket[];
  byApp: { appId: number; appName: string; total: number; errors: number }[];
  topFailingActions: {
    actionId: number;
    name: string;
    appId: number;
    appName: string;
    errors: number;
    total: number;
  }[];
  slowestActions: { actionId: number; name: string; avgMs: number; runs: number }[];
  stepFailures: { kind: string; stepType: string; count: number }[];
  auditByAction: { action: string; count: number }[];
  auditByUser: { username: string; count: number }[];
  recentFailures: {
    kind: string;
    id: number;
    appId: number | null;
    appName: string | null;
    objectName: string | null;
    status: string;
    error: string | null;
    startedAt: string | null;
    finishedAt: string | null;
    durationMs: number | null;
  }[];
}

function num(value: unknown): number {
  return typeof value === 'number' ? value : Number(value ?? 0);
}

function numOrNull(value: unknown): number | null {
  if (value == null) return null;
  const n = Number(value);
  return Number.isNaN(n) ? null : n;
}

function iso(value: unknown): string | null {
  return value instanceof Date ? value.toISOString() : value == null ? null : String(value);
}

function summary(row: Record<string, unknown> | undefined): RunSummary {
  return {
    total: num(row?.['total']),
    success: num(row?.['success']),
    error: num(row?.['error']),
    running: num(row?.['running']),
    pending: num(row?.['pending']),
    avgMs: num(row?.['avg_ms']),
  };
}

/** Aggregates the whole overview in one round of parallel queries. */
export async function getMonitoringOverview(
  range: MonitoringRange,
  appId: number | null
): Promise<MonitoringOverview> {
  const { interval, trunc } = RANGES[range];
  // $1 = appId (or NULL). Action-scoped queries use `($1 IS NULL OR app_id = $1)`;
  // cross-app workflow queries are gated with `$1::int IS NULL` so an app-scoped view hides them.
  const p = [appId];

  const summarySql = (table: 'application_action_run' | 'workflow_run', scoped: boolean) => `
    SELECT
      COUNT(*)::int AS total,
      COUNT(*) FILTER (WHERE status = 'success')::int AS success,
      COUNT(*) FILTER (WHERE status IN ${ERROR_STATES})::int AS error,
      COUNT(*) FILTER (WHERE status = 'running')::int AS running,
      COUNT(*) FILTER (WHERE status = 'pending')::int AS pending,
      COALESCE(AVG(EXTRACT(EPOCH FROM (finished_at - started_at)) * 1000)
        FILTER (WHERE finished_at IS NOT NULL), 0)::int AS avg_ms
    FROM app.${table}
    WHERE started_at > NOW() - INTERVAL '${interval}'
      AND ${scoped ? '($1::int IS NULL OR app_id = $1)' : '$1::int IS NULL'}
      ${table === 'application_action_run' ? 'AND NOT dry_run' : ''}`;

  const [
    actionSummary,
    workflowSummary,
    auditCount,
    actionByStatus,
    workflowByStatus,
    actionSeries,
    workflowSeries,
    byApp,
    topFailing,
    slowest,
    actionStepFailures,
    workflowStepFailures,
    auditByAction,
    auditByUser,
    recentFailures,
  ] = await Promise.all([
    pool.query(summarySql('application_action_run', true), p),
    pool.query(summarySql('workflow_run', false), p),
    pool.query(
      `SELECT COUNT(*)::int AS count FROM app.audit_log
       WHERE created_at > NOW() - INTERVAL '${interval}' AND ($1::int IS NULL OR app_id = $1)`,
      p
    ),
    pool.query(
      `SELECT status, COUNT(*)::int AS count FROM app.application_action_run
       WHERE started_at > NOW() - INTERVAL '${interval}' AND ($1::int IS NULL OR app_id = $1)
         AND NOT dry_run
       GROUP BY status`,
      p
    ),
    pool.query(
      `SELECT status, COUNT(*)::int AS count FROM app.workflow_run
       WHERE started_at > NOW() - INTERVAL '${interval}' AND $1::int IS NULL
       GROUP BY status`,
      p
    ),
    pool.query(
      `SELECT date_trunc('${trunc}', started_at) AS bucket,
        COUNT(*) FILTER (WHERE status = 'success')::int AS success,
        COUNT(*) FILTER (WHERE status IN ${ERROR_STATES})::int AS error
       FROM app.application_action_run
       WHERE started_at > NOW() - INTERVAL '${interval}' AND ($1::int IS NULL OR app_id = $1)
         AND NOT dry_run
       GROUP BY 1 ORDER BY 1`,
      p
    ),
    pool.query(
      `SELECT date_trunc('${trunc}', started_at) AS bucket,
        COUNT(*) FILTER (WHERE status = 'success')::int AS success,
        COUNT(*) FILTER (WHERE status IN ${ERROR_STATES})::int AS error
       FROM app.workflow_run
       WHERE started_at > NOW() - INTERVAL '${interval}' AND $1::int IS NULL
       GROUP BY 1 ORDER BY 1`,
      p
    ),
    pool.query(
      `SELECT r.app_id, a.name AS app_name,
        COUNT(*)::int AS total,
        COUNT(*) FILTER (WHERE r.status IN ${ERROR_STATES})::int AS errors
       FROM app.application_action_run r
       JOIN app.application a ON a.id = r.app_id
       WHERE r.started_at > NOW() - INTERVAL '${interval}' AND ($1::int IS NULL OR r.app_id = $1)
         AND NOT r.dry_run
       GROUP BY r.app_id, a.name ORDER BY total DESC LIMIT 20`,
      p
    ),
    pool.query(
      `SELECT r.action_id, act.name, r.app_id, a.name AS app_name,
        COUNT(*) FILTER (WHERE r.status IN ${ERROR_STATES})::int AS errors,
        COUNT(*)::int AS total
       FROM app.application_action_run r
       JOIN app.application_action act ON act.id = r.action_id
       JOIN app.application a ON a.id = r.app_id
       WHERE r.started_at > NOW() - INTERVAL '${interval}' AND ($1::int IS NULL OR r.app_id = $1)
         AND NOT r.dry_run
       GROUP BY r.action_id, act.name, r.app_id, a.name
       HAVING COUNT(*) FILTER (WHERE r.status IN ${ERROR_STATES}) > 0
       ORDER BY errors DESC LIMIT 10`,
      p
    ),
    pool.query(
      `SELECT r.action_id, act.name,
        AVG(EXTRACT(EPOCH FROM (r.finished_at - r.started_at)) * 1000)::int AS avg_ms,
        COUNT(*)::int AS runs
       FROM app.application_action_run r
       JOIN app.application_action act ON act.id = r.action_id
       WHERE r.finished_at IS NOT NULL AND r.started_at > NOW() - INTERVAL '${interval}'
         AND ($1::int IS NULL OR r.app_id = $1)
       GROUP BY r.action_id, act.name ORDER BY avg_ms DESC LIMIT 10`,
      p
    ),
    pool.query(
      `SELECT s.step_type, COUNT(*)::int AS count
       FROM app.application_action_run_step s
       JOIN app.application_action_run r ON r.id = s.run_id
       WHERE s.status = 'error' AND r.started_at > NOW() - INTERVAL '${interval}'
         AND ($1::int IS NULL OR r.app_id = $1)
       GROUP BY s.step_type ORDER BY count DESC LIMIT 15`,
      p
    ),
    pool.query(
      `SELECT s.step_type, COUNT(*)::int AS count
       FROM app.workflow_run_step s
       JOIN app.workflow_run r ON r.id = s.run_id
       WHERE s.status = 'error' AND r.started_at > NOW() - INTERVAL '${interval}' AND $1::int IS NULL
       GROUP BY s.step_type ORDER BY count DESC LIMIT 15`,
      p
    ),
    pool.query(
      `SELECT action, COUNT(*)::int AS count FROM app.audit_log
       WHERE created_at > NOW() - INTERVAL '${interval}' AND ($1::int IS NULL OR app_id = $1)
       GROUP BY action ORDER BY count DESC LIMIT 12`,
      p
    ),
    pool.query(
      `SELECT username, COUNT(*)::int AS count FROM app.audit_log
       WHERE created_at > NOW() - INTERVAL '${interval}' AND ($1::int IS NULL OR app_id = $1)
       GROUP BY username ORDER BY count DESC LIMIT 10`,
      p
    ),
    pool.query(
      `SELECT 'action' AS kind, r.id, r.app_id, a.name AS app_name, act.name AS object_name,
        r.status, r.error, r.started_at, r.finished_at,
        EXTRACT(EPOCH FROM (r.finished_at - r.started_at)) * 1000 AS duration_ms
       FROM app.application_action_run r
       JOIN app.application_action act ON act.id = r.action_id
       JOIN app.application a ON a.id = r.app_id
       WHERE r.status IN ${ERROR_STATES} AND ($1::int IS NULL OR r.app_id = $1) AND NOT r.dry_run
       UNION ALL
       SELECT 'workflow' AS kind, r.id, NULL AS app_id, NULL AS app_name, wf.name AS object_name,
        r.status, r.error, r.started_at, r.finished_at,
        EXTRACT(EPOCH FROM (r.finished_at - r.started_at)) * 1000 AS duration_ms
       FROM app.workflow_run r
       JOIN app.workflow wf ON wf.id = r.workflow_id
       WHERE r.status IN ${ERROR_STATES} AND $1::int IS NULL
       ORDER BY started_at DESC NULLS LAST LIMIT 25`,
      p
    ),
  ]);

  // Merge action + workflow time series into a single bucket-keyed list (sparse → keyed map).
  const seriesMap = new Map<string, TimeBucket>();
  const bucketKey = (b: unknown) => (b instanceof Date ? b.toISOString() : String(b));
  for (const row of actionSeries.rows) {
    const key = bucketKey(row['bucket']);
    seriesMap.set(key, {
      bucket: key,
      actionSuccess: num(row['success']),
      actionError: num(row['error']),
      workflowSuccess: 0,
      workflowError: 0,
    });
  }
  for (const row of workflowSeries.rows) {
    const key = bucketKey(row['bucket']);
    const existing = seriesMap.get(key) ?? {
      bucket: key,
      actionSuccess: 0,
      actionError: 0,
      workflowSuccess: 0,
      workflowError: 0,
    };
    existing.workflowSuccess = num(row['success']);
    existing.workflowError = num(row['error']);
    seriesMap.set(key, existing);
  }
  const timeSeries = [...seriesMap.values()].sort((a, b) => a.bucket.localeCompare(b.bucket));

  const stepFailures = [
    ...actionStepFailures.rows.map((r) => ({
      kind: 'action',
      stepType: r['step_type'] as string,
      count: num(r['count']),
    })),
    ...workflowStepFailures.rows.map((r) => ({
      kind: 'workflow',
      stepType: r['step_type'] as string,
      count: num(r['count']),
    })),
  ].sort((a, b) => b.count - a.count);

  return {
    range,
    appId,
    generatedAt: new Date().toISOString(),
    actions: summary(actionSummary.rows[0]),
    workflows: summary(workflowSummary.rows[0]),
    auditCount: num(auditCount.rows[0]?.['count']),
    sse: getConnectionStats(),
    actionRunsByStatus: actionByStatus.rows.map((r) => ({
      status: r['status'] as string,
      count: num(r['count']),
    })),
    workflowRunsByStatus: workflowByStatus.rows.map((r) => ({
      status: r['status'] as string,
      count: num(r['count']),
    })),
    timeSeries,
    byApp: byApp.rows.map((r) => ({
      appId: num(r['app_id']),
      appName: r['app_name'] as string,
      total: num(r['total']),
      errors: num(r['errors']),
    })),
    topFailingActions: topFailing.rows.map((r) => ({
      actionId: num(r['action_id']),
      name: r['name'] as string,
      appId: num(r['app_id']),
      appName: r['app_name'] as string,
      errors: num(r['errors']),
      total: num(r['total']),
    })),
    slowestActions: slowest.rows.map((r) => ({
      actionId: num(r['action_id']),
      name: r['name'] as string,
      avgMs: num(r['avg_ms']),
      runs: num(r['runs']),
    })),
    stepFailures,
    auditByAction: auditByAction.rows.map((r) => ({
      action: r['action'] as string,
      count: num(r['count']),
    })),
    auditByUser: auditByUser.rows.map((r) => ({
      username: r['username'] as string,
      count: num(r['count']),
    })),
    recentFailures: recentFailures.rows.map((r) => ({
      kind: r['kind'] as string,
      id: num(r['id']),
      appId: numOrNull(r['app_id']),
      appName: (r['app_name'] as string | null) ?? null,
      objectName: (r['object_name'] as string | null) ?? null,
      status: r['status'] as string,
      error: (r['error'] as string | null) ?? null,
      startedAt: iso(r['started_at']),
      finishedAt: iso(r['finished_at']),
      durationMs: numOrNull(r['duration_ms']),
    })),
  };
}

export interface RunDetail {
  kind: 'action' | 'workflow';
  id: number;
  objectName: string | null;
  appId: number | null;
  appName: string | null;
  status: string;
  startedBy: string | null;
  /**
   * The identifier of the run (`request_id`, ADR 0144/0466) — the thread to the request, events and
   * the traces in the core. Runs from before ADR 0466 triggered by schedule or event have none.
   */
  requestId: string | null;
  /** What the run consumed in AI (ADR 0466) — admins only (ADR 0463: costs are an admin view). */
  ki?: LaufKi;
  error: string | null;
  /** Parts of a structured error (ADR 0440) — `gegenstelle` for admins only. */
  errorInfo?: SchrittFehlerInfo;
  startedAt: string | null;
  finishedAt: string | null;
  durationMs: number | null;
  steps: {
    stepIndex: number;
    stepType: string;
    nodeId: string | null;
    status: string;
    error: string | null;
    errorInfo?: SchrittFehlerInfo;
    output: unknown;
    /** Workflow: what the step changed in the variables (ADR 0414). */
    varsDiff?: unknown;
    startedAt: string | null;
    finishedAt: string | null;
    durationMs: number | null;
  }[];
  /** Workflow: snapshot of the variables at the end or at the wait point (ADR 0414). */
  vars?: unknown;
  /** Workflow: the records the run changed — from the history (ADR 0414). */
  changedRecords?: ChangedRecord[];
}

/**
 * The AI calls of a run from `ai_usage` (ADR 0466): counted via the run's column, not via the
 * identifier — one request often starts several runs, and each would otherwise bear the costs of all.
 */
export interface LaufKi {
  /** Calls in total (including failed ones). */
  aufrufe: number;
  /** Of those, to the connection to the core — only then is there something to see there. */
  anCore: number;
  /** Calls without an amount (no price known). */
  ohnePreis: number;
  /** Costs per currency, as stored. */
  kosten: { currency: string; amount: number }[];
}

/** A run with this identifier — for the jump back from the core (ADR 0466). */
export interface LaufMitKennung {
  kind: 'action' | 'workflow';
  id: number;
  objectName: string | null;
  status: string;
  startedAt: string | null;
}

/** The search by identifier names at most this many runs (one request, few runs). */
const LAEUFE_JE_KENNUNG = 20;

/**
 * The runs that carry this identifier — actions and workflows, oldest first (ADR 0466). For the target
 * `?tab=monitoring&rid=…` that the core administration jumps to from traces and agent runs: whether
 * the identifier belongs to a run in Morfira, only Morfira knows; the core has no way here.
 */
export async function laeufeMitKennung(requestId: string): Promise<LaufMitKennung[]> {
  const { rows } = await pool.query(
    `SELECT * FROM (
       SELECT 'action' AS kind, r.id, act.name AS object_name, r.status, r.started_at
         FROM app.application_action_run r
         JOIN app.application_action act ON act.id = r.action_id
        WHERE r.request_id = $1
       UNION ALL
       SELECT 'workflow' AS kind, r.id, wf.name AS object_name, r.status, r.started_at
         FROM app.workflow_run r
         JOIN app.workflow wf ON wf.id = r.workflow_id
        WHERE r.request_id = $1
     ) l ORDER BY started_at ASC NULLS LAST, kind, id LIMIT $2`,
    [requestId, LAEUFE_JE_KENNUNG]
  );
  return rows.map((r) => ({
    kind: r['kind'] === 'workflow' ? 'workflow' : 'action',
    id: num(r['id']),
    objectName: (r['object_name'] as string | null) ?? null,
    status: r['status'] as string,
    startedAt: iso(r['started_at']),
  }));
}

/**
 * The AI calls of a run (ADR 0466) — via `workflow_run_id` or `action_run_id`. An addition to the
 * drill-down: if the query fails, it is missing (`undefined`), and the run stays readable.
 */
async function laufKi(kind: 'action' | 'workflow', id: number): Promise<LaufKi | undefined> {
  const spalte = kind === 'action' ? 'action_run_id' : 'workflow_run_id';
  let rows: Record<string, unknown>[] | undefined;
  try {
    const res = await pool.query(
      `SELECT currency, COUNT(*)::int AS aufrufe,
              COUNT(*) FILTER (WHERE an_core)::int AS an_core,
              COUNT(*) FILTER (WHERE cost IS NULL)::int AS ohne_preis,
              SUM(cost) AS kosten
         FROM app.ai_usage WHERE ${spalte} = $1
        GROUP BY currency`,
      [id]
    );
    rows = res?.rows;
  } catch {
    return undefined;
  }
  if (!rows) return undefined;
  const ki: LaufKi = { aufrufe: 0, anCore: 0, ohnePreis: 0, kosten: [] };
  for (const r of rows) {
    ki.aufrufe += num(r['aufrufe']);
    ki.anCore += num(r['an_core']);
    ki.ohnePreis += num(r['ohne_preis']);
    const currency = r['currency'] as string | null;
    if (currency && r['kosten'] != null) ki.kosten.push({ currency, amount: Number(r['kosten']) });
  }
  return ki;
}

export interface ChangedRecord {
  appId: number;
  collection: string;
  recordKey: string;
  action: string;
  changedBy: string | null;
  changedAt: string | null;
  before: unknown;
  after: unknown;
}

/** The drill-down shows at most this many changed records per run. */
const CHANGED_RECORDS_LIMIT = 200;

/** The record changes of a workflow run, newest last (ADR 0414). */
export async function workflowRunChangedRecords(runId: number): Promise<ChangedRecord[]> {
  const { rows } = await pool.query(
    `SELECT app_id, collection, record_key, action, changed_by, changed_at, vorher, data
       FROM app.application_record_history
      WHERE workflow_run_id = $1
      ORDER BY id
      LIMIT $2`,
    [runId, CHANGED_RECORDS_LIMIT]
  );
  return rows.map((r) => ({
    appId: num(r['app_id']),
    collection: r['collection'] as string,
    recordKey: r['record_key'] as string,
    action: r['action'] as string,
    changedBy: (r['changed_by'] as string | null) ?? null,
    changedAt: iso(r['changed_at']),
    before: r['vorher'] ?? null,
    after: r['data'] ?? null,
  }));
}

/**
 * Loads a single run with its per-step results for the drill-down modal.
 *
 * `isAdmin` decides who reads (ADR 0440 § 3): admins get the remote end's message attached to a
 * structured error, everyone else (user assistant) gets the neutral text and the parts without it.
 * Required parameter, so that no new reader skips the question.
 */
export async function getRunDetail(
  kind: 'action' | 'workflow',
  id: number,
  sicht: { isAdmin: boolean }
): Promise<RunDetail | null> {
  const runSql =
    kind === 'action'
      ? `SELECT r.id, r.app_id, a.name AS app_name, act.name AS object_name, r.status,
           r.started_by, r.request_id, r.error, r.error_info, r.started_at, r.finished_at,
           EXTRACT(EPOCH FROM (r.finished_at - r.started_at)) * 1000 AS duration_ms
         FROM app.application_action_run r
         JOIN app.application_action act ON act.id = r.action_id
         JOIN app.application a ON a.id = r.app_id
         WHERE r.id = $1`
      : `SELECT r.id, NULL AS app_id, NULL AS app_name, wf.name AS object_name, r.status,
           r.started_by, r.request_id, r.error, r.error_info, r.started_at, r.finished_at, r.vars,
           EXTRACT(EPOCH FROM (r.finished_at - r.started_at)) * 1000 AS duration_ms
         FROM app.workflow_run r
         JOIN app.workflow wf ON wf.id = r.workflow_id
         WHERE r.id = $1`;
  const stepTable = kind === 'action' ? 'application_action_run_step' : 'workflow_run_step';

  const varsDiffCol = kind === 'workflow' ? ', vars_diff' : '';
  const [run, steps, changedRecords, ki] = await Promise.all([
    pool.query(runSql, [id]),
    pool.query(
      `SELECT step_index, step_type, node_id, status, error, error_info, output${varsDiffCol}, started_at,
        finished_at, EXTRACT(EPOCH FROM (finished_at - started_at)) * 1000 AS duration_ms
       FROM app.${stepTable} WHERE run_id = $1 ORDER BY step_index`,
      [id]
    ),
    kind === 'workflow' ? workflowRunChangedRecords(id) : Promise.resolve(undefined),
    sicht.isAdmin ? laufKi(kind, id) : Promise.resolve(undefined),
  ]);

  const row = run.rows[0];
  if (!row) return null;

  return {
    kind,
    id: num(row['id']),
    objectName: (row['object_name'] as string | null) ?? null,
    appId: numOrNull(row['app_id']),
    appName: (row['app_name'] as string | null) ?? null,
    status: row['status'] as string,
    startedBy: (row['started_by'] as string | null) ?? null,
    requestId: (row['request_id'] as string | null) ?? null,
    ...(ki ? { ki } : {}),
    ...fehlerFuer(
      (row['error'] as string | null) ?? null,
      (row['error_info'] as SchrittFehlerInfo | null) ?? null,
      sicht.isAdmin
    ),
    startedAt: iso(row['started_at']),
    finishedAt: iso(row['finished_at']),
    durationMs: numOrNull(row['duration_ms']),
    steps: steps.rows.map((s) => ({
      stepIndex: num(s['step_index']),
      stepType: s['step_type'] as string,
      nodeId: (s['node_id'] as string | null) ?? null,
      status: s['status'] as string,
      ...fehlerFuer(
        (s['error'] as string | null) ?? null,
        (s['error_info'] as SchrittFehlerInfo | null) ?? null,
        sicht.isAdmin
      ),
      output: s['output'] ?? null,
      ...(kind === 'workflow' ? { varsDiff: s['vars_diff'] ?? null } : {}),
      startedAt: iso(s['started_at']),
      finishedAt: iso(s['finished_at']),
      durationMs: numOrNull(s['duration_ms']),
    })),
    ...(kind === 'workflow' ? { vars: row['vars'] ?? null } : {}),
    ...(changedRecords ? { changedRecords } : {}),
  };
}

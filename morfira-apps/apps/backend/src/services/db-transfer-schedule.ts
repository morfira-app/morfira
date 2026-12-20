import {
  normalizeWorkflowConfig,
  workflowConfigSchema,
  type DbTransferScheduleInput,
  type WorkflowConfig,
} from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import { AppError, nameVergeben } from '../middleware/error-handler.js';
import { audit } from './audit-service.js';
import { connectorInfo, targetSchema } from './db-transfer.js';
import { isValidCron } from './workflows/cron-match.js';
import { eingeschaltet } from './workflows/automatik-herkunft.js';

/**
 * Reconcile regularly (ADR 0242): the takeover dialog creates
 * an **ordinary workflow** — schedule (`cron`) and a single `db_transfer` step. No
 * planner of its own and no table of its own: runs, errors, switching off and changing are already offered by the
 * workflow, and monitoring shows them. Only the prefilling and the finding again live here.
 */

/** Runtime limit of a reconcile workflow — up to 100,000 rows need more than the usual 5 min. */
export const TRANSFER_WORKFLOW_TIMEOUT_MS = 30 * 60 * 1000;

/** The workflow of a reconcile: start → `db_transfer`. */
export function transferWorkflowConfig(
  appId: number,
  input: DbTransferScheduleInput
): WorkflowConfig {
  return workflowConfigSchema.parse({
    nodes: [
      { type: 'start', id: 'start', position: { x: 0, y: 0 } },
      {
        type: 'db_transfer',
        id: 'abgleich',
        position: { x: 0, y: 140 },
        // Named after the source, not the target: renaming the table carries `collection`
        // along (ADR 0235), but not a freely chosen name — it would stay and mislead.
        name:
          input.source.kind === 'table'
            ? `${input.source.schema ? `${input.source.schema}.` : ''}${input.source.name} übernehmen`
            : 'Abfrage übernehmen',
        targetAppId: appId,
        connectorId: input.connectorId,
        source: input.source,
        collection: input.collection,
        mapping: input.mapping,
        ...(input.keyColumn ? { keyColumn: input.keyColumn } : {}),
        mode: input.mode,
        resultKey: 'abgleich',
      },
    ],
    edges: [{ id: 'start-abgleich', source: 'start', target: 'abgleich', sourceHandle: 'out' }],
    timeoutMs: TRANSFER_WORKFLOW_TIMEOUT_MS,
  });
}

/** Checks what an unattended run needs — beforehand, not only on the first failure at 2 a.m. */
async function assertSchedulable(appId: number, input: DbTransferScheduleInput): Promise<void> {
  if (!isValidCron(input.cronExpression)) {
    throw new AppError(400, 'VALIDATION_ERROR', `Invalid schedule: ${input.cronExpression}`);
  }
  if (!input.keyColumn && input.mode !== 'replace') {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'A scheduled transfer needs a key column (otherwise every run duplicates the rows) — or mode "replace"'
    );
  }
  await connectorInfo(appId, input.connectorId);
  const schema = await targetSchema(appId, input.collection);
  if (!schema) {
    throw new AppError(404, 'NOT_FOUND', `Table '${input.collection}' does not exist`);
  }
  const known = new Set(schema.fields.map((f) => f.name));
  const unknown = input.mapping.filter((m) => !known.has(m.field)).map((m) => m.field);
  if (unknown.length > 0) {
    throw new AppError(400, 'VALIDATION_ERROR', `Unknown fields: ${unknown.join(', ')}`);
  }
}

export async function createTransferSchedule(
  appId: number,
  input: DbTransferScheduleInput,
  username: string
): Promise<{ id: number; name: string }> {
  await assertSchedulable(appId, input);
  const config = transferWorkflowConfig(appId, input);
  const description =
    input.source.kind === 'table'
      ? `Abgleich ${input.source.schema ? `${input.source.schema}.` : ''}${input.source.name} → ${input.collection}`
      : `Abgleich Abfrage → ${input.collection}`;
  let id: number;
  try {
    const res = await pool.query<{ id: number }>(
      // Switched on: a human explicitly schedules the reconcile here — and appears as "switched on
      // by" (ADR 0448).
      `INSERT INTO app.workflow (name, description, trigger_type, trigger_config, config, created_by, verantwortlich,
                                 is_active, eingeschaltet)
       VALUES ($1, $2, 'cron', $3, $4, $5, $5, true, $6) RETURNING id`,
      [
        input.name,
        description,
        JSON.stringify({ cronExpression: input.cronExpression }),
        JSON.stringify(config),
        username,
        JSON.stringify(eingeschaltet(username, 'mensch')),
      ]
    );
    id = res.rows[0]!.id;
  } catch (err) {
    if ((err as { code?: string }).code === '23505') {
      throw nameVergeben(`A workflow named "${input.name}" already exists`, input.name);
    }
    throw err;
  }
  await audit({
    appId: null,
    username,
    action: 'create',
    objectType: 'workflow',
    objectId: id,
    after: {
      name: input.name,
      via: 'transfer',
      appId,
      collection: input.collection,
      cronExpression: input.cronExpression,
    },
  });
  return { id, name: input.name };
}

export interface TransferSchedule {
  workflowId: number;
  name: string;
  collection: string;
  mode: 'upsert' | 'replace';
  cronExpression: string | null;
  isActive: boolean;
  lastRun: {
    status: string;
    startedAt: string;
    finishedAt: string | null;
    error: string | null;
  } | null;
}

/**
 * The reconciles that write into a table of this app — every workflow with a
 * `db_transfer` step, whether it comes from the dialog or was built by hand.
 */
export async function listTransferSchedules(
  appId: number,
  collection?: string
): Promise<TransferSchedule[]> {
  const wf = await pool.query<{
    id: number;
    name: string;
    trigger_type: string;
    trigger_config: { cronExpression?: string } | null;
    config: unknown;
    is_active: boolean;
  }>(
    `SELECT id, name, trigger_type, trigger_config, config, is_active FROM app.workflow
      WHERE config::text LIKE '%"db_transfer"%' ORDER BY name`
  );
  const found: Array<Omit<TransferSchedule, 'lastRun'>> = [];
  for (const row of wf.rows) {
    let config: WorkflowConfig;
    try {
      config = normalizeWorkflowConfig(row.config);
    } catch {
      continue;
    }
    for (const node of config.nodes) {
      if (node.type !== 'db_transfer' || node.targetAppId !== appId) continue;
      if (collection && node.collection !== collection) continue;
      found.push({
        workflowId: row.id,
        name: row.name,
        collection: node.collection,
        mode: node.mode,
        cronExpression:
          row.trigger_type === 'cron' ? (row.trigger_config?.cronExpression ?? null) : null,
        isActive: row.is_active,
      });
    }
  }
  if (found.length === 0) return [];
  const runs = await pool.query<{
    workflow_id: number;
    status: string;
    started_at: Date;
    finished_at: Date | null;
    error: string | null;
  }>(
    `SELECT DISTINCT ON (workflow_id) workflow_id, status, started_at, finished_at, error
       FROM app.workflow_run WHERE workflow_id = ANY($1::int[])
      ORDER BY workflow_id, started_at DESC`,
    [[...new Set(found.map((f) => f.workflowId))]]
  );
  const last = new Map(runs.rows.map((r) => [r.workflow_id, r]));
  return found.map((f) => {
    const r = last.get(f.workflowId);
    return {
      ...f,
      lastRun: r
        ? {
            status: r.status,
            startedAt: r.started_at.toISOString(),
            finishedAt: r.finished_at ? r.finished_at.toISOString() : null,
            error: r.error,
          }
        : null,
    };
  });
}

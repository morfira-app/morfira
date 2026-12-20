import type { PoolClient } from 'pg';
import {
  collectPollTriggerProblems,
  type BuilderProblem,
  type PollConnectorInfo,
} from '@morfira/builder-shared';
import { connectorOperationsSchema, workflowPollTriggerSchema } from '@morfira/zod-schemas';

import { pool } from '../../../db/pool.js';
import { AppError } from '../../../middleware/error-handler.js';
import { verwendungsMuster } from '../../http-connectors/verwendung.js';

/**
 * The poll trigger as **reference site** of its operation (ADR 0445, like `connector_call` per ADR
 * 0440): saving and switching on check the reference with the same linter as the problems panel
 * (`collectPollTriggerProblems`), and whoever removes the operation on the connector, renames it,
 * sets it to "writes", or breaks a parameter the trigger needs gets `OPERATION_IN_USE` with the
 * workflow as reference site — a switched-off one too.
 */

type Db = Pick<PoolClient, 'query'>;

interface ConnectorZeile {
  id: number;
  app_id: number | null;
  name: string;
  config: unknown;
  is_active: boolean;
}

function operationenVon(config: unknown): PollConnectorInfo['operations'] {
  const parsed = connectorOperationsSchema.safeParse(
    (config as { operations?: unknown } | null)?.operations ?? []
  );
  return parsed.success ? parsed.data : [];
}

/** The same view as `loadHttpConnector`: app-owned and — with a grant — instance-wide ones. */
function sicht(
  row: ConnectorZeile | undefined,
  appId: number | undefined,
  freigegeben: boolean
): PollConnectorInfo | null {
  if (!row) return null;
  if (row.app_id !== null && row.app_id !== (appId ?? null)) return null;
  if (row.app_id === null && appId !== undefined && !freigegeben) return null;
  return { name: row.name, operations: operationenVon(row.config), isActive: row.is_active };
}

/** The findings on the declaration of a poll trigger, against the existing data in the database. */
export async function pollTriggerProblems(
  triggerConfig: unknown,
  db: Db = pool
): Promise<BuilderProblem[]> {
  const parsed = workflowPollTriggerSchema.safeParse(triggerConfig);
  if (!parsed.success) {
    const issue = parsed.error.issues[0];
    return [
      {
        id: 'poll-trigger:invalid',
        severity: 'error',
        messageKey: 'problems.pollInvalid',
        messageParams: {
          path: issue?.path.join('.') ?? '',
          message: issue?.message ?? '',
        },
      },
    ];
  }
  const t = parsed.data;
  const [res, grant] = await Promise.all([
    db.query<ConnectorZeile>(
      'SELECT id, app_id, name, config, is_active FROM app.application_http_connector WHERE id = $1',
      [t.httpConnectorId]
    ),
    t.appId === undefined
      ? Promise.resolve({ rowCount: 0 })
      : db.query(
          `SELECT 1 FROM app.application_connector_grant
            WHERE app_id = $1 AND http_connector_id = $2`,
          [t.appId, t.httpConnectorId]
        ),
  ]);
  const row = res.rows?.[0];
  return collectPollTriggerProblems(t, (_id, appId) =>
    sicht(row, appId, (grant.rowCount ?? 0) > 0)
  );
}

/** A finding as an English sentence — for the rejection on save (the UI translates). */
export function describePollProblem(p: BuilderProblem): string {
  const v = p.messageParams ?? {};
  switch (p.messageKey) {
    case 'problems.pollInvalid':
      return `Poll trigger: invalid declaration (${v['path']}: ${v['message']})`;
    case 'problems.pollNoConnector':
      return 'Poll trigger: no connector set';
    case 'problems.pollUnknownConnector':
      return `Poll trigger: connector ${v['connector']} does not exist for this app (or is not granted to it)`;
    case 'problems.pollConnectorInactive':
      return `Poll trigger: connector "${v['connector']}" is switched off`;
    case 'problems.pollMissingOperation':
      return `Poll trigger: connector "${v['connector']}" has no operation "${v['operation']}"`;
    case 'problems.pollNotRead':
      return `Poll trigger: operation "${v['operation']}" is declared "${v['effect']}" — a poll trigger only reads`;
    case 'problems.pollPostUnconfirmed':
      return `Poll trigger: operation "${v['operation']}" reads via POST, which no human has confirmed (readConfirmed)`;
    case 'problems.pollNoRows':
      return `Poll trigger: operation "${v['operation']}" returns no rows (no resultPath, no paging)`;
    case 'problems.pollMarkerParam':
      return `Poll trigger: operation "${v['operation']}" has no settable parameter "${v['param']}" for the marker`;
    case 'problems.pollMarkerParamType':
      return `Poll trigger: parameter "${v['param']}" (${v['type']}) cannot take a timestamp`;
    case 'problems.pollDeltaParamRequired':
      return `Poll trigger: parameter "${v['param']}" is required — the first poll of a round has no marker yet`;
    case 'problems.pollDeltaPaging':
      return `Poll trigger: the delta marker needs paging "nextUrl" (operation "${v['operation']}" pages by "${v['mode']}")`;
    case 'problems.pollMissingParam':
      return `Poll trigger: operation "${v['operation']}" needs a value for "${v['param']}"`;
    case 'problems.pollUnknownParam':
      return `Poll trigger: operation "${v['operation']}" has no parameter "${v['param']}"`;
    case 'problems.pollFixedParam':
      return `Poll trigger: parameter "${v['param']}" of operation "${v['operation']}" is fixed`;
    default:
      return p.messageKey;
  }
}

/**
 * Rejects saving or switching on when the declaration of a poll trigger is invalid or points to
 * nothing. Warnings (switched-off connector) do not stop it — the trigger then pauses cleanly in
 * operation and says so. No poll trigger ⇒ nothing to check.
 */
export async function assertPollTriggerResolvable(
  triggerType: string | null | undefined,
  triggerConfig: unknown,
  { db = pool }: { db?: Db } = {}
): Promise<void> {
  if (triggerType !== 'poll') return;
  const fehler = (await pollTriggerProblems(triggerConfig, db)).filter(
    (p) => p.severity === 'error'
  );
  if (fehler.length === 0) return;
  throw new AppError(400, 'VALIDATION_ERROR', fehler.map(describePollProblem).join('; '), {
    problems: fehler,
  });
}

/** A reference site when changing a connector (shape like `OperationUsage`). */
export interface PollTriggerUsage {
  art: 'trigger';
  name: string;
  active: boolean;
  operation: string;
  problem: string;
  param?: string;
}

/**
 * Where a poll trigger would break with the **new** descriptor of this connector — across all poll
 * workflows, switched on and switched off. Only what **this change** breaks: findings that already
 * existed with the old state do not stop the connector from being saved.
 */
export async function findPollTriggerUsages(
  connector: { id: number; app_id: number | null; name: string; config: unknown },
  neueOperationen: unknown,
  db: Db = pool
): Promise<PollTriggerUsage[]> {
  const res = await db.query<{ name: string; trigger_config: unknown; is_active: boolean }>(
    `SELECT name, trigger_config, is_active FROM app.workflow
      WHERE trigger_type = 'poll' AND trigger_config::text LIKE ANY($1)`,
    [verwendungsMuster(connector.id)]
  );
  const info = (config: unknown): PollConnectorInfo => ({
    name: connector.name,
    operations: operationenVon(config),
    isActive: true,
  });
  const funde: PollTriggerUsage[] = [];
  for (const w of res.rows ?? []) {
    const parsed = workflowPollTriggerSchema.safeParse(w.trigger_config);
    if (!parsed.success || parsed.data.httpConnectorId !== connector.id) continue;
    // Grants are not the question here — only the descriptor.
    const vorher = collectPollTriggerProblems(parsed.data, () => info(connector.config));
    const alt = new Set(vorher.filter((p) => p.severity === 'error').map((p) => p.id));
    for (const p of collectPollTriggerProblems(parsed.data, () =>
      info({ operations: neueOperationen })
    )) {
      if (p.severity !== 'error' || alt.has(p.id)) continue;
      funde.push({
        art: 'trigger',
        name: w.name,
        active: w.is_active,
        operation: parsed.data.operation,
        problem: p.messageKey,
        ...(p.messageParams?.['param'] !== undefined
          ? { param: String(p.messageParams['param']) }
          : {}),
      });
    }
  }
  return funde;
}

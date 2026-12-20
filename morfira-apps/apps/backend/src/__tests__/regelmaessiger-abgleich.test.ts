import { describe, it, expect, vi, beforeEach } from 'vitest';
import type { DbTransferInput, DbTransferScheduleInput } from '@morfira/zod-schemas';

/**
 * GUARD for ADR 0242 — sync regularly. Records:
 * - the dialog creates an ordinary workflow (schedule + one `db_transfer` step), not a
 *   planner of its own — and checks beforehand what an unattended run needs (schedule, key,
 *   table, fields),
 * - the step runs through the same path as the dialog (`runTransfer`) and rejects a run without a
 *   key that would double the existing data,
 * - a “replace” whose source delivers nothing does not empty the table,
 * - a table's syncs are found again (with the last run),
 * - renaming the target table takes the step along, the SQL source (foreign DB) stays untouched.
 */

const queries: Array<{ sql: string; params: unknown[] }> = [];
let workflows: Array<Record<string, unknown>> = [];
let uniqueViolation = false;
const poolQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  queries.push({ sql, params });
  if (sql.includes('FROM app.application_connector')) {
    return params[0] === 7
      ? { rows: [{ id: 7, name: 'warenwirtschaft', type: 'postgres', dialect: null }] }
      : { rows: [] };
  }
  if (sql.startsWith('INSERT INTO app.workflow')) {
    if (uniqueViolation) throw Object.assign(new Error('duplicate'), { code: '23505' });
    return { rows: [{ id: 42 }] };
  }
  if (sql.includes('FROM app.workflow\n') || sql.includes('FROM app.workflow ')) {
    return { rows: workflows };
  }
  if (sql.includes('FROM app.workflow_run')) {
    return {
      rows: [
        {
          workflow_id: 42,
          status: 'error',
          started_at: new Date('2026-10-06T02:00:00Z'),
          finished_at: new Date('2026-10-06T02:00:05Z'),
          error: 'connection refused',
        },
      ],
    };
  }
  return { rows: [], rowCount: 0 };
});
vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/audit-service.js', () => ({ audit: vi.fn() }));
vi.mock('../services/records/collection-table.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/records/collection-table.js')>()),
  resolveCollectionTable: vi.fn(async (_db: unknown, _appId: number, c: string) =>
    c === 'kunden'
      ? {
          schema: {
            fields: [
              { name: 'name', type: 'text' },
              { name: 'ort', type: 'text' },
            ],
          },
        }
      : null
  ),
}));
const queryConnector = vi.fn(async (..._args: unknown[]): Promise<unknown[]> => []);
vi.mock('../services/connectors/index.js', async (importOriginal) => ({
  ...(await importOriginal<typeof import('../services/connectors/index.js')>()),
  queryConnector,
}));
let realRunTransfer: typeof import('../services/db-transfer.js').runTransfer;
const runTransferMock = vi.fn(async (..._args: unknown[]) => ({
  collection: 'kunden',
  tableCreated: false,
  withoutKey: 0,
  duplicateKeys: 0,
  mode: 'upsert' as const,
  total: 3,
  created: 1,
  updated: 2,
  skipped: 0,
  removed: 0,
  issues: [],
}));
vi.mock('../services/db-transfer.js', async (importOriginal) => {
  const real = await importOriginal<typeof import('../services/db-transfer.js')>();
  realRunTransfer = real.runTransfer;
  return { ...real, runTransfer: runTransferMock };
});

const { transferWorkflowConfig, createTransferSchedule, listTransferSchedules } =
  await import('../services/db-transfer-schedule.js');
await import('../services/workflows/steps.js');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { rewriteCollectionName } = await import('../services/records/collection-rename.js');
type WorkflowStepContext = import('../services/workflows/types.js').WorkflowStepContext;

const input: DbTransferScheduleInput = {
  connectorId: 7,
  source: { kind: 'table', schema: 'public', name: 'kunden' },
  collection: 'kunden',
  mapping: [
    { column: 'Name', field: 'name' },
    { column: 'Ort', field: 'ort' },
  ],
  keyColumn: 'id',
  mode: 'upsert',
  name: 'Abgleich kunden',
  cronExpression: '0 2 * * *',
};

beforeEach(() => {
  queries.length = 0;
  workflows = [];
  uniqueViolation = false;
  runTransferMock.mockClear();
  queryConnector.mockClear();
});

describe('Abgleich-Workflow anlegen', () => {
  it('ist ein gewöhnlicher Workflow: Start → db_transfer, mit längerer Laufzeit-Grenze', () => {
    const config = transferWorkflowConfig(3, input);
    expect(config.nodes.map((n) => n.type)).toEqual(['start', 'db_transfer']);
    expect(config.edges).toEqual([
      expect.objectContaining({ source: 'start', target: 'abgleich', sourceHandle: 'out' }),
    ]);
    const step = config.nodes[1] as Record<string, unknown>;
    expect(step).toMatchObject({
      targetAppId: 3,
      connectorId: 7,
      collection: 'kunden',
      keyColumn: 'id',
    });
    expect(config.timeoutMs).toBe(30 * 60 * 1000);
  });

  it('legt ihn mit Zeitplan an', async () => {
    const res = await createTransferSchedule(3, input, 'admin');
    expect(res).toEqual({ id: 42, name: 'Abgleich kunden' });
    const insert = queries.find((q) => q.sql.startsWith('INSERT INTO app.workflow'))!;
    expect(insert.sql).toContain("'cron'");
    expect(JSON.parse(insert.params[2] as string)).toEqual({ cronExpression: '0 2 * * *' });
    expect(JSON.parse(insert.params[3] as string).nodes[1].type).toBe('db_transfer');
  });

  it.each([
    ['ungültiger Zeitplan', { cronExpression: '99 99 * * *' }, 400],
    ['ohne Schlüssel beim Zusammenführen', { keyColumn: undefined }, 400],
    ['unbekanntes Feld', { mapping: [{ column: 'X', field: 'gibtsnicht' }] }, 400],
    ['Tabelle fehlt', { collection: 'fehlt' }, 404],
    ['fremde Quelle', { connectorId: 8 }, 404],
  ])('weist ab: %s', async (_name, patch, status) => {
    const bad = { ...input, ...patch } as DbTransferScheduleInput;
    if ('keyColumn' in patch) delete bad.keyColumn;
    await expect(createTransferSchedule(3, bad, 'admin')).rejects.toMatchObject({
      statusCode: status,
    });
    expect(queries.some((q) => q.sql.startsWith('INSERT INTO app.workflow'))).toBe(false);
  });

  it('erlaubt „Ersetzen" ohne Schlüssel', async () => {
    const rest: Partial<DbTransferScheduleInput> = { ...input };
    delete rest.keyColumn;
    await expect(
      createTransferSchedule(3, { ...rest, mode: 'replace' } as DbTransferScheduleInput, 'admin')
    ).resolves.toMatchObject({ id: 42 });
  });

  it('meldet einen doppelten Namen als 409', async () => {
    uniqueViolation = true;
    await expect(createTransferSchedule(3, input, 'admin')).rejects.toMatchObject({
      statusCode: 409,
    });
  });
});

describe('Schritt db_transfer', () => {
  const ctx = () => {
    const vars: Record<string, unknown> = {};
    const context = buildSystemContextTree({ appId: 0, username: 'system:cron' });
    context.vars = vars;
    return {
      context,
      vars,
      username: 'system:cron',
      workflowId: 42,
    } as unknown as WorkflowStepContext;
  };
  const step = (patch: Record<string, unknown> = {}) =>
    ({ ...(transferWorkflowConfig(3, input).nodes[1] as object), ...patch }) as never;

  it('läuft über runTransfer — mit Workflow-Kennung und Schutz vor dem Leeren', async () => {
    const c = ctx();
    const res = await getWorkflowStepHandler('db_transfer')!(step(), c);
    expect(runTransferMock).toHaveBeenCalledWith(
      3,
      expect.objectContaining({
        connectorId: 7,
        collection: 'kunden',
        keyColumn: 'id',
        mode: 'upsert',
      }),
      { username: 'system:cron', workflowId: 42, refuseEmptyReplace: true }
    );
    expect(c.vars['abgleich']).toMatchObject({ total: 3, created: 1, updated: 2 });
    expect(res.output).toMatchObject({ collection: 'kunden' });
  });

  it('lehnt einen Lauf ohne Schlüssel ab, der den Bestand verdoppeln würde', async () => {
    await expect(
      getWorkflowStepHandler('db_transfer')!(step({ keyColumn: undefined }), ctx())
    ).rejects.toThrow(/keyColumn/);
    expect(runTransferMock).not.toHaveBeenCalled();
  });
});

describe('runTransfer', () => {
  it('leert bei „Ersetzen" mit leerer Quelle die Tabelle nicht', async () => {
    queryConnector.mockResolvedValueOnce([{ n: 0 }]).mockResolvedValueOnce([]);
    const transfer: Partial<DbTransferScheduleInput> = { ...input };
    delete transfer.name;
    delete transfer.cronExpression;
    await expect(
      realRunTransfer(3, { ...transfer, mode: 'replace' } as DbTransferInput, {
        username: 'system:cron',
        refuseEmptyReplace: true,
      })
    ).rejects.toMatchObject({ statusCode: 409 });
    // Nothing written: no connection fetched for the write transaction.
    expect(queries.some((q) => q.sql === 'BEGIN')).toBe(false);
  });
});

describe('Abgleiche wiederfinden', () => {
  it('nur die der App und Tabelle — mit dem letzten Lauf', async () => {
    const config = transferWorkflowConfig(3, input);
    const other = transferWorkflowConfig(4, input);
    workflows = [
      {
        id: 42,
        name: 'Abgleich kunden',
        trigger_type: 'cron',
        trigger_config: { cronExpression: '0 2 * * *' },
        config,
        is_active: true,
      },
      {
        id: 43,
        name: 'Andere App',
        trigger_type: 'cron',
        trigger_config: {},
        config: other,
        is_active: true,
      },
    ];
    const list = await listTransferSchedules(3, 'kunden');
    expect(list).toHaveLength(1);
    expect(list[0]).toMatchObject({
      workflowId: 42,
      cronExpression: '0 2 * * *',
      mode: 'upsert',
      lastRun: { status: 'error', error: 'connection refused' },
    });
    expect(await listTransferSchedules(3, 'andere')).toEqual([]);
  });
});

describe('Umbenennen der Zieltabelle', () => {
  it('zieht den Schritt mit und lässt die Abfrage der fremden Datenbank unberührt', () => {
    const config = transferWorkflowConfig(3, {
      ...input,
      source: { kind: 'query', sql: 'SELECT * FROM kunden' },
    });
    const r = rewriteCollectionName(
      config,
      { appId: 3, schema: 'crm', from: 'kunden', to: 'kontakte' },
      { ownerAppId: null }
    );
    const node = r.value.nodes[1] as Record<string, unknown>;
    expect(node['collection']).toBe('kontakte');
    expect(node['source']).toEqual({ kind: 'query', sql: 'SELECT * FROM kunden' });
  });
});

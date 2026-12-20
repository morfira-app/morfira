import { describe, it, expect, vi, beforeEach } from 'vitest';
import request from 'supertest';
import type { PoolClient } from 'pg';

/**
 * GUARD for ADR 0236 — grants reach the record store. The record store runs as `app_rt`,
 * which may write every app schema: the database does **not** check here, the check in
 * `resolveCollectionTable` is the only boundary. So this guard goes through **every path** once without a
 * grant (403), with `lesen` (read yes, write 403) and with `schreiben` (both) — source, paging,
 * lookup, form (schema, options, write, delete), action steps, workflow steps
 * (lesson from the security audit: “protection armed at only one entrance”). The path is additionally played through
 * against a real Postgres with roles.
 */

const state: { recht: 'lesen' | 'schreiben' | null } = { recht: null };
const writes: string[] = [];

const query = vi.fn(async (sql: string, _params: unknown[] = []) => {
  if (sql.includes('AS own_schema')) {
    return { rows: [{ own_schema: 'kino', recht: state.recht }], rowCount: 1 };
  }
  if (sql.includes('WHERE a.db_schema = $1')) {
    return {
      rows: [
        {
          app_id: 7,
          db_schema: 'stamm',
          collection: 'kunden',
          fields: [
            { name: 'name', type: 'text' },
            { name: 'ort', type: 'reference', reference: { collection: 'orte' } },
          ],
          key_field: null,
        },
      ],
      rowCount: 1,
    };
  }
  if (/^\s*(UPDATE|INSERT INTO|DELETE FROM) "stamm"/.test(sql)) {
    writes.push(sql.trim().split(/\s+/)[0]!);
    return { rows: [], rowCount: 1 };
  }
  return { rows: [], rowCount: 0 };
});
const client = { query, release: vi.fn() };
const db = client as unknown as Pick<PoolClient, 'query'>;

vi.mock('../db/pool.js', () => ({
  pool: { query, connect: vi.fn(async () => client), on: vi.fn() },
  readPool: { query, connect: vi.fn(async () => client), on: vi.fn() },
  ddlPool: { query, connect: vi.fn(async () => client), on: vi.fn() },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
vi.mock('../services/audit-service.js', () => ({ audit: vi.fn() }));

await import('../services/actions/steps-records.js');
await import('../services/workflows/steps.js');
await import('../services/data-sources/sources/record.js');
const { getStepHandler } = await import('../services/actions/registry.js');
const { getWorkflowStepHandler } = await import('../services/workflows/registry.js');
const { getDataSourceHandler } = await import('../services/data-sources/registry.js');
const { runPagedRecordQuery } = await import('../services/data-source-record-page.js');
const { resolveLookups, loadCollectionSchema } =
  await import('../services/records/record-store.js');
const { resolveCollectionTable } = await import('../services/records/collection-table.js');
const { buildSystemContextTree } = await import('../services/context.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: ['user'],
  isAdmin: true,
  isSuperAdmin: false,
});
const KUNDEN = 'stamm.kunden';
const context = () => buildSystemContextTree({ appId: 1, username: 'anna' });

function actionCtx() {
  const ctx = context();
  return {
    context: ctx,
    vars: {},
    isAdmin: false,
    dryRun: false,
    signal: new AbortController().signal,
    client: client as unknown as PoolClient,
    events: [],
    notifications: [],
    artifacts: [],
    invokeStack: [1],
  };
}
const wfCtx = () => ({
  vars: {},
  username: 'anna',
  runId: 1,
  signal: new AbortController().signal,
});

/** Every path, once reading and once writing. Returns: the result or the thrown error. */
const LESEN: Array<[string, () => Promise<unknown>]> = [
  [
    'Quelle',
    () =>
      getDataSourceHandler('record')!({ type: 'record', collection: KUNDEN }, {
        context: context(),
        isAdmin: false,
        collectDebug: false,
        enforceReadOnly: true,
      } as never),
  ],
  [
    'Quelle mit Paging',
    () =>
      runPagedRecordQuery({ type: 'record', collection: KUNDEN }, context(), false, 1, {} as never),
  ],
  [
    'Lookup',
    () =>
      resolveLookups(1, [{ record_key: 'a', k: 'x' }] as never, [
        { field: 'k', collection: KUNDEN, as: 'kunde' },
      ]),
  ],
  [
    'Formular: Schema',
    () =>
      request(app)
        .get(`/api/apps/1/records/${KUNDEN}/schema`)
        .set('Authorization', `Bearer ${token}`),
  ],
  [
    'Formular: Optionen',
    () =>
      request(app)
        .get(`/api/apps/1/records/${KUNDEN}/options`)
        .set('Authorization', `Bearer ${token}`),
  ],
  [
    'Aktionsschritt query_records',
    () =>
      getStepHandler('query_records')!(
        { type: 'query_records', collection: KUNDEN, resultKey: 'r' } as never,
        actionCtx() as never
      ),
  ],
];
const SCHREIBEN: Array<[string, () => Promise<unknown>]> = [
  [
    'Formular/Schreibziel: speichern',
    () =>
      request(app)
        .post(`/api/apps/1/records/${KUNDEN}`)
        .set('Authorization', `Bearer ${token}`)
        .send({ data: { name: 'Müller' } }),
  ],
  [
    'Formular/Schreibziel: löschen',
    () =>
      request(app)
        .delete(`/api/apps/1/records/${KUNDEN}/k1`)
        .set('Authorization', `Bearer ${token}`),
  ],
  [
    'Aktionsschritt upsert_record',
    () =>
      getStepHandler('upsert_record')!(
        { type: 'upsert_record', collection: KUNDEN, data: { name: 'Müller' } } as never,
        actionCtx() as never
      ),
  ],
  [
    'Aktionsschritt delete_record',
    () =>
      getStepHandler('delete_record')!(
        { type: 'delete_record', collection: KUNDEN, recordKey: 'k1' } as never,
        actionCtx() as never
      ),
  ],
  [
    'Workflow-Schritt upsert_record',
    () =>
      getWorkflowStepHandler('upsert_record')!(
        {
          type: 'upsert_record',
          targetAppId: 1,
          collection: KUNDEN,
          data: { name: 'Müller' },
        } as never,
        wfCtx() as never
      ),
  ],
  [
    'Workflow-Schritt delete_record',
    () =>
      getWorkflowStepHandler('delete_record')!(
        { type: 'delete_record', targetAppId: 1, collection: KUNDEN, recordKey: 'k1' } as never,
        wfCtx() as never
      ),
  ],
];

/** 403 — as a route's response or as a thrown `AppError`. */
async function verboten(run: () => Promise<unknown>): Promise<boolean> {
  try {
    const res = (await run()) as { status?: number } | undefined;
    return res?.status === 403;
  } catch (err) {
    return (err as { statusCode?: number }).statusCode === 403;
  }
}

/** Success — route below 400, function without an error. */
async function gelingt(run: () => Promise<unknown>): Promise<boolean> {
  try {
    const res = (await run()) as { status?: number } | undefined;
    return res?.status === undefined || res.status < 400;
  } catch {
    return false;
  }
}

beforeEach(() => {
  writes.length = 0;
  query.mockClear();
});

describe('ohne Freigabe: jeder Weg 403, nichts geschrieben', () => {
  it.each([...LESEN, ...SCHREIBEN])('%s', async (_name, run) => {
    state.recht = null;
    expect(await verboten(run)).toBe(true);
    expect(writes).toEqual([]);
  });
});

describe('Freigabe „lesen": lesen ja, schreiben 403', () => {
  it.each(LESEN)('%s liest', async (_name, run) => {
    state.recht = 'lesen';
    expect(await gelingt(run)).toBe(true);
  });
  it.each(SCHREIBEN)('%s bleibt verboten', async (_name, run) => {
    state.recht = 'lesen';
    expect(await verboten(run)).toBe(true);
    expect(writes).toEqual([]);
  });
});

describe('Freigabe „schreiben": schreibt in die fremde Tabelle', () => {
  it.each(SCHREIBEN)('%s', async (_name, run) => {
    state.recht = 'schreiben';
    expect(await gelingt(run)).toBe(true);
    expect(writes.length).toBeGreaterThan(0);
  });
});

describe('Grenzen der Engstelle', () => {
  it('ohne Zugriffsart (Verwaltung, DDL, Export …) ist ein qualifizierter Name unbekannt', async () => {
    state.recht = 'schreiben';
    expect(await resolveCollectionTable(db, 1, KUNDEN)).toBeNull();
  });

  it('fehlende Freigabe antwortet vor der Frage nach der Tabelle (kein Abtasten fremder Namen)', async () => {
    state.recht = null;
    await expect(resolveCollectionTable(db, 1, 'stamm.gibtsnicht', 'read')).rejects.toMatchObject({
      statusCode: 403,
    });
    expect(query.mock.calls.some(([sql]) => String(sql).includes('WHERE a.db_schema = $1'))).toBe(
      false
    );
  });

  it('Verweisfelder der fremden Tabelle zeigen auf den Eigentümer, nicht auf die eigene App', async () => {
    state.recht = 'lesen';
    const schema = await loadCollectionSchema(db, 1, KUNDEN);
    expect(schema?.collection).toBe(KUNDEN);
    expect(schema?.fields[1]?.reference?.collection).toBe('stamm.orte');
  });
});

import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * GUARD: the DDL service logs every
 * structure change **itself** — with trigger, entry point, schema before/after and the diff. Until now
 * each route wrote its own terse entry (“fieldCount: 3”), and an entry point without a route
 * (bundle, future DDL translator) wrote none at all.
 *
 * The trigger is a required field (`actor`) — that is the actual guard: a new caller
 * does not compile without it. The tests below check that the entry comes into being, what it contains, and
 * that a rolled-back change leaves none.
 */

interface State {
  before: { fields: unknown[]; key_field: string | null } | null;
  tableExists: boolean;
  failOn?: string;
}
const state: State = { before: null, tableExists: false };

const clientQuery = vi.fn(async (sql: string) => {
  if (state.failOn && sql.includes(state.failOn)) throw new Error('boom');
  if (sql.includes('SELECT db_schema FROM app.application')) {
    return { rows: [{ db_schema: 'kino' }], rowCount: 1 };
  }
  if (sql.includes('FOR UPDATE')) {
    return { rows: state.before ? [state.before] : [], rowCount: state.before ? 1 : 0 };
  }
  if (sql.includes('to_regclass($1) AS t, (SELECT relkind')) {
    return { rows: [state.tableExists ? { t: 'kino.filme', kind: 'r' } : { t: null }] };
  }
  if (sql.includes('app.collection_column_sql')) return { rows: [{ s: '"jahr" numeric' }] };
  // Safety net (ADR 0232): deleting first stores a snapshot.
  if (sql.includes('INSERT INTO app.application_record_snapshot\n')) {
    return { rows: [{ id: '7' }], rowCount: 1 };
  }
  if (sql.includes('count(*) AS n')) return { rows: [{ n: '4' }] };
  if (sql.includes('DELETE FROM app.application_record_schema')) {
    return { rows: state.before ? [state.before] : [], rowCount: state.before ? 1 : 0 };
  }
  if (sql.includes('to_regclass($1) AS t')) return { rows: [{ t: null }] };
  return { rows: [], rowCount: 0 };
});
const poolQuery = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [], rowCount: 1 }));

vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, on: vi.fn() },
  ddlPool: { connect: async () => ({ query: clientQuery, release: vi.fn() }) },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { applyCollectionSchema, applyCollectionSchemas, dropCollection } =
  await import('../services/records/ddl.js');

/** The log entries that were written through the shared pool. */
function auditEntries() {
  return poolQuery.mock.calls
    .filter(([sql]) => sql.includes('INSERT INTO app.audit_log'))
    .map(([, p]) => {
      const params = p ?? [];
      return {
        appId: params[0],
        username: params[1],
        action: params[2],
        objectType: params[3],
        objectId: params[4],
        before: params[5] ? JSON.parse(String(params[5])) : null,
        after: params[6] ? JSON.parse(String(params[6])) : null,
        runId: params[7],
      };
    });
}

const TITEL = { name: 'titel', type: 'text' as const };
const JAHR = { name: 'jahr', type: 'number' as const };

beforeEach(() => {
  state.before = null;
  state.tableExists = false;
  delete state.failOn;
  clientQuery.mockClear();
  poolQuery.mockClear();
});

describe('DDL-Dienst protokolliert selbst', () => {
  it('neue Tabelle: Eintrag „create" mit Eingang und vollständigem Schema', async () => {
    await applyCollectionSchema(
      1,
      'filme',
      { fields: [TITEL] },
      { actor: { username: 'anna', via: 'admin' } }
    );
    const [e, ...rest] = auditEntries();
    expect(rest).toHaveLength(0);
    expect(e).toMatchObject({
      appId: 1,
      username: 'anna',
      action: 'create',
      objectType: 'application_record_schema',
      objectId: 'filme',
      before: null,
    });
    expect(e?.after).toMatchObject({ collection: 'filme', via: 'admin', tableCreated: true });
    expect(e?.after.fields).toEqual([TITEL]);
  });

  it('Änderung: Vorher, Nachher und der Diff; ein Agent nennt seinen Lauf', async () => {
    state.before = { fields: [TITEL], key_field: null };
    state.tableExists = true;
    await applyCollectionSchema(
      1,
      'filme',
      { fields: [TITEL, JAHR] },
      { actor: { username: 'agent', via: 'agent', runId: 42 } }
    );
    const [e] = auditEntries();
    expect(e).toMatchObject({ action: 'update', runId: 42, objectId: 'filme' });
    expect(e?.before.fields).toEqual([TITEL]);
    expect(e?.after.fields).toEqual([TITEL, JAHR]);
    expect(e?.after.via).toBe('agent');
    expect(e?.after.changes).toEqual([
      expect.objectContaining({ kind: 'field_added', field: 'jahr' }),
    ]);
  });

  it('zurückgerollt: kein Eintrag — protokolliert wird nur, was gilt', async () => {
    state.before = { fields: [TITEL], key_field: null };
    state.tableExists = true;
    state.failOn = 'ADD COLUMN';
    await expect(
      applyCollectionSchema(
        1,
        'filme',
        { fields: [TITEL, JAHR] },
        { actor: { username: 'anna', via: 'admin' } }
      )
    ).rejects.toThrow();
    expect(auditEntries()).toHaveLength(0);
    // The entry never runs in the DDL transaction — an error there would have silently rolled it back.
    expect(clientQuery.mock.calls.some(([sql]) => sql.includes('audit_log'))).toBe(false);
  });

  it('Tabelle löschen: das Schema, das ging, und die Zahl der Datensätze', async () => {
    state.before = { fields: [TITEL, JAHR], key_field: 'titel' };
    state.tableExists = true;
    const res = await dropCollection(1, 'filme', { actor: { username: 'anna', via: 'admin' } });
    expect(res).toEqual({ deletedRecords: 4, snapshotId: 7 });
    const [e] = auditEntries();
    expect(e).toMatchObject({
      action: 'delete',
      objectType: 'application_record',
      objectId: 'filme',
    });
    expect(e?.before).toMatchObject({
      collection: 'filme',
      via: 'admin',
      deletedRecords: 4,
      keyField: 'titel',
    });
    expect(e?.before.fields).toEqual([TITEL, JAHR]);
  });

  it('Bündel: protokolliert nur Collections, die sich geändert haben; Messen schreibt nichts', async () => {
    state.before = { fields: [TITEL], key_field: null };
    state.tableExists = true;
    await applyCollectionSchemas(1, [{ collection: 'filme', schema: { fields: [TITEL] } }], {
      measureOnly: true,
    });
    expect(auditEntries()).toHaveLength(0);

    await applyCollectionSchemas(1, [{ collection: 'filme', schema: { fields: [TITEL] } }], {
      actor: { username: 'anna', via: 'bundle' },
    });
    expect(auditEntries()).toHaveLength(0);

    await applyCollectionSchemas(1, [{ collection: 'filme', schema: { fields: [TITEL, JAHR] } }], {
      actor: { username: 'anna', via: 'bundle' },
    });
    const [e, ...rest] = auditEntries();
    expect(rest).toHaveLength(0);
    expect(e?.after).toMatchObject({ collection: 'filme', via: 'bundle' });
  });

  it('ohne Auslöser kompiliert kein Aufruf (Typ-Wächter)', () => {
    // Never executed — checked at compile time (`pnpm typecheck`).
    const nieAusgefuehrt = () => {
      // @ts-expect-error — `actor` is required
      void applyCollectionSchema(1, 'filme', { fields: [TITEL] }, {});
      // @ts-expect-error — `actor` is required
      void dropCollection(1, 'filme', {});
      // @ts-expect-error — without `measureOnly`, `actor` is required
      void applyCollectionSchemas(1, [], {});
    };
    expect(typeof nieAusgefuehrt).toBe('function');
  });
});

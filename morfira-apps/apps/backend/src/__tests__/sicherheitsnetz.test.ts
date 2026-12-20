import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * GUARD for ADR 0232 — the safety net: before any data loss the table is stored as a
 * snapshot, **in the same transaction and before** the lossy statement. Against
 * real Postgres (separate roles) the whole path is played through once — delete, replace,
 * loss, restore including a dangling reference; here it is about
 * order and triggers.
 */

interface State {
  before: { fields: unknown[]; key_field: string | null } | null;
  rows: number;
}
const state: State = { before: null, rows: 0 };

const clientQuery = vi.fn(async (sql: string, _params?: unknown[]) => {
  if (sql.includes('SELECT db_schema FROM app.application')) {
    return { rows: [{ db_schema: 'kino' }], rowCount: 1 };
  }
  if (sql.includes('FOR UPDATE')) {
    return { rows: state.before ? [state.before] : [], rowCount: state.before ? 1 : 0 };
  }
  if (sql.includes('to_regclass($1) AS t, (SELECT relkind')) {
    return { rows: [{ t: 'kino.filme', kind: 'r' }] };
  }
  if (sql.includes('count(*) AS n')) return { rows: [{ n: String(state.rows) }] };
  if (sql.includes('app.collection_column_sql')) return { rows: [{ s: '"jahr" numeric' }] };
  if (sql.includes('INSERT INTO app.application_record_snapshot\n')) {
    return { rows: [{ id: '41' }], rowCount: 1 };
  }
  if (sql.includes('DELETE FROM app.application_record_schema')) {
    return { rows: state.before ? [state.before] : [], rowCount: 1 };
  }
  // Record store: the app's collection table
  if (sql.includes('JOIN app.application_record_schema rs')) {
    return {
      rows: [
        {
          db_schema: 'kino',
          collection: 'filme',
          fields: state.before?.fields ?? [],
          key_field: null,
        },
      ],
    };
  }
  if (sql.startsWith('DELETE FROM "kino"."filme"')) return { rows: [], rowCount: state.rows };
  return { rows: [], rowCount: 0 };
});
const poolQuery = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [], rowCount: 1 }));

vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, on: vi.fn() },
  ddlPool: { connect: async () => ({ query: clientQuery, release: vi.fn() }) },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { applyCollectionSchema, dropCollection } = await import('../services/records/ddl.js');
const { writeCollection } = await import('../services/records/record-store.js');

const TITEL = { name: 'titel', type: 'text' as const };
const GENRE = { name: 'genre', type: 'text' as const };

/** Position of the first statement that `pattern` matches. */
function pos(pattern: RegExp): number {
  return clientQuery.mock.calls.findIndex(([sql]) => pattern.test(String(sql)));
}

beforeEach(() => {
  state.before = { fields: [TITEL, GENRE], key_field: null };
  state.rows = 3;
  clientQuery.mockClear();
  poolQuery.mockClear();
});

describe('Sicherheitsnetz: erst sichern, dann verlieren', () => {
  it('Tabelle löschen: Schnappschuss vor DROP TABLE, Kennung im Ergebnis', async () => {
    const res = await dropCollection(1, 'filme', { actor: { username: 'anna', via: 'admin' } });
    expect(res).toEqual({ deletedRecords: 3, snapshotId: 41 });
    const snap = pos(/INSERT INTO app\.application_record_snapshot\n/);
    const rows = pos(/INSERT INTO app\.application_record_snapshot_row/);
    const drop = pos(/^DROP TABLE/);
    expect(snap).toBeGreaterThan(-1);
    expect(rows).toBeGreaterThan(snap);
    expect(drop).toBeGreaterThan(rows);
  });

  it('bestätigter Verlust: Schnappschuss mit dem alten Schema vor dem ersten ALTER', async () => {
    await applyCollectionSchema(
      1,
      'filme',
      { fields: [TITEL] },
      { confirmLoss: true, actor: { username: 'anna', via: 'admin' } }
    );
    const snap = pos(/INSERT INTO app\.application_record_snapshot\n/);
    const alter = pos(/^ALTER TABLE/);
    expect(snap).toBeGreaterThan(-1);
    expect(alter).toBeGreaterThan(snap);
    const params = clientQuery.mock.calls[snap]?.[1] as unknown[];
    expect(params[2]).toBe('schema_loss');
    expect(JSON.parse(String(params[3])).fields).toEqual([TITEL, GENRE]);
  });

  it('Änderung ohne Verlust: kein Schnappschuss', async () => {
    await applyCollectionSchema(
      1,
      'filme',
      { fields: [TITEL, GENRE, { name: 'jahr', type: 'number' }] },
      { actor: { username: 'anna', via: 'admin' } }
    );
    expect(pos(/application_record_snapshot/)).toBe(-1);
  });

  it('„Ersetzen" aus der Verwaltung: Schnappschuss vor dem Leeren', async () => {
    const client = { query: clientQuery } as unknown as Parameters<typeof writeCollection>[0];
    const out = await writeCollection(client, 1, 'filme', [], {
      mode: 'replace',
      snapshotBy: 'anna',
    });
    expect(out.snapshotId).toBe(41);
    expect(pos(/^DELETE FROM "kino"\."filme"/)).toBeGreaterThan(
      pos(/INSERT INTO app\.application_record_snapshot_row/)
    );
  });

  it('„Ersetzen" ohne snapshotBy (Laufzeit, import_file): kein Schnappschuss — O3', async () => {
    const client = { query: clientQuery } as unknown as Parameters<typeof writeCollection>[0];
    const out = await writeCollection(client, 1, 'filme', [], { mode: 'replace' });
    expect(out.snapshotId).toBeUndefined();
    expect(pos(/application_record_snapshot/)).toBe(-1);
  });

  it('„Ersetzen" einer leeren Tabelle: nichts zu sichern', async () => {
    state.rows = 0;
    const client = { query: clientQuery } as unknown as Parameters<typeof writeCollection>[0];
    const out = await writeCollection(client, 1, 'filme', [], {
      mode: 'replace',
      snapshotBy: 'anna',
    });
    expect(out.snapshotId).toBeUndefined();
  });
});

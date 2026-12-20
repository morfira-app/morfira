import { describe, it, expect, vi, beforeEach } from 'vitest';

/**
 * GUARD for ADR 0234 — table maintenance: emptying (snapshot before the `DELETE`, reference error as an
 * explanation), duplicating (in another app, references into the void become text) and indexes (create,
 * follow along when the field is renamed, deselect). Against real Postgres with roles the path is played through
 * once; here it is about order and statements.
 */

interface State {
  schemas: Record<string, { fields: unknown[]; key_field: string | null }>;
  tables: Set<string>;
  rows: number;
  deleteFails?: boolean;
  typeFailsNotNull?: boolean;
}
const state: State = { schemas: {}, tables: new Set(), rows: 0 };

const clientQuery = vi.fn(async (sql: string, params: unknown[] = []) => {
  if (sql.includes('SELECT db_schema FROM app.application')) {
    return { rows: [{ db_schema: params[0] === 1 ? 'kino' : 'stamm' }], rowCount: 1 };
  }
  if (sql.includes('to_regclass($1) AS t, (SELECT relkind')) {
    const name = String(params[0]);
    return { rows: [state.tables.has(name) ? { t: name, kind: 'r' } : { t: null }] };
  }
  if (/FROM app\.application_record_schema\s+WHERE app_id = \$1 AND collection = \$2/.test(sql)) {
    const key = `${params[0]}:${params[1]}`;
    const s = state.schemas[key];
    if (sql.startsWith('SELECT 1')) return { rows: s ? [{}] : [], rowCount: s ? 1 : 0 };
    return { rows: s ? [s] : [], rowCount: s ? 1 : 0 };
  }
  if (sql.includes('SELECT collection FROM app.application_record_schema WHERE app_id = $1')) {
    const appId = params[0];
    return {
      rows: Object.keys(state.schemas)
        .filter((k) => k.startsWith(`${appId}:`))
        .map((k) => ({ collection: k.split(':')[1] })),
    };
  }
  // The values of a column counted per text (type change, ADR 0267) — a title is not a number.
  if (sql.includes('GROUP BY 1')) return { rows: [{ v: 'Alien', n: String(state.rows) }] };
  if (sql.includes('count(*) AS n')) return { rows: [{ n: String(state.rows) }] };
  if (sql.includes('INSERT INTO app.application_record_snapshot\n')) {
    return { rows: [{ id: '9' }], rowCount: 1 };
  }
  if (sql.startsWith('DELETE FROM "kino"')) {
    if (state.deleteFails) {
      throw Object.assign(new Error('fk'), { code: '23503', table: 'ausleihen' });
    }
    return { rows: [], rowCount: state.rows };
  }
  if (sql.includes('app.collection_column_sql')) return { rows: [{ s: '"jahr" numeric' }] };
  if (state.typeFailsNotNull && /ALTER COLUMN "titel" TYPE/.test(sql)) {
    throw Object.assign(new Error('null values'), { code: '23502' });
  }
  return { rows: [], rowCount: 0 };
});
const poolQuery = vi.fn(async (_sql: string, _params?: unknown[]) => ({ rows: [], rowCount: 1 }));

vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, on: vi.fn() },
  ddlPool: { connect: async () => ({ query: clientQuery, release: vi.fn() }) },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { applyCollectionSchema, duplicateCollection, truncateCollection } =
  await import('../services/records/ddl.js');

const actor = { username: 'anna', via: 'admin' as const };
const sqls = () => clientQuery.mock.calls.map(([sql]) => String(sql));
const pos = (re: RegExp) => sqls().findIndex((s) => re.test(s));

beforeEach(() => {
  state.schemas = {
    '1:filme': { fields: [{ name: 'titel', type: 'text' }], key_field: null },
    '1:ausleihen': {
      fields: [{ name: 'film', type: 'reference', reference: { collection: 'filme' } }],
      key_field: null,
    },
  };
  state.tables = new Set(['"kino"."filme"', '"kino"."ausleihen"']);
  state.rows = 3;
  delete state.deleteFails;
  delete state.typeFailsNotNull;
  clientQuery.mockClear();
  poolQuery.mockClear();
});

describe('Leeren', () => {
  it('erst der Schnappschuss, dann DELETE (nicht TRUNCATE — die Trigger sollen laufen)', async () => {
    const res = await truncateCollection(1, 'filme', actor);
    expect(res).toEqual({ deletedRecords: 3, snapshotId: 9 });
    const snap = pos(/INSERT INTO app\.application_record_snapshot_row/);
    const del = pos(/^DELETE FROM "kino"\."filme"/);
    expect(snap).toBeGreaterThan(-1);
    expect(del).toBeGreaterThan(snap);
    expect(sqls().some((s) => /TRUNCATE/i.test(s))).toBe(false);
  });

  it('verweist eine andere Tabelle darauf: 409 mit ihrem Namen, nichts geändert', async () => {
    state.deleteFails = true;
    await expect(truncateCollection(1, 'filme', actor)).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining("'ausleihen'"),
    });
    expect(sqls()).toContain('ROLLBACK');
  });
});

describe('Duplizieren', () => {
  it('in eine andere App: Verweis ins Leere wird Text und wird genannt', async () => {
    const res = await duplicateCollection(1, 'ausleihen', 'ausleihen', {
      targetAppId: 2,
      withData: false,
      actor,
    });
    expect(res.convertedReferences).toEqual(['film']);
    const create = clientQuery.mock.calls.find(([s]) =>
      String(s).includes('collection_create_table')
    );
    const fields = JSON.parse(String((create?.[1] as unknown[])[3]));
    expect(fields).toEqual([{ name: 'film', type: 'text' }]);
  });

  it('in dieselbe App: Verweis bleibt, Daten per INSERT … SELECT', async () => {
    const res = await duplicateCollection(1, 'ausleihen', 'ausleihen_kopie', {
      withData: true,
      actor,
    });
    expect(res.convertedReferences).toEqual([]);
    expect(
      sqls().some((s) =>
        /INSERT INTO "kino"\."ausleihen_kopie" \("record_key", "film"\)\s+SELECT "record_key", "film" FROM "kino"\."ausleihen"/.test(
          s
        )
      )
    ).toBe(true);
  });

  it('belegter Name: 409', async () => {
    await expect(
      duplicateCollection(1, 'filme', 'ausleihen', { withData: false, actor })
    ).rejects.toMatchObject({ statusCode: 409 });
  });
});

describe('Indizes', () => {
  it('Feld als indiziert markieren legt den Index an; ein eindeutiges Feld bekommt keinen zweiten', async () => {
    await applyCollectionSchema(
      1,
      'filme',
      { fields: [{ name: 'titel', type: 'text', indexed: true }] },
      { actor }
    );
    expect(sqls().filter((s) => s.includes('CREATE INDEX'))).toHaveLength(1);
    clientQuery.mockClear();
    state.schemas['1:filme'] = { fields: [{ name: 'titel', type: 'text' }], key_field: null };
    await applyCollectionSchema(
      1,
      'filme',
      { fields: [{ name: 'titel', type: 'text', indexed: true, unique: true }] },
      { actor }
    );
    expect(sqls().some((s) => s.includes('CREATE INDEX'))).toBe(false);
  });

  it('Umbenennen zieht den Index mit, Abwählen entfernt ihn', async () => {
    state.schemas['1:filme'] = {
      fields: [{ name: 'titel', type: 'text', indexed: true }],
      key_field: null,
    };
    await applyCollectionSchema(
      1,
      'filme',
      { fields: [{ name: 'filmtitel', type: 'text', indexed: true }] },
      { renames: [{ from: 'titel', to: 'filmtitel' }], actor }
    );
    expect(
      sqls().some((s) => /ALTER INDEX IF EXISTS "kino"\."c_[0-9a-f]+"\s+RENAME TO/.test(s))
    ).toBe(true);
    clientQuery.mockClear();
    state.schemas['1:filme'] = {
      fields: [{ name: 'filmtitel', type: 'text', indexed: true }],
      key_field: null,
    };
    await applyCollectionSchema(
      1,
      'filme',
      { fields: [{ name: 'filmtitel', type: 'text' }] },
      { actor }
    );
    expect(sqls().some((s) => s.startsWith('DROP INDEX IF EXISTS "kino".'))).toBe(true);
  });
});

describe('Typwechsel an einem Pflichtfeld (gefunden mit dem DDL-Übersetzer, ADR 0237)', () => {
  it('fällt die Pflicht mit weg, zuerst DROP NOT NULL — dann darf Unpassendes leer werden', async () => {
    state.schemas['1:filme'] = {
      fields: [{ name: 'titel', type: 'text', required: true }],
      key_field: null,
    };
    await applyCollectionSchema(
      1,
      'filme',
      { fields: [{ name: 'titel', type: 'number' }] },
      { confirmLoss: true, actor }
    );
    const drop = pos(/ALTER COLUMN "titel" DROP NOT NULL/);
    const type = pos(/ALTER COLUMN "titel" TYPE/);
    expect(drop).toBeGreaterThan(-1);
    expect(type).toBeGreaterThan(drop);
  });

  it('bleibt die Pflicht, wird die Lücke erklärt statt 500', async () => {
    state.schemas['1:filme'] = {
      fields: [{ name: 'titel', type: 'text', required: true }],
      key_field: null,
    };
    state.typeFailsNotNull = true;
    await expect(
      applyCollectionSchema(
        1,
        'filme',
        { fields: [{ name: 'titel', type: 'number', required: true }] },
        { confirmLoss: true, actor }
      )
    ).rejects.toThrow(/is required/);
  });
});

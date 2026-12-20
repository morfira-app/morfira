import { describe, it, expect, vi, beforeEach } from 'vitest';
import { PassThrough } from 'node:stream';
import request from 'supertest';

/**
 * GUARD for phase 2 of the database administration — export as a file (E3): reading happens as the app's
 * role in a read transaction over a cursor, writing batch by batch; errors before the first byte
 * are normal responses; every export is in the log. Spike V1 measured the memory on real Postgres
 * (500,000 rows) — here it is about shape and limits.
 */

interface Batch {
  fields: { name: string }[];
  rows: Record<string, unknown>[];
}
const state: { batches: Batch[]; count: number; failOn?: string } = { batches: [], count: 0 };
const clientQuery = vi.fn(async (sql: string) => {
  if (state.failOn && sql.includes(state.failOn)) throw new Error('permission denied for table x');
  if (sql.startsWith('FETCH')) return state.batches.shift() ?? { fields: [], rows: [] };
  if (sql.includes('count(*) AS n')) return { rows: [{ n: String(state.count) }] };
  return { rows: [], fields: [] };
});
const poolQuery = vi.fn(async (sql: string, _params?: unknown[]) => {
  if (sql.includes('FROM app.application a') && sql.includes('application_record_schema')) {
    return {
      rows: [
        {
          db_schema: 'kino',
          collection: 'filme',
          fields: [
            { name: 'titel', type: 'text' },
            { name: 'jahr', type: 'number' },
          ],
          key_field: null,
        },
      ],
    };
  }
  return { rows: [], rowCount: 1 };
});
vi.mock('../db/pool.js', () => ({
  pool: { query: poolQuery, connect: vi.fn(), on: vi.fn() },
  readPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  ddlPool: { query: vi.fn(), connect: vi.fn(), on: vi.fn() },
  queryReadOnly: vi.fn(),
  connectReader: async () => ({ client: { query: clientQuery, release: vi.fn() }, schema: 'kino' }),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { planExport, createWriter, exportFileName, exportNumber, EXPORT_BATCH, XLSX_MAX_ROWS } =
  await import('../services/db-export.js');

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

function batch(n: number, start = 0): Batch {
  return {
    fields: [{ name: 'titel' }, { name: 'jahr' }],
    rows: Array.from({ length: n }, (_, i) => ({ titel: `Film ${start + i}`, jahr: 1900 + i })),
  };
}

beforeEach(() => {
  state.batches = [];
  state.count = 0;
  delete state.failOn;
  clientQuery.mockClear();
  poolQuery.mockClear();
});

function auditAfter(): Record<string, unknown> | null {
  const call = poolQuery.mock.calls.find(([sql]) =>
    String(sql).includes('INSERT INTO app.audit_log')
  );
  const params = (call?.[1] ?? []) as unknown[];
  return params[6] ? (JSON.parse(String(params[6])) as Record<string, unknown>) : null;
}

describe('Plan: was gelesen wird', () => {
  it('eigene Tabelle: Schlüssel und Felder des Datenmodells, ohne Verwaltungsspalten', async () => {
    const plan = await planExport(1, { kind: 'table', name: 'filme' });
    expect(plan.sql).toBe(
      'SELECT "record_key", "titel", "jahr" FROM "kino"."filme" ORDER BY record_key'
    );
  });

  it('View/freigegebene Tabelle: Bezeichner gequotet, ohne Schema unqualifiziert', async () => {
    const fremd = await planExport(1, { kind: 'relation', schema: 'stamm', name: 'kun"den' });
    expect(fremd.sql).toBe('SELECT * FROM "stamm"."kun""den"');
    const eigen = await planExport(1, { kind: 'relation', name: 'krimis' });
    expect(eigen.sql).toBe('SELECT * FROM "krimis"');
  });

  it('Dateiname nur aus sicheren Zeichen, mit Zeitstempel', () => {
    expect(exportFileName('../../etc"x', 'csv', new Date('2026-10-06T08:15:00Z'))).toBe(
      '_etc_x-20261006-0815.csv'
    );
  });
});

describe('Zahlen aus numeric/int8 (Browser-Abnahme: JSON zeigte "2")', () => {
  it('als Zahl, solange es verlustfrei geht — sonst Text', () => {
    expect(exportNumber('2')).toBe(2);
    expect(exportNumber('-1.50')).toBe(-1.5);
    expect(exportNumber('123456789012345')).toBe(123456789012345);
    expect(exportNumber('1234567890123456789')).toBe('1234567890123456789');
    expect(exportNumber('0.1234567890123456')).toBe('0.1234567890123456');
    expect(exportNumber('abc')).toBe('abc');
    expect(exportNumber(null)).toBeNull();
  });

  it('JSON-Export schreibt numeric-Spalten als Zahl, andere unverändert', async () => {
    state.batches = [
      {
        fields: [
          { name: 'nr', dataTypeID: 1700 },
          { name: 'titel', dataTypeID: 25 },
        ] as unknown as { name: string }[],
        rows: [{ nr: '2', titel: '7' }],
      },
    ];
    const res = await request(app)
      .post('/api/admin/apps/1/db/export')
      .set('Authorization', `Bearer ${token}`)
      .send({ source: { kind: 'relation', name: 'krimis' }, format: 'json' });
    expect(res.status).toBe(200);
    expect(JSON.parse(res.text)).toEqual([{ nr: 2, titel: '7' }]);
  });
});

describe('Schreiber', () => {
  async function collect(format: 'csv' | 'json', batches: Record<string, unknown>[][]) {
    const out = new PassThrough();
    const chunks: Buffer[] = [];
    out.on('data', (c: Buffer) => chunks.push(c));
    const w = createWriter(format, out);
    await w.begin(['a', 'b']);
    for (const b of batches) await w.rows(b);
    await w.end();
    return Buffer.concat(chunks).toString('utf8');
  }

  it('CSV: Kopfzeile, CRLF, Formel-Schutz', async () => {
    expect(await collect('csv', [[{ a: 1, b: '=1+1' }], [{ a: 2, b: 'x,y' }]])).toBe(
      'a,b\r\n1,\'=1+1\r\n2,"x,y"\r\n'
    );
  });

  it('JSON: ein gültiges Array über Stapelgrenzen — auch leer', async () => {
    const text = await collect('json', [[{ a: 1, b: 'x' }], [], [{ a: 2, b: null }]]);
    expect(JSON.parse(text)).toEqual([
      { a: 1, b: 'x' },
      { a: 2, b: null },
    ]);
    expect(JSON.parse(await collect('json', []))).toEqual([]);
  });
});

describe('POST /api/admin/apps/:appId/db/export', () => {
  it('liest über den Cursor in Stapeln und protokolliert die Zeilenzahl', async () => {
    state.batches = [batch(EXPORT_BATCH), batch(3, EXPORT_BATCH)];
    const res = await request(app)
      .post('/api/admin/apps/1/db/export')
      .set('Authorization', `Bearer ${token}`)
      .send({ source: { kind: 'table', name: 'filme' }, format: 'csv' });
    expect(res.status).toBe(200);
    expect(res.headers['content-type']).toContain('text/csv');
    expect(res.headers['content-disposition']).toMatch(
      /attachment; filename="filme-\d{8}-\d{4}\.csv"/
    );
    expect(res.text.split('\r\n').filter(Boolean)).toHaveLength(1 + EXPORT_BATCH + 3);
    const sqls = clientQuery.mock.calls.map(([sql]) => sql);
    expect(sqls[0]).toBe('BEGIN TRANSACTION READ ONLY');
    expect(
      sqls.some((s) => s.startsWith('DECLARE morfira_export NO SCROLL CURSOR FOR SELECT'))
    ).toBe(true);
    expect(sqls.filter((s) => s.startsWith('FETCH'))).toHaveLength(2);
    expect(auditAfter()).toMatchObject({
      source: 'table',
      format: 'csv',
      rowCount: EXPORT_BATCH + 3,
    });
  });

  it('ein Fehler vor dem ersten Byte ist eine normale 400 — kein halber Download', async () => {
    state.failOn = 'DECLARE';
    const res = await request(app)
      .post('/api/admin/apps/1/db/export')
      .set('Authorization', `Bearer ${token}`)
      .send({ source: { kind: 'relation', schema: 'fremd', name: 'geheim' }, format: 'json' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('QUERY_ERROR');
    expect(res.body.message).toContain('permission denied');
  });

  it('XLSX über der Grenze wird vor dem Lesen abgewiesen und nennt CSV/JSON', async () => {
    state.count = XLSX_MAX_ROWS + 1;
    const res = await request(app)
      .post('/api/admin/apps/1/db/export')
      .set('Authorization', `Bearer ${token}`)
      .send({ source: { kind: 'table', name: 'filme' }, format: 'xlsx' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('TOO_LARGE');
    expect(res.body.message).toMatch(/CSV or JSON/);
    expect(clientQuery.mock.calls.some(([sql]) => sql.startsWith('DECLARE'))).toBe(false);
  });

  it('eine Abfrage muss lesend sein', async () => {
    const res = await request(app)
      .post('/api/admin/apps/1/db/export')
      .set('Authorization', `Bearer ${token}`)
      .send({ source: { kind: 'query', sql: 'DELETE FROM filme' }, format: 'csv' });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('READ_ONLY');
    expect(clientQuery).not.toHaveBeenCalled();
  });

  it('nur für Admins', async () => {
    const user = signToken({
      userId: 2,
      username: 'u',
      displayName: 'U',
      domain: 'morfira',
      roles: ['user'],
      isAdmin: false,
      isSuperAdmin: false,
    });
    const res = await request(app)
      .post('/api/admin/apps/1/db/export')
      .set('Authorization', `Bearer ${user}`)
      .send({ source: { kind: 'table', name: 'filme' }, format: 'csv' });
    expect(res.status).toBe(403);
  });
});

import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Read tools that compute (ADR 0429, finding B3) — against a **real**, fully migrated Postgres.
 *
 * A mocked pool checks neither whether `GROUP BY 1` with a bound field, month bucket and
 * `count(*) OVER ()` is valid SQL, nor whether groups and metrics are right. Proven via the
 * MCP tool `apps_query_records` itself:
 *
 * - groups per customer with sum, only open and dunned invoices (`where … in`), correctly sorted;
 * - per month over a date field;
 * - the answer is always an object with total count and honest truncation;
 * - neither grouping nor computing on a personal-data field; rows stay readable.
 *
 * Runs only with `TEST_PG_URL` (owner role of a throwaway DB, name with `test`/`wegwerf`).
 */
// pg-tests: rolle=app_owner — `scripts/pg-tests.mjs` verbindet als Eigentümer, wie die DDL im Betrieb.

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => {
  const p = {
    query: (sql: string, params?: unknown[]) => halter.db!.query(sql, params),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  };
  return { pool: p, ddlPool: p, queryReadOnly: vi.fn() };
});

const { applyCollectionSchema } = await import('../services/records/ddl.js');
const { writeRecord } = await import('../services/records/record-store.js');
const { queryRecordsTool } = await import('../mcp/read-tools.js');

const actor = { username: 'admin', via: 'admin' as const };
const ZUGANG = {
  id: 1,
  name: 'probe',
  scopes: ['records:read'],
  appIds: [],
  fachrolle: null,
  verantwortlich: 'admin',
  person: null,
};

describe.skipIf(!URL)('Rechnen statt Laden (Postgres)', () => {
  let slug = '';
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  const lies = async (args: Record<string, unknown>) => {
    const r = await queryRecordsTool(
      { app: slug, collection: 'rechnungen', ...args } as Parameters<typeof queryRecordsTool>[0],
      ZUGANG
    );
    return { fehler: r.isError === true, text: r.content[0]!.text };
  };

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 4 });
    const da = await halter.db.query("SELECT to_regclass('app.application') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    slug = `rechnen-${Date.now()}`;
    const appId = (
      await sql(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Elektro', '{}', $2) RETURNING id",
        [slug, slug.replace('-', '_')]
      )
    ).rows[0].id;
    await sql(
      `INSERT INTO app.application_variable (app_id, key, value) VALUES ($1, 'AGENT_TOOLS_ENABLED', 'true')`,
      [appId]
    );
    await applyCollectionSchema(
      appId,
      'rechnungen',
      {
        fields: [
          { name: 'kd', type: 'text' },
          { name: 'st', type: 'text' },
          { name: 'betrag', type: 'number' },
          { name: 'datum', type: 'date' },
          { name: 'ma', type: 'text' },
        ],
      },
      { actor }
    );
    // A human maintains the sensitivity (meaning, ADR 0245) — here directly on the saved schema.
    await sql(
      `UPDATE app.application_record_schema
          SET fields = (SELECT jsonb_agg(CASE WHEN f->>'name' = 'ma'
                                              THEN f || '{"sensitivity":"personal"}' ELSE f END)
                          FROM jsonb_array_elements(fields) f)
        WHERE app_id = $1 AND collection = 'rechnungen'`,
      [appId]
    );
    const daten: Array<[string, string, number, string, string]> = [
      ['K1', 'O', 100, '2026-01-10', 'jan'],
      ['K1', 'M', 300, '2026-02-05', 'jan'],
      ['K2', 'O', 250, '2026-01-20', 'eva'],
      ['K2', 'B', 999, '2026-02-15', 'eva'],
      ['K3', 'O', 500, '2026-02-28', 'jan'],
      ['K3', 'X', 70, '2026-03-01', 'eva'],
    ];
    for (const [kd, st, betrag, datum, ma] of daten) {
      await writeRecord(appId, 'rechnungen', undefined, { kd, st, betrag, datum, ma }, 'admin');
    }
  });

  afterAll(async () => {
    await halter.db?.end();
  });

  it('je Kunde die Summe der offenen und gemahnten — richtig sortiert, als Objekt', async () => {
    const r = await lies({
      where: [{ field: 'st', op: 'in', values: ['O', 'M'] }],
      aggregates: [{ field: 'betrag', kind: 'sum' }],
      groupBy: { field: 'kd' },
      limit: 2,
    });
    expect(r.fehler, r.text).toBe(false);
    const a = JSON.parse(r.text);
    // By the sum, not by the name: K3 (500) before K1 (400) before K2 (250).
    expect(a.groups.map((g: { key: string }) => g.key)).toEqual(['K3', 'K1', 'K2']);
    expect(a.groups[1]).toMatchObject({ key: 'K1', count: 2, aggregates: { 'betrag:sum': 400 } });
    expect(a.groupCount).toBe(3);
    // Four matching invoices, two rows requested: total count and truncation are in the answer.
    expect(a.total).toBe(4);
    expect(a.rows).toHaveLength(2);
    expect(a.truncated).toBe(true);
    expect(a.aggregates).toEqual({ 'betrag:sum': 1150 });
  });

  it('je Monat über ein Datumsfeld', async () => {
    const r = await lies({
      aggregates: [{ field: 'betrag', kind: 'sum' }],
      groupBy: { field: 'datum', bucket: 'month' },
    });
    const a = JSON.parse(r.text);
    const nachMonat = Object.fromEntries(
      a.groups.map((g: { key: string; aggregates: Record<string, number> }) => [
        g.key,
        g.aggregates['betrag:sum'],
      ])
    );
    expect(nachMonat).toEqual({ '2026-01': 350, '2026-02': 1799, '2026-03': 70 });
  });

  it('nach einer Person wird weder gruppiert noch gerechnet — Zeilen bleiben lesbar', async () => {
    const g = await lies({ groupBy: { field: 'ma' } });
    expect(g.fehler).toBe(true);
    expect(g.text).toContain('personal data');
    const k = await lies({ aggregates: [{ field: 'ma', kind: 'count' }] });
    expect(k.fehler).toBe(true);
    const z = await lies({ filters: { ma: 'jan' } });
    expect(z.fehler).toBe(false);
    expect(JSON.parse(z.text).total).toBe(3);
  });

  it('count ohne Feld zählt die Zeilen — gesamt und je Gruppe (B15, Spike V9)', async () => {
    // claude.ai sent `{ kind: 'count' }` and got an error; only the second call with a field worked.
    const r = await lies({
      where: [{ field: 'st', op: 'in', values: ['O', 'M'] }],
      aggregates: [{ kind: 'count' }, { field: 'betrag', kind: 'sum' }],
      groupBy: { field: 'kd' },
    });
    expect(r.fehler, r.text).toBe(false);
    const a = JSON.parse(r.text);
    expect(a.aggregates).toEqual({ '*:count': 4, 'betrag:sum': 1150 });
    const k1 = a.groups.find((g: { key: string }) => g.key === 'K1');
    expect(k1).toMatchObject({ count: 2, aggregates: { '*:count': 2, 'betrag:sum': 400 } });
    // Other metrics still need a field — and say that only count works without.
    const s = await lies({ aggregates: [{ kind: 'sum' }] });
    expect(s.fehler).toBe(true);
    expect(s.text).toContain('only count works without a field');
  });

  it('ein unbekanntes Feld nennt die vorhandenen', async () => {
    const r = await lies({ groupBy: { field: 'kunde' } });
    expect(r.fehler).toBe(true);
    expect(r.text).toContain('kd, st, betrag');
  });
});

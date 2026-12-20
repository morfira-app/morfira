import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * **Relative date values in the read tool** (ADR 0572, W11; spike V9) against a real table: a
 * filter with `today+7` applies anew every day; a fixed date stays fixed; in a text field
 * “today” stays text.
 */

// pg-tests: rolle=app_owner — `scripts/pg-tests.mjs` connects as the owner, like the DDL in operation.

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
const { queryRecordsTool, heutigerKalendertag } = await import('../mcp/read-tools.js');
const { loeseRelativesDatum } = await import('../services/records/relative-daten.js');

const ZUGANG = {
  id: 1,
  name: 'probe',
  scopes: ['records:read'],
  appIds: [],
  fachrolle: null,
  verantwortlich: 'admin',
  person: null,
};

describe.skipIf(!URL)('Relative Datumswerte (Postgres)', () => {
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  let slug = '';
  let heute = '';
  const lies = async (args: Record<string, unknown>) => {
    const r = await queryRecordsTool(
      { app: slug, collection: 'fristen', ...args } as Parameters<typeof queryRecordsTool>[0],
      ZUGANG
    );
    expect(r.isError, r.content[0]!.text).toBeFalsy();
    return (JSON.parse(r.content[0]!.text).rows as Array<{ titel: string }>)
      .map((z) => z.titel)
      .sort();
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
    slug = `relativ-${Date.now()}`;
    const appId = (
      await sql(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Fristen', '{}', $2) RETURNING id",
        [slug, slug.replace('-', '_')]
      )
    ).rows[0].id;
    await sql(
      `INSERT INTO app.application_variable (app_id, key, value) VALUES ($1, 'AGENT_TOOLS_ENABLED', 'true')`,
      [appId]
    );
    const actor = { username: 'admin', via: 'admin' as const };
    await applyCollectionSchema(
      appId,
      'fristen',
      {
        fields: [
          { name: 'titel', type: 'text' },
          { name: 'notiz', type: 'text' },
          { name: 'datum', type: 'date' },
        ],
      },
      { actor }
    );
    heute = await heutigerKalendertag();
    for (const [titel, ausdruck, notiz] of [
      ['vorgestern', 'today-2', 'x'],
      ['in drei Tagen', 'today+3', 'today'],
      ['in zehn Tagen', 'today+10', 'x'],
    ] as const) {
      await writeRecord(
        appId,
        'fristen',
        undefined,
        { titel, notiz, datum: loeseRelativesDatum(ausdruck, heute) },
        'admin'
      );
    }
  });

  afterAll(async () => {
    await halter.db?.end();
  });

  it('ein Zeitraum relativ zu heute', async () => {
    expect(
      await lies({ where: [{ field: 'datum', op: 'between', values: ['today', 'today+7'] }] })
    ).toEqual(['in drei Tagen']);
    expect(await lies({ where: [{ field: 'datum', op: 'lt', value: 'today' }] })).toEqual([
      'vorgestern',
    ]);
  });

  it('ein festes Datum bleibt fest; in einem Textfeld bleibt „today“ Text', async () => {
    expect(
      await lies({
        where: [{ field: 'datum', op: 'gt', value: loeseRelativesDatum('today+5', heute) }],
      })
    ).toEqual(['in zehn Tagen']);
    expect(await lies({ filters: { notiz: 'today' } })).toEqual(['in drei Tagen']);
  });
});

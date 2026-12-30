import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * A rejected run in the words of the data model, against a real, fully migrated Postgres (ADR 0641) —
 * with roles per app, the way an installation runs. Occasion: “Zeiten buchen” of the roofer app wrote
 * with authored SQL, and the second booking of a day answered `duplicate key value violates unique
 * constraint "c_3db256b57ca21c0a4dc2f98b"`.
 *
 * Runs only with `TEST_PG_URL` (superuser of a throwaway DB, name with `test`/`wegwerf`).
 */

const URL = process.env['TEST_PG_URL'];
const SCHEMA = 'h_authored_error';

function asRole(role: string): string {
  const u = new globalThis.URL(URL ?? 'postgres://x@127.0.0.1/x');
  u.searchParams.set('options', `-c role=${role}`);
  return u.toString();
}

const write = (name: string, query: string) => ({
  name,
  config: {
    nodes: [
      { id: 'start', type: 'start', position: { x: 0, y: 0 } },
      { id: 'n1', type: 'write', query, position: { x: 0, y: 100 } },
    ],
    edges: [{ id: 'e0', source: 'start', target: 'n1', sourceHandle: 'out' }],
  },
});

/** A step whose error the action catches — the variables go back to whoever pressed the button. */
const caught = (name: string, query: string) => {
  const { config } = write(name, query);
  config.nodes[1] = { ...config.nodes[1]!, onError: 'skip', resultKey: 'ergebnis' } as never;
  return { name, config };
};

const BUNDLE = {
  morfiraExport: 1,
  application: { slug: SCHEMA.replace(/_/g, '-'), name: 'Fehlermeldungen', dbSchema: SCHEMA },
  recordSchemas: [
    { collection: 'personal', fields: [{ name: 'name', label: 'Name', type: 'text' }] },
    {
      collection: 'zeiten',
      fields: [
        {
          name: 'ma',
          label: 'Mitarbeiter',
          type: 'reference',
          reference: { collection: 'personal', display: 'name' },
        },
        { name: 'datum', label: 'Datum', type: 'date', required: true },
        { name: 'stunden', label: 'Stunden', type: 'number', max: 12 },
        { name: 'status', label: 'Status', type: 'select', options: ['offen', 'fertig'] },
      ],
      uniqueGroups: [{ fields: ['ma', 'datum'] }],
      transitions: { status: { offen: ['fertig'], fertig: [] } },
      groupRules: [
        {
          name: 'ein_eintrag_je_tag',
          kind: 'max_count',
          groupBy: ['datum'],
          max: 2,
          message: 'An diesem Tag sind schon zwei Einträge gebucht.',
        },
      ],
    },
  ],
  actions: [
    write(
      'Buchen',
      `INSERT INTO zeiten (record_key, ma, datum, stunden)
       VALUES (gen_random_uuid()::text, \${params.ma}, \${params.datum}::date, \${params.stunden}::numeric)`
    ),
    write('Wieder öffnen', `UPDATE zeiten SET status = 'offen' WHERE status = 'fertig'`),
    caught('Gefangen', `UPDATE zeiten SET stunden = make_date(2026, 1.5, 1) WHERE false`),
    write('Kaputt', `UPDATE zeiten SET stunden = make_date(2026, 1.5, 1) WHERE false`),
    write('Personal löschen', `DELETE FROM personal WHERE record_key = \${params.ma}`),
  ],
  pages: [],
} as unknown as AppBundle;

describe.skipIf(!URL)('Abgewiesenes verfasstes SQL gegen Postgres (ADR 0641)', () => {
  let db: pg.Pool;
  const open: pg.Pool[] = [];
  let run: (
    name: string,
    params?: Record<string, string>,
    isAdmin?: boolean
  ) => Promise<{
    status: string;
    error?: string;
    errorInfo?: { art: string; issues?: Array<Record<string, unknown>>; gegenstelle?: string };
    vars?: Record<string, unknown>;
  }>;
  const sql = (text: string, values: unknown[] = []) => db.query(text, values);

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL, max: 2 });
    process.env['DATABASE_URL'] = URL;
    process.env['READ_DATABASE_URL'] = asRole('app_reader');
    process.env['DDL_DATABASE_URL'] = asRole('app_owner');
    process.env['APP_DB_ROLE_SECRET'] = 'authored-error-test-secret-0123456789abcdef';
    vi.resetModules();
    await import('../services/actions/steps.js');
    const { importApp } = await import('../services/app-transfer.js');
    const { pool, readPool, ddlPool } = await import('../db/pool.js');
    const { runAction } = await import('../services/actions/engine.js');
    const { buildSystemContextTree } = await import('../services/context.js');
    open.push(pool, readPool, ddlPool);
    const { appId } = await importApp(BUNDLE, { username: 'admin' });
    await sql(
      `INSERT INTO ${SCHEMA}.personal (record_key, name) VALUES ('M1', 'Kai'), ('M2', 'Jo')`
    );
    run = async (name, params = {}, isAdmin = false) => {
      const { id } = (
        await sql('SELECT id FROM app.application_action WHERE app_id = $1 AND name = $2', [
          appId,
          name,
        ])
      ).rows[0] as { id: number };
      const context = buildSystemContextTree({ appId, username: 'kai', isAdmin });
      Object.assign(context.params, params);
      return (await runAction(appId, id, {
        context,
        isAdmin,
        username: 'kai',
        input: { params },
      })) as never;
    };
  }, 120_000);

  afterAll(async () => {
    await Promise.all(open.map((p) => p.end().catch(() => undefined)));
    await sql(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`).catch(() => undefined);
    for (const r of [`${SCHEMA}__lesen`, `${SCHEMA}__schreiben`]) {
      await sql(`DROP OWNED BY ${r}`).catch(() => undefined);
      await sql(`DROP ROLE IF EXISTS ${r}`).catch(() => undefined);
    }
    await db?.end();
  });

  const buche = (ma: string, datum: string, stunden = '8') => run('Buchen', { ma, datum, stunden });

  it('die doppelte Buchung nennt die Felder, wie sie auf der Seite heißen', async () => {
    expect((await buche('M1', '2026-12-01')).status).toBe('success');
    const doppelt = await buche('M1', '2026-12-01');
    expect(doppelt.status).toBe('error');
    expect(doppelt.errorInfo).toMatchObject({
      art: 'record',
      issues: [{ code: 'unique_combination', bound: 'Mitarbeiter, Datum' }],
    });
    expect(JSON.stringify(doppelt)).not.toMatch(/duplicate key|constraint|c_[0-9a-f]{8}/);
    // The stored run says the same — the monitoring reads it later.
    const stored = await sql(
      `SELECT error, error_info FROM app.application_action_run ORDER BY id DESC LIMIT 1`
    );
    expect(JSON.stringify(stored.rows[0])).not.toMatch(/duplicate key/);
    expect(stored.rows[0]).toMatchObject({ error_info: { art: 'record' } });
  });

  it('Wert, Grenze, Verweis und Löschen: je ein Befund am richtigen Feld', async () => {
    const befund = async (ergebnis: ReturnType<typeof run>) =>
      (await ergebnis).errorInfo?.issues?.[0];
    // An empty date does not even reach the table — a sentence about the value, no field.
    expect((await buche('M2', '')).errorInfo).toEqual({
      art: 'database_value',
      teile: { state: '22007' },
    });
    expect(await befund(buche('M2', '2026-12-02', '13'))).toMatchObject({
      label: 'Stunden',
      code: 'out_of_range',
    });
    expect(await befund(buche('M9', '2026-12-02'))).toMatchObject({
      label: 'Mitarbeiter',
      code: 'reference',
    });
    expect(await befund(run('Personal löschen', { ma: 'M1' }))).toMatchObject({
      code: 'referenced',
    });
  });

  it('Regeln des Datenmodells: Statuskette und Regel über mehrere Zeilen', async () => {
    await sql(`UPDATE ${SCHEMA}.zeiten SET status = 'offen'`);
    await sql(`UPDATE ${SCHEMA}.zeiten SET status = 'fertig'`);
    expect((await run('Wieder öffnen')).errorInfo?.issues?.[0]).toMatchObject({
      code: 'transition',
      label: 'Status',
      bound: 'fertig',
    });
    expect((await buche('M2', '2026-12-01')).status).toBe('success');
    await sql(`INSERT INTO ${SCHEMA}.personal (record_key, name) VALUES ('M3', 'Uli')`);
    expect((await buche('M3', '2026-12-01')).errorInfo?.issues?.[0]).toMatchObject({
      code: 'group_rule',
      message: 'An diesem Tag sind schon zwei Einträge gebucht.',
      bound: 'ein_eintrag_je_tag',
    });
  });

  it('ein abgefangener Fehler trägt den Text der Datenbank nicht in die Variablen', async () => {
    const lauf = await run('Gefangen');
    expect(lauf.status).toBe('success');
    expect(lauf.vars?.['ergebnis']).toEqual({
      ok: false,
      error: 'the database rejected the statement (SQLSTATE 42883)',
      errorInfo: { art: 'database', teile: { state: '42883' } },
    });
  });

  it('ein Fehler im SQL selbst: Postgres erklärt ihn dem Admin, der Person nicht', async () => {
    const person = await run('Kaputt');
    expect(person.status).toBe('error');
    expect(person.errorInfo).toEqual({ art: 'database', teile: { state: '42883' } });
    expect(JSON.stringify(person)).not.toContain('make_date');
    const admin = await run('Kaputt', {}, true);
    expect(admin.error).toMatch(/^function make_date\(integer, numeric, integer\) does not exist$/);
    expect(admin.errorInfo?.gegenstelle).toBe(admin.error);
  });
});

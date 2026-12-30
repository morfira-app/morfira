import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { BuilderProblem } from '@morfira/builder-shared';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * SQL of an action that can never run is found without running it (ADR 0641), against a real, fully
 * migrated Postgres and as the role the step runs with. Occasion: “Create care appointments” of the
 * landscaping app called `make_date(integer, numeric, integer)` — `check_app` had nothing to say, the
 * button failed for everyone.
 *
 * Runs only with `TEST_PG_URL` (superuser of a throwaway DB, name with `test`/`wegwerf`).
 */

const URL = process.env['TEST_PG_URL'];
const SCHEMA = 'h_action_sql';

function asRole(role: string): string {
  const u = new globalThis.URL(URL ?? 'postgres://x@127.0.0.1/x');
  u.searchParams.set('options', `-c role=${role}`);
  return u.toString();
}

const BUNDLE = {
  morfiraExport: 1,
  application: { slug: SCHEMA.replace(/_/g, '-'), name: 'Pflege', dbSchema: SCHEMA },
  recordSchemas: [
    {
      collection: 'termine',
      fields: [
        { name: 'titel', label: 'Titel', type: 'text' },
        { name: 'datum', label: 'Datum', type: 'date' },
        { name: 'dauer', label: 'Dauer', type: 'number' },
      ],
    },
  ],
  pages: [],
} as unknown as AppBundle;

describe.skipIf(!URL)('SQL der Aktionsschritte, gelesen von Postgres (ADR 0641)', () => {
  let db: pg.Pool;
  let appId = 0;
  const open: pg.Pool[] = [];
  const schemas = [SCHEMA];
  let check: (steps: Array<Record<string, unknown>>) => Promise<BuilderProblem[]>;
  let tool: (name: string, input: Record<string, unknown>) => Promise<Record<string, unknown>>;
  const sql = (text: string, values: unknown[] = []) => db.query(text, values);
  const write = (query: string, more: Record<string, unknown> = {}) =>
    check([{ id: 'n1', type: 'write', name: 'Schreiben', query, ...more }]);
  const read = (query: string) => check([{ id: 'n1', type: 'query', name: 'Lesen', query }]);
  const reason = async (found: Promise<BuilderProblem[]>) =>
    (await found).map((p) => p.messageParams?.['reason']).join(' | ');

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL, max: 2 });
    process.env['DATABASE_URL'] = URL;
    process.env['READ_DATABASE_URL'] = asRole('app_reader');
    process.env['DDL_DATABASE_URL'] = asRole('app_owner');
    process.env['APP_DB_ROLE_SECRET'] = 'action-sql-test-secret-0123456789abcdef';
    vi.resetModules();
    const { importApp } = await import('../services/app-transfer.js');
    const { pool, readPool, ddlPool } = await import('../db/pool.js');
    const { actionStatementProblems } = await import('../services/actions/statement-check.js');
    const { AGENT_TOOLS } = await import('../services/ai/tools.js');
    open.push(pool, readPool, ddlPool);
    ({ appId } = await importApp(BUNDLE, { username: 'admin' }));
    await sql(`INSERT INTO ${SCHEMA}.termine (record_key, titel) VALUES ('T1', 'bleibt')`);
    check = async (nodes) => (await actionStatementProblems(appId, [['a', { nodes }]])).get('a')!;
    tool = async (name, input) =>
      JSON.parse(
        await AGENT_TOOLS.find((t) => t.definition.name === name)!.handler(input, {
          appId,
          username: 'admin',
          isAdmin: true,
        } as never)
      ) as Record<string, unknown>;
  }, 120_000);

  afterAll(async () => {
    await Promise.all(open.map((p) => p.end().catch(() => undefined)));
    for (const schema of schemas) {
      await sql(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`).catch(() => undefined);
      for (const r of [`"${schema}__lesen"`, `"${schema}__schreiben"`]) {
        await sql(`DROP OWNED BY ${r}`).catch(() => undefined);
        await sql(`DROP ROLE IF EXISTS ${r}`).catch(() => undefined);
      }
    }
    await db?.end();
  });

  /** The statement of the finding, shortened to the call that broke it. */
  const BROKEN = `INSERT INTO termine (record_key, datum)
    SELECT gen_random_uuid()::text, make_date(2026, m::numeric, 1)
      FROM generate_series(1, 12) AS m WHERE \${params.recordKey} <> ''`;

  it('findet, was bei jedem Druck auf den Knopf scheitern würde', async () => {
    expect(await write(BROKEN)).toEqual([
      {
        id: 'step-sql:n1',
        severity: 'error',
        messageKey: 'problems.stepSqlRejected',
        messageParams: {
          name: 'Schreiben',
          reason:
            'function make_date(integer, numeric, integer) does not exist. No function matches the given name and argument types. You might need to add explicit type casts.',
        },
        targetId: 'n1',
      },
    ]);
    expect(await reason(write(`UPDATE termine SET titl = 'x' WHERE record_key = 'T1'`))).toContain(
      'column "titl" of relation "termine" does not exist'
    );
    expect(await reason(read('SELECT * FROM termin'))).toContain('"termin" does not exist');
    expect(await reason(read('SELECT titel FROM termine WHERE'))).toMatch(/syntax error/);
    expect(await reason(read(`SELECT 1 FROM termine WHERE datum = 'heute früh'`))).toMatch(
      /invalid input syntax for type date/
    );
  });

  it('lässt durch, was laufen kann — mit offenen Platzhaltern in jeder Schreibweise', async () => {
    for (const query of [
      BROKEN.replace('m::numeric', 'm'),
      "UPDATE termine SET titel = '${params.titel}', dauer = ${vars.dauer|1}::numeric WHERE record_key = ${params.recordKey};",
      '-- Kopf\n/* und noch einer */ DELETE FROM termine WHERE datum < ${sys.NOW}::date',
      `WITH alt AS (SELECT record_key FROM termine WHERE titel = \${params.titel})
         UPDATE termine t SET titel = 'neu' FROM alt WHERE t.record_key = alt.record_key`,
      "INSERT INTO termine (record_key, titel) VALUES (${vars.nr}, '%' || ${params.titel} || '%')",
      `UPDATE termine SET titel = 'x' WHERE record_key = ANY(\${vars.keys}) AND \${params.f||true}`,
    ])
      expect(await write(query), query).toEqual([]);
    expect(
      await read("SELECT titel, 'Preis: $1' AS text FROM termine LIMIT ${params.n|10}")
    ).toEqual([]);
  });

  it('nennt einen Platzhalter, der mitten im Text steht, beim Namen', async () => {
    for (const query of [
      "SELECT * FROM termine WHERE titel LIKE '%${params.suche}%'",
      "SELECT * FROM termine WHERE datum > current_date - interval '${params.tage} days'",
      'SELECT * FROM termine -- für ${params.kunde}',
    ])
      expect(
        (await read(query)).map((p) => p.messageKey),
        query
      ).toEqual(['problems.stepTokenInText']);
    // An apostrophe in a comment opens no text: the real reason is said, not this one.
    expect(
      await reason(
        read(
          "-- today's jobs\nSELECT * FROM termin WHERE titel = ${params.t} AND dauer::text = '1'"
        )
      )
    ).toContain('"termin" does not exist');
    // The same three fail at runtime, that is why the check may say “never”.
    expect(await reason(read('SELECT * FROM termine WHERE record_key = $1'))).toBe(
      'there is no parameter $1'
    );
  });

  it('kennt auch die Regeln, die der Schritt selbst durchsetzt', async () => {
    expect(await reason(read(`DELETE FROM termine WHERE titel = 'x'`))).toMatch(/Only SELECT/);
    expect(await reason(write('DELETE FROM termine'))).toMatch(/ALL rows/);
    expect(await write('DELETE FROM termine', { allRows: true })).toEqual([]);
  });

  it('schweigt, wo es nichts wissen kann', async () => {
    // Not to be prepared, but runnable.
    expect(await write('TRUNCATE termine', { allRows: true })).toEqual([]);
    // Another database with a dialect of its own.
    expect(await write('SELECT TOP 5 * FROM kunden', { connectorId: 3 })).toEqual([]);
    // Several statements without a value run one after the other.
    expect(
      await write(
        `UPDATE termine SET dauer = 1 WHERE record_key = 'T1'; SELECT count(*) FROM termine`
      )
    ).toEqual([]);
    // A table that the step before creates.
    expect(
      await check([
        { id: 'a', type: 'write', query: 'CREATE TEMP TABLE zwischen AS SELECT 1 AS n' },
        { id: 'b', type: 'write', query: 'INSERT INTO zwischen VALUES (2)' },
      ])
    ).toEqual([]);
    for (const query of [
      'DROP TABLE IF EXISTS zwischen; CREATE TEMP TABLE zwischen AS SELECT 1 AS n',
      'SELECT record_key AS n INTO TEMP zwischen FROM termine WHERE titel = ${params.titel}',
    ])
      expect(
        await check([
          { id: 'a', type: 'write', query },
          { id: 'b', type: 'write', query: 'SELECT n FROM zwischen' },
        ]),
        query
      ).toEqual([]);
    // “No” by a failing cast has a finding of its own (ADR 0387).
    expect(await read(`SELECT 'Betrag zu hoch'::int`)).toEqual([]);
  });

  it('führt nichts aus — auch nicht, was sich an die Anweisung anhängt', async () => {
    await write(`DELETE FROM termine WHERE record_key = 'T1'`);
    // With a value in it the run refuses several statements; so does the check, before any of them.
    expect(
      await reason(
        write(
          `UPDATE termine SET dauer = 1 WHERE titel = \${params.t}; COMMIT; DELETE FROM termine WHERE titel <> ''`
        )
      )
    ).toMatch(/multiple commands/);
    expect((await sql(`SELECT titel, dauer FROM ${SCHEMA}.termine`)).rows).toEqual([
      { titel: 'bleibt', dauer: null },
    ]);
    // Nothing stays on the connections of the app either.
    const { pool } = await import('../db/pool.js');
    const left = await pool.query('SELECT name FROM pg_prepared_statements');
    expect(left.rows).toEqual([]);
  });

  it('der Assistent erfährt es beim Speichern und in check_app', async () => {
    const steps = [{ type: 'write', name: 'Termine anlegen', query: BROKEN }];
    const created = await tool('create_action', { name: 'Termine erzeugen', steps });
    expect(created).toMatchObject({
      created: true,
      sqlProblems: [{ step: 'Termine anlegen', problem: expect.stringContaining('make_date') }],
      sqlNote: expect.stringContaining('fail on EVERY run'),
    });
    const before = await tool('check_app', {});
    expect(before).toMatchObject({
      actions: [
        {
          name: 'Termine erzeugen',
          problems: expect.arrayContaining([
            expect.objectContaining({ messageKey: 'problems.stepSqlRejected', severity: 'error' }),
          ]),
        },
      ],
    });
    const updated = await tool('update_action', {
      actionId: created['actionId'],
      steps: [{ ...steps[0], query: BROKEN.replace('m::numeric', 'm') }],
    });
    expect(updated).not.toHaveProperty('sqlProblems');
    const after = await tool('check_app', {});
    expect(JSON.stringify(after['actions'])).not.toContain('stepSqlRejected');
    expect(after).not.toHaveProperty('actionSqlNote');
  });

  it('das „Probleme“-Fenster des Editors bekommt dieselbe Antwort', async () => {
    const { createApp } = await import('../app.js');
    const { signToken } = await import('../middleware/auth.js');
    const token = (isAdmin: boolean) =>
      signToken({
        userId: 1,
        username: 'admin',
        displayName: 'Admin',
        domain: 'morfira',
        roles: isAdmin ? ['admin'] : [],
        isAdmin,
        isSuperAdmin: isAdmin,
      });
    const ask = (nodes: unknown, isAdmin = true) =>
      request(createApp())
        .post(`/api/admin/apps/${appId}/actions/check-sql`)
        .set('Authorization', `Bearer ${token(isAdmin)}`)
        .send({ nodes });
    const nodes = [{ id: 'n7', type: 'write', query: BROKEN }];
    const res = await ask(nodes).expect(200);
    expect(res.body.data).toEqual([
      expect.objectContaining({ messageKey: 'problems.stepSqlRejected', targetId: 'n7' }),
    ]);
    await ask(nodes, false).expect(403);
    await ask([{ id: 'n7', type: 'http_request' }]).expect(400);
  });

  /** The statements we ship are held to the same standard, in the schema the app gets on creation. */
  it('jede mitgelieferte Vorlage: das SQL ihrer Aktionen kann laufen', async () => {
    const { vorlageAlsAppBuendel } = await import('../services/vorlage-anlegen.js');
    const { importApp } = await import('../services/app-transfer.js');
    const { actionStatementProblems } = await import('../services/actions/statement-check.js');
    const templates = await sql(
      `SELECT name, bundle FROM app.app_template
        WHERE created_by = 'system' AND bundle::text ~ '"type": "(query|write)"' ORDER BY id`
    );
    expect(templates.rows.length).toBeGreaterThanOrEqual(6);
    let steps = 0;
    for (const [i, { name, bundle }] of templates.rows.entries()) {
      const app = await importApp(await vorlageAlsAppBuendel(bundle, () => 'de'), {
        slug: `h-action-sql-${i}`,
        username: 'admin',
      });
      const { db_schema } = (
        await sql('SELECT db_schema FROM app.application WHERE id = $1', [app.appId])
      ).rows[0] as { db_schema: string };
      schemas.push(db_schema);
      const actions = await sql(
        'SELECT name, config FROM app.application_action WHERE app_id = $1',
        [app.appId]
      );
      steps += JSON.stringify(actions.rows).match(/"type":"(?:query|write)"/g)?.length ?? 0;
      const found = await actionStatementProblems(
        app.appId,
        actions.rows.map((a) => [a.name as string, a.config as unknown] as const)
      );
      expect(
        [...found].filter(([, problems]) => problems.length > 0),
        name
      ).toEqual([]);
    }
    expect(steps).toBeGreaterThanOrEqual(60);
  }, 180_000);
});

import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import type { ContextTree } from '@morfira/types';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * “ich” and “heute” (“me” and “today”) in the context of an app against a **real** Postgres (demo
 * finding A10, ADR 0393).
 *
 * In the architecture firm, the assistant built two invisible KPI tiles with an SQL source for
 * “Erfasst von = ich” and “Frist = in 14 Tagen”. Now the app names its people table
 * (`meta.persons`), and `applyAppVariables` sets `${user.RECORD}`; `${sys.TODAY}` is the calendar
 * day of the instance. Whether the query works on the app's table only a database can tell.
 *
 * Runs only with `TEST_PG_URL` as **superuser** of a throwaway DB on which `scripts/db/rollen.sql`
 * has run. If the schema is missing, all migrations run first.
 */

const URL = process.env['TEST_PG_URL'];
const halter: { db?: pg.Pool } = {};

vi.mock('../db/pool.js', () => ({
  pool: {
    query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p),
    connect: () => halter.db!.connect(),
  },
  ddlPool: {
    query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p),
    connect: () => halter.db!.connect(),
  },
  queryReadOnly: vi.fn(),
}));

const { applyAppVariables } = await import('../services/app-variables.js');
const { kalendertag } = await import('../services/records/datums-ausdruecke.js');
const { AUFBAU_TOOLS } = await import('../services/ai/tools-aufbau.js');
const setAppPersons = AUFBAU_TOOLS.find((t) => t.definition.name === 'set_app_persons')!;

const SCHEMA = 'wegwerf_ich_heute';

function kontext(username: string): ContextTree {
  return {
    sys: { TODAY: '1999-01-01' },
    user: { USERNAME: username, DISPLAY_NAME: username, ROLES: [] },
    app: { APP_ID: 0, APP_NAME: '' },
    page: { PAGE_ID: 0, PAGE_NAME: '', PAGE_SLUG: '', elements: {} },
    params: {},
    flow: {},
  } as unknown as ContextTree;
}

describe.skipIf(!URL)('ich und heute gegen Postgres', () => {
  let db: pg.Pool;
  let owner: pg.PoolClient;
  let appId = 0;
  let ohnePersonen = 0;

  const aufraeumen = async () => {
    await db.query('ALTER TABLE app.application DISABLE TRIGGER morfira_app_schutz');
    try {
      await db.query(`DELETE FROM app.application WHERE slug IN ('ich-test', 'ich-test-ohne')`);
    } finally {
      await db.query('ALTER TABLE app.application ENABLE TRIGGER morfira_app_schutz');
    }
    await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
    await db.query(`DELETE FROM app.instance_setting WHERE key = 'ai.usage.timezone'`);
  };

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL });
    halter.db = db;
    const da = await db.query(
      "SELECT to_regprocedure('app.collection_sync_schutz(int,text,text)') AS f"
    );
    if (!da.rows[0].f) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    await aufraeumen();
    owner = await db.connect();
    await owner.query('SET ROLE app_owner');
    appId = (
      await owner.query<{ id: number }>(
        `INSERT INTO app.application (slug, name, meta, db_schema)
         VALUES ('ich-test', 'Ich', $1::jsonb, $2) RETURNING id`,
        [
          JSON.stringify({ persons: { collection: 'mitarbeitende', loginField: 'benutzer' } }),
          SCHEMA,
        ]
      )
    ).rows[0]!.id;
    ohnePersonen = (
      await owner.query<{ id: number }>(
        `INSERT INTO app.application (slug, name, meta, db_schema)
         VALUES ('ich-test-ohne', 'Ohne', '{}', 'wegwerf_ich_ohne') RETURNING id`
      )
    ).rows[0]!.id;
    await owner.query(`CREATE SCHEMA ${SCHEMA}`);
    const fields = [
      { name: 'name', type: 'text' },
      { name: 'benutzer', type: 'text' },
      { name: 'personalnr', type: 'number' },
    ];
    await owner.query(
      `INSERT INTO app.application_record_schema (app_id, collection, fields, key_field, meta)
       VALUES ($1, 'mitarbeitende', $2::jsonb, NULL, '{}'::jsonb)`,
      [appId, JSON.stringify(fields)]
    );
    await owner.query('SELECT app.collection_create_table($1, $2, $3, $4::jsonb, NULL)', [
      appId,
      SCHEMA,
      'mitarbeitende',
      JSON.stringify(fields),
    ]);
    await owner.query(
      `INSERT INTO ${SCHEMA}.mitarbeitende (record_key, name, benutzer) VALUES
         ('m1', 'Anna Hofmann', 'Anna'), ('m2', 'Ben', 'ben'), ('m3', 'Ben Zwei', 'BEN '),
         ('m4', 'Ohne Login', NULL)`
    );
  });

  afterAll(async () => {
    if (owner) {
      await owner.query('RESET ROLE');
      owner.release();
    }
    if (db) {
      await aufraeumen();
      await db.end();
    }
  });

  it('setzt user.RECORD aus der Personen-Tabelle — ohne Groß-/Kleinschreibung', async () => {
    const k = kontext('anna');
    await applyAppVariables(k, appId);
    expect(k.user.RECORD).toBe('m1');
    expect(k.app.APP_SLUG).toBe('ich-test');
  });

  it('nicht eindeutig oder nicht vorhanden: kein RECORD statt der erstbesten Zeile', async () => {
    const ben = kontext('Ben');
    await applyAppVariables(ben, appId);
    expect(ben.user.RECORD).toBeUndefined();
    const fremd = kontext('admin');
    await applyAppVariables(fremd, appId);
    expect(fremd.user.RECORD).toBeUndefined();
  });

  it('eine App ohne Personen-Tabelle fragt nicht und setzt nichts', async () => {
    const k = kontext('anna');
    await applyAppVariables(k, ohnePersonen);
    expect(k.user.RECORD).toBeUndefined();
    expect(k.app.APP_SLUG).toBe('ich-test-ohne');
  });

  it('sys.TODAY ist der Kalendertag in der Zeitzone der Instanz', async () => {
    // Kiritimati is at UTC+14 — it is almost always a different day there than in UTC.
    await db.query(
      `INSERT INTO app.instance_setting (key, value) VALUES ('ai.usage.timezone', 'Pacific/Kiritimati')`
    );
    const k = kontext('anna');
    await applyAppVariables(k, appId);
    expect(k.sys.TODAY).toBe(kalendertag(new Date(), 'Pacific/Kiritimati'));
    await db.query(`DELETE FROM app.instance_setting WHERE key = 'ai.usage.timezone'`);
    const ohne = kontext('anna');
    await applyAppVariables(ohne, appId);
    expect(ohne.sys.TODAY).toBe(kalendertag(new Date(), 'Europe/Berlin'));
  });

  it('set_app_persons prüft Tabelle und Feld, schreibt meta.persons und nennt den alten Stand', async () => {
    const ctx = { appId: ohnePersonen, username: 'admin', lockedAppId: ohnePersonen };
    await expect(
      setAppPersons.handler({ collection: 'leute', loginField: 'benutzer' }, ctx as never)
    ).rejects.toThrow(/no table 'leute'/);

    const ctxApp = { appId, username: 'admin', lockedAppId: appId };
    await expect(
      setAppPersons.handler({ collection: 'mitarbeitende', loginField: 'login' }, ctxApp as never)
    ).rejects.toThrow(/no field 'login' — text fields: name, benutzer/);
    await expect(
      setAppPersons.handler(
        { collection: 'mitarbeitende', loginField: 'personalnr' },
        ctxApp as never
      )
    ).rejects.toThrow(/is a number field/);

    const antwort = JSON.parse(
      await setAppPersons.handler(
        { collection: 'mitarbeitende', loginField: 'name' },
        ctxApp as never
      )
    ) as { persons: unknown };
    expect(antwort.persons).toEqual({ collection: 'mitarbeitende', loginField: 'name' });
    const k = kontext('anna hofmann');
    await applyAppVariables(k, appId);
    expect(k.user.RECORD).toBe('m1');

    // Remove it and return to the initial state.
    await setAppPersons.handler({ collection: null }, ctxApp as never);
    const meta = await db.query<{ meta: Record<string, unknown> }>(
      'SELECT meta FROM app.application WHERE id = $1',
      [appId]
    );
    expect(meta.rows[0]!.meta['persons']).toBeUndefined();
    await setAppPersons.handler(
      { collection: 'mitarbeitende', loginField: 'benutzer' },
      ctxApp as never
    );
  });
});

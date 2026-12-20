import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Recycle bin (ADR 0612, README limitation “deleted records go to no recycle bin”, fixed 2026-12):
 * the log trigger records the state before every delete (mig. 324), the app's managers list and
 * restore deleted records for 30 days, afterwards the content is removed.
 *
 * Against a fully migrated Postgres: the trigger of mig. 324 is what is being tested.
 * Runs only with `TEST_PG_URL` against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];
const SCHEMA = `korb_${Date.now()}`;

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: {
    query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  },
  queryReadOnly: vi.fn(),
  checkDbConnection: vi.fn().mockResolvedValue(true),
}));
// The table lives in a schema of its own; the app's data model is not under test here.
vi.mock('../services/records/collection-table.js', async (orig) => ({
  ...(await orig<typeof import('../services/records/collection-table.js')>()),
  resolveCollectionTable: async (_db: unknown, appId: number, collection: string) => ({
    appId,
    collection,
    dbSchema: SCHEMA,
    ident: `"${SCHEMA}"."${collection}"`,
    schema: { fields: [] },
  }),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { papierkorbLeeren, PAPIERKORB_TAGE } = await import('../services/records/papierkorb.js');

const app = createApp();
const token = (username: string, isAdmin = false) =>
  signToken({
    userId: 1,
    username,
    displayName: username,
    domain: 'morfira',
    roles: [],
    isAdmin,
    isSuperAdmin: isAdmin,
  });

describe.skipIf(!URL)('Papierkorb gegen Postgres', () => {
  let appId = 0;

  const als = async (wer: string, sql: string) => {
    const c = await halter.db!.connect();
    try {
      await c.query('BEGIN');
      await c.query("SELECT set_config('morfira.user', $1, true)", [wer]);
      await c.query(sql);
      await c.query('COMMIT');
    } finally {
      c.release();
    }
  };
  const liste = async (wer = token('verwalterin')) =>
    (
      await request(app)
        .get(`/api/apps/${appId}/papierkorb`)
        .set('Authorization', `Bearer ${wer}`)
        .expect(200)
    ).body.data as Array<{ id: number; recordKey: string; daten: Record<string, unknown> }>;
  const kunden = async () =>
    (await halter.db!.query(`SELECT record_key, name FROM "${SCHEMA}".kunden ORDER BY 1`)).rows;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query("SELECT to_regproc('app.papierkorb_leeren') AS f");
    if (!da.rows[0].f) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    appId = (
      await halter.db.query<{ id: number }>(
        'INSERT INTO app.application (slug, name, db_schema) VALUES ($1::text, $1::text, $1::text) RETURNING id',
        [SCHEMA]
      )
    ).rows[0]!.id;
    // App roles live in app_role/app_role_member since mig. 215 (application_user_role is a view).
    await halter.db.query(
      `WITH r AS (
         INSERT INTO app.app_role (app_id, name, level, builtin)
         VALUES ($1, 'admin', 'admin', true), ($1, 'viewer', 'viewer', true)
         ON CONFLICT (app_id, name) DO UPDATE SET name = EXCLUDED.name
         RETURNING id, name)
       INSERT INTO app.app_role_member (role_id, principal)
       SELECT id, CASE name WHEN 'admin' THEN 'verwalterin' ELSE 'leser' END FROM r`,
      [appId]
    );
    await halter.db.query(`
      CREATE SCHEMA "${SCHEMA}";
      CREATE TABLE "${SCHEMA}"._suche (collection text, record_key text, text text,
        PRIMARY KEY (collection, record_key));
      CREATE TABLE "${SCHEMA}".kunden (record_key text PRIMARY KEY, name text, ort text,
        _erstellt timestamptz NOT NULL DEFAULT now(), _geaendert timestamptz NOT NULL DEFAULT now(),
        _anonymisiert timestamptz);
      CREATE TRIGGER morfira_protokoll AFTER INSERT OR UPDATE OR DELETE ON "${SCHEMA}".kunden
        FOR EACH ROW EXECUTE FUNCTION app.collection_protokoll('${appId}', 'kunden');
      -- As in operation: the app's schema belongs to app_owner, under whom the log trigger runs.
      ALTER SCHEMA "${SCHEMA}" OWNER TO app_owner;
      ALTER TABLE "${SCHEMA}"._suche OWNER TO app_owner;
      ALTER TABLE "${SCHEMA}".kunden OWNER TO app_owner;`);
    await als(
      'mensch',
      `INSERT INTO "${SCHEMA}".kunden (record_key, name, ort) VALUES
         ('K1', 'Meier', 'Ulm'), ('K2', 'Huber', NULL)`
    );
  });

  afterAll(async () => {
    await halter.db?.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
    if (appId) await halter.db?.query('DELETE FROM app.application WHERE id = $1', [appId]);
    await halter.db?.end();
  });

  it('a record deleted by a person lands in the bin with its content, and comes back', async () => {
    await als('mensch', `DELETE FROM "${SCHEMA}".kunden WHERE record_key = 'K1'`);
    const eintrag = (await liste()).find((e) => e.recordKey === 'K1')!;
    expect(eintrag.daten).toMatchObject({ name: 'Meier', ort: 'Ulm' });

    await request(app)
      .post(`/api/apps/${appId}/papierkorb/${eintrag.id}/wiederherstellen`)
      .set('Authorization', `Bearer ${token('verwalterin')}`)
      .expect(200);
    expect(await kunden()).toEqual([
      { record_key: 'K1', name: 'Meier' },
      { record_key: 'K2', name: 'Huber' },
    ]);
    // Restored: no longer in the bin, a second restore is refused.
    expect((await liste()).some((e) => e.recordKey === 'K1')).toBe(false);
    await request(app)
      .post(`/api/apps/${appId}/papierkorb/${eintrag.id}/wiederherstellen`)
      .set('Authorization', `Bearer ${token('verwalterin')}`)
      .expect(404);
    const audit = await halter.db!.query(
      "SELECT username FROM app.audit_log WHERE app_id = $1 AND action = 'restore'",
      [appId]
    );
    expect(audit.rows).toEqual([{ username: 'verwalterin' }]);
  });

  it('is for the managers of the app only', async () => {
    await request(app)
      .get(`/api/apps/${appId}/papierkorb`)
      .set('Authorization', `Bearer ${token('leser')}`)
      .expect(403);
    await request(app)
      .get(`/api/apps/${appId}/papierkorb`)
      .set('Authorization', `Bearer ${token('chefin', true)}`)
      .expect(200);
  });

  it('after the period the record is gone from the bin and its content is removed', async () => {
    await als('mensch', `DELETE FROM "${SCHEMA}".kunden WHERE record_key = 'K2'`);
    expect((await liste()).some((e) => e.recordKey === 'K2')).toBe(true);
    // Age the delete beyond the period (the superuser may; the runtime role may not).
    await halter.db!.query(
      `UPDATE app.application_record_history SET changed_at = now() - make_interval(days => $3::int + 1)
        WHERE app_id = $1 AND record_key = $2 AND action = 'delete'`,
      [appId, 'K2', PAPIERKORB_TAGE]
    );
    expect((await liste()).some((e) => e.recordKey === 'K2')).toBe(false);
    expect(await papierkorbLeeren()).toBeGreaterThanOrEqual(1);
    const rest = await halter.db!.query(
      "SELECT vorher FROM app.application_record_history WHERE app_id = $1 AND record_key = 'K2' AND action = 'delete'",
      [appId]
    );
    expect(rest.rows).toEqual([{ vorher: null }]);
  });
});

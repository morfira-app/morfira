import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Shifting demo data to today against a **real** Postgres (demo finding L12, ADR 0390): the
 * shift writes with `date + int` or `timestamptz + interval` directly into the app's tables —
 * whether that works as the runtime role, writes the history with a run ID and gets past the
 * lock protection (ADR 0320) without touching it, only a real database shows.
 *
 * Runs only with `TEST_PG_URL` as **superuser** of a throwaway DB on which `scripts/db/rollen.sql`
 * ran. If the schema is missing, all migrations run first.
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

const { verschiebeDemoDaten } = await import('../services/records/demo-daten.js');
const { runInDatenLauf } = await import('../services/records/daten-lauf.js');

const SCHEMA = 'wegwerf_demo_daten';

describe.skipIf(!URL)('Demo-Daten verschieben gegen Postgres', () => {
  let db: pg.Pool;
  let owner: pg.PoolClient;
  let rt: pg.PoolClient;
  let appId = 0;

  const tabelle = async (
    collection: string,
    fields: unknown[],
    meta: Record<string, unknown> = {}
  ) => {
    await owner.query(
      `INSERT INTO app.application_record_schema (app_id, collection, fields, key_field, meta)
       VALUES ($1, $2, $3::jsonb, NULL, $4::jsonb)`,
      [appId, collection, JSON.stringify(fields), JSON.stringify(meta)]
    );
    await owner.query('SELECT app.collection_create_table($1, $2, $3, $4::jsonb, NULL)', [
      appId,
      SCHEMA,
      collection,
      JSON.stringify(fields),
    ]);
    await owner.query('SELECT app.collection_sync_schutz($1, $2, $3)', [appId, SCHEMA, collection]);
  };

  const aufraeumen = async () => {
    await db.query('ALTER TABLE app.application DISABLE TRIGGER morfira_app_schutz');
    try {
      await db.query(`DELETE FROM app.application WHERE slug = 'demo-daten-test'`);
    } finally {
      await db.query('ALTER TABLE app.application ENABLE TRIGGER morfira_app_schutz');
    }
    await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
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
    owner = await db.connect();
    await owner.query('SET ROLE app_owner');
    rt = await db.connect();
    await rt.query('SET ROLE app_rt');
  });

  beforeEach(async () => {
    await aufraeumen();
    appId = (
      await owner.query<{ id: number }>(
        `INSERT INTO app.application (slug, name, meta, db_schema)
         VALUES ('demo-daten-test', 'Demo-Daten', '{}', $1) RETURNING id`,
        [SCHEMA]
      )
    ).rows[0]!.id;
    await owner.query(`CREATE SCHEMA ${SCHEMA}`);
    await owner.query(`GRANT USAGE ON SCHEMA ${SCHEMA} TO app_rt`);
    await owner.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA ${SCHEMA}
         GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rt`
    );
    await tabelle('chargen', [
      { name: 'artikel', type: 'text' },
      { name: 'mhd', type: 'date' },
      { name: 'geliefert', type: 'datetime' },
    ]);
    await tabelle(
      'rechnungen',
      [
        { name: 'status', type: 'select', options: ['entwurf', 'festgeschrieben'] },
        { name: 'datum', type: 'date' },
      ],
      { lock: { field: 'status', values: ['festgeschrieben'] } }
    );
    await tabelle('notizen', [{ name: 'text', type: 'text' }]);
    // A uniqueness constraint with a date column — like the time booking `(mitarbeiter, datum,
    // auftrag)` of the roofer demo, on which the first version failed live.
    await tabelle(
      'dienste',
      [
        { name: 'tag', type: 'date', unique: true },
        { name: 'status', type: 'select', options: ['offen', 'fest'] },
      ],
      { lock: { field: 'status', values: ['fest'] } }
    );

    await owner.query(
      `INSERT INTO ${SCHEMA}.chargen (record_key, artikel, mhd, geliefert) VALUES
         ('c1', 'Milch', '2026-11-06', '2026-11-04T07:30:00+01:00'),
         ('c2', 'Brot', NULL, NULL)`
    );
    await owner.query(
      `INSERT INTO ${SCHEMA}.rechnungen (record_key, status, datum) VALUES
         ('r1', 'entwurf', '2026-11-01'),
         ('r2', 'festgeschrieben', '2026-10-20'),
         ('r3', NULL, '2026-10-30')`
    );
    await owner.query(`INSERT INTO ${SCHEMA}.notizen (record_key, text) VALUES ('n1', 'x')`);
    await owner.query(
      `INSERT INTO ${SCHEMA}.dienste (record_key, tag, status) VALUES
         ('d1', '2026-11-01', 'offen'), ('d2', '2026-11-08', 'offen'), ('d3', '2026-11-15', 'offen')`
    );
  });

  afterAll(async () => {
    for (const c of [owner, rt]) {
      if (!c) continue;
      await c.query('RESET ROLE');
      c.release();
    }
    if (db) {
      await aufraeumen();
      await db.end();
    }
  });

  it('verschiebt jedes Datums- und Zeitfeld um dieselben Tage — als Laufzeitrolle', async () => {
    const ergebnis = await verschiebeDemoDaten(rt, appId, 7, 'admin');

    // Tables without a date field are not in the result; the locked row does not count.
    expect(ergebnis).toEqual({ tage: 7, tabellen: { chargen: 2, dienste: 3, rechnungen: 2 } });

    const c = await db.query<{ record_key: string; mhd: string | null; geliefert: string | null }>(
      `SELECT record_key, mhd::text AS mhd,
              to_char(geliefert AT TIME ZONE 'Europe/Berlin', 'YYYY-MM-DD HH24:MI') AS geliefert
         FROM ${SCHEMA}.chargen ORDER BY record_key`
    );
    expect(c.rows).toEqual([
      { record_key: 'c1', mhd: '2026-11-13', geliefert: '2026-11-11 07:30' },
      { record_key: 'c2', mhd: null, geliefert: null },
    ]);
  });

  it('lässt festgeschriebene Zeilen unberührt, auch ohne Status verschiebt es', async () => {
    await verschiebeDemoDaten(rt, appId, -3, 'admin');
    const r = await db.query<{ record_key: string; datum: string }>(
      `SELECT record_key, datum::text AS datum FROM ${SCHEMA}.rechnungen ORDER BY record_key`
    );
    expect(r.rows).toEqual([
      { record_key: 'r1', datum: '2026-10-29' },
      { record_key: 'r2', datum: '2026-10-20' },
      { record_key: 'r3', datum: '2026-10-27' },
    ]);
  });

  it('schreibt die Historie mit Urheber und Lauf — die Rücknahme des Laufs findet die Zeilen', async () => {
    const lauf = (
      await db.query<{ id: number }>(
        `INSERT INTO app.ai_run (app_id, username, prompt) VALUES ($1, 'admin', 'Demo verschieben')
         RETURNING id`,
        [appId]
      )
    ).rows[0]!.id;
    await runInDatenLauf(lauf, () => verschiebeDemoDaten(rt, appId, 1, 'admin'));
    const h = await db.query<{ collection: string; record_key: string; changed_by: string }>(
      `SELECT collection, record_key, changed_by FROM app.application_record_history
        WHERE app_id = $1 AND run_id = $2 AND action = 'update' ORDER BY collection, record_key`,
      [appId, lauf]
    );
    expect(h.rows.map((r) => `${r.collection}/${r.record_key}`)).toEqual([
      'chargen/c1',
      'chargen/c2',
      'dienste/d1',
      'dienste/d2',
      'dienste/d3',
      'rechnungen/r1',
      'rechnungen/r3',
    ]);
    expect(new Set(h.rows.map((r) => r.changed_by))).toEqual(new Set(['admin']));
  });

  it('ist eine Transaktion: scheitert eine Tabelle, bleibt auch die andere', async () => {
    // The runtime role may not write to `rechnungen` — the second UPDATE fails.
    await owner.query(`REVOKE UPDATE ON ${SCHEMA}.rechnungen FROM app_rt`);
    await expect(verschiebeDemoDaten(rt, appId, 5, 'admin')).rejects.toThrow();
    const c = await db.query<{ mhd: string }>(
      `SELECT mhd::text AS mhd FROM ${SCHEMA}.chargen WHERE record_key = 'c1'`
    );
    expect(c.rows[0]!.mhd).toBe('2026-11-06');
  });

  it('schiebt eine Kette über einen Eindeutigkeits-Constraint — vorwärts und zurück', async () => {
    // +7: d1 lands on d2, d2 on d3 — in one statement that fails per row (23505).
    await verschiebeDemoDaten(rt, appId, 7, 'admin');
    const tage = async () =>
      (
        await db.query<{ tag: string }>(
          `SELECT tag::text AS tag FROM ${SCHEMA}.dienste ORDER BY record_key`
        )
      ).rows.map((r) => r.tag);
    expect(await tage()).toEqual(['2026-11-08', '2026-11-15', '2026-11-22']);
    await verschiebeDemoDaten(rt, appId, -7, 'admin');
    expect(await tage()).toEqual(['2026-11-01', '2026-11-08', '2026-11-15']);
  });

  it('meldet einen echten Konflikt mit 409 — und verschiebt dann gar nichts', async () => {
    // d3 is locked and stays on Nov 15; d2 would land there.
    await owner.query(`UPDATE ${SCHEMA}.dienste SET status = 'fest' WHERE record_key = 'd3'`);
    await expect(verschiebeDemoDaten(rt, appId, 7, 'admin')).rejects.toMatchObject({
      statusCode: 409,
      message: expect.stringContaining('dienste'),
    });
    const c = await db.query<{ mhd: string }>(
      `SELECT mhd::text AS mhd FROM ${SCHEMA}.chargen WHERE record_key = 'c1'`
    );
    expect(c.rows[0]!.mhd).toBe('2026-11-06');
  });
});

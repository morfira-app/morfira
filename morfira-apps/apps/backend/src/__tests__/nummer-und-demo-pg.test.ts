import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Invoice number on issuing and demo records against a **real** Postgres (demo finding A11,
 * ADR 0394). Both live in database triggers — auto value (ADR 0259) and locking (“Festschreiben”, ADR
 * 0320) —, so only a database proves it: that the number is only created on the transition, that a
 * demo invoice can go despite the lock and retention, and that a real invoice can never
 * be declared a demo after the fact.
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

const { entferneDemoDaten, markiereDemo, zaehleDemo } =
  await import('../services/records/demo-daten.js');
const { upsertRecord } = await import('../services/records/record-store.js');

const SCHEMA = 'wegwerf_nummer_demo';

describe.skipIf(!URL)('Nummer beim Stellen und Demo-Datensätze gegen Postgres', () => {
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
    await owner.query('SELECT app.collection_sync_auto($1, $2, $3)', [appId, SCHEMA, collection]);
    await owner.query('SELECT app.collection_sync_schutz($1, $2, $3)', [appId, SCHEMA, collection]);
  };

  const aufraeumen = async () => {
    await db.query('ALTER TABLE app.application DISABLE TRIGGER morfira_app_schutz');
    try {
      await db.query(`DELETE FROM app.application WHERE slug = 'nummer-demo-test'`);
    } finally {
      await db.query('ALTER TABLE app.application ENABLE TRIGGER morfira_app_schutz');
    }
    await db.query(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`);
  };

  /** A transaction as the runtime role. */
  const alsLaufzeit = async (schritte: (c: pg.PoolClient) => Promise<void>) => {
    await rt.query('BEGIN');
    try {
      await schritte(rt);
      await rt.query('COMMIT');
    } catch (err) {
      await rt.query('ROLLBACK');
      throw err;
    }
  };

  const zeilen = async (collection: string) =>
    (
      await db.query<{ record_key: string; nummer: string | null; status: string }>(
        `SELECT record_key, nummer, status FROM ${SCHEMA}.${collection} ORDER BY record_key`
      )
    ).rows;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL });
    halter.db = db;
    const da = await db.query("SELECT to_regprocedure('app.demo_entfernen(int)') AS f");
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
         VALUES ('nummer-demo-test', 'Nummer und Demo', '{}', $1) RETURNING id`,
        [SCHEMA]
      )
    ).rows[0]!.id;
    await owner.query(`CREATE SCHEMA ${SCHEMA}`);
    await owner.query(`GRANT USAGE ON SCHEMA ${SCHEMA} TO app_rt`);
    await owner.query(
      `ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA ${SCHEMA}
         GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rt`
    );
    await tabelle(
      'rechnungen',
      [
        {
          name: 'nummer',
          type: 'text',
          auto: {
            kind: 'sequence',
            format: 'R-{0000}',
            // Without `gapless`: so far the service drew the number in advance for plain “unique”.
            assignOn: { field: 'status', values: ['gestellt', 'bezahlt'] },
          },
        },
        { name: 'status', type: 'select', options: ['entwurf', 'gestellt', 'bezahlt'] },
      ],
      { lock: { field: 'status', values: ['gestellt', 'bezahlt'] }, retention: { years: 8 } }
    );
    await tabelle('positionen', [
      { name: 'rechnung', type: 'text' },
      { name: 'text', type: 'text' },
    ]);
    await owner.query(
      `ALTER TABLE ${SCHEMA}.positionen ADD CONSTRAINT positionen_rechnung_fk
         FOREIGN KEY (rechnung) REFERENCES ${SCHEMA}.rechnungen (record_key)`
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

  it('die Nummer entsteht beim Stellen — in der Reihenfolge des Stellens, nicht der Entwürfe', async () => {
    await alsLaufzeit(async (c) => {
      await c.query(
        `INSERT INTO ${SCHEMA}.rechnungen (record_key, status) VALUES ('a', 'entwurf'), ('b', 'entwurf')`
      );
    });
    expect((await zeilen('rechnungen')).map((r) => r.nummer)).toEqual([null, null]);

    await alsLaufzeit(async (c) => {
      await c.query(`UPDATE ${SCHEMA}.rechnungen SET status = 'gestellt' WHERE record_key = 'b'`);
    });
    await alsLaufzeit(async (c) => {
      await c.query(`UPDATE ${SCHEMA}.rechnungen SET status = 'gestellt' WHERE record_key = 'a'`);
      // Created already issued: number right at creation.
      await c.query(
        `INSERT INTO ${SCHEMA}.rechnungen (record_key, status) VALUES ('c', 'gestellt')`
      );
    });
    expect(await zeilen('rechnungen')).toEqual([
      { record_key: 'a', nummer: 'R-0002', status: 'gestellt' },
      { record_key: 'b', nummer: 'R-0001', status: 'gestellt' },
      { record_key: 'c', nummer: 'R-0003', status: 'gestellt' },
    ]);

    // The service's write path does not draw the number in advance — it also creates a draft without one.
    await alsLaufzeit(async (c) => {
      await upsertRecord(c, appId, 'rechnungen', 'd', { status: 'entwurf' }, 'admin');
    });
    expect((await zeilen('rechnungen')).find((r) => r.record_key === 'd')?.nummer).toBeNull();

    // A change within the transition values does not assign a second number.
    await alsLaufzeit(async (c) => {
      await c.query(`UPDATE ${SCHEMA}.rechnungen SET status = 'bezahlt' WHERE record_key = 'b'`);
    });
    expect((await zeilen('rechnungen')).find((r) => r.record_key === 'b')?.nummer).toBe('R-0001');
  });

  it('eine Demo-Rechnung darf trotz Sperre und Aufbewahrung weg — eine echte nicht', async () => {
    await alsLaufzeit(async (c) => {
      await c.query(
        `INSERT INTO ${SCHEMA}.rechnungen (record_key, status) VALUES ('demo', 'entwurf'), ('echt', 'entwurf')`
      );
      await markiereDemo(c, appId, 'rechnungen', 'demo');
    });
    await alsLaufzeit(async (c) => {
      await c.query(`UPDATE ${SCHEMA}.rechnungen SET status = 'gestellt'`);
    });
    // Locked: changing is not possible for the real one, but for the demo it is.
    await expect(
      alsLaufzeit(async (c) => {
        await c.query(
          `UPDATE ${SCHEMA}.rechnungen SET status = 'entwurf' WHERE record_key = 'echt'`
        );
      })
    ).rejects.toMatchObject({ code: 'AK001' });
    await alsLaufzeit(async (c) => {
      await c.query(`UPDATE ${SCHEMA}.rechnungen SET status = 'entwurf' WHERE record_key = 'demo'`);
    });
    await expect(
      alsLaufzeit(async (c) => {
        await c.query(`DELETE FROM ${SCHEMA}.rechnungen WHERE record_key = 'echt'`);
      })
    ).rejects.toMatchObject({ code: 'AK002' });
    // Only the real one counts as protected when emptying/deleting.
    const geschuetzt = await db.query<{ n: string }>(
      `SELECT app.collection_geschuetzte_zeilen($1, 'rechnungen',
         app.collection_schutz_cfg(meta), 'loeschen') AS n
         FROM app.application_record_schema WHERE app_id = $2 AND collection = 'rechnungen'`,
      [SCHEMA, appId]
    );
    expect(Number(geschuetzt.rows[0]!.n)).toBe(1);
  });

  it('eine ältere Zeile lässt sich nicht zur Demo erklären, die Merkliste nicht direkt beschreiben', async () => {
    await alsLaufzeit(async (c) => {
      await c.query(
        `INSERT INTO ${SCHEMA}.rechnungen (record_key, status) VALUES ('alt', 'gestellt')`
      );
    });
    await expect(
      alsLaufzeit(async (c) => {
        await markiereDemo(c, appId, 'rechnungen', 'alt');
      })
    ).rejects.toMatchObject({ code: 'AK003' });
    await expect(
      alsLaufzeit(async (c) => {
        await c.query(
          `INSERT INTO app.demo_record (app_id, collection, record_key, erstellt)
           SELECT $1, 'rechnungen', 'alt', _erstellt FROM ${SCHEMA}.rechnungen WHERE record_key = 'alt'`,
          [appId]
        );
      })
    ).rejects.toMatchObject({ code: '42501' });
    expect(await zaehleDemo(db, appId)).toEqual({});
  });

  it('Demo-Daten entfernen löscht in Runden und lässt Echtes stehen; ein echter Verweis bricht alles ab', async () => {
    await alsLaufzeit(async (c) => {
      await c.query(
        `INSERT INTO ${SCHEMA}.rechnungen (record_key, status) VALUES ('d1', 'gestellt'), ('e1', 'entwurf')`
      );
      await c.query(
        `INSERT INTO ${SCHEMA}.positionen (record_key, rechnung, text) VALUES ('p1', 'd1', 'Demo-Position')`
      );
      await markiereDemo(c, appId, 'rechnungen', 'd1');
      await markiereDemo(c, appId, 'positionen', 'p1');
    });
    expect(await zaehleDemo(db, appId)).toEqual({ positionen: 1, rechnungen: 1 });

    // A real line item on the demo invoice: nothing is deleted.
    await alsLaufzeit(async (c) => {
      await c.query(
        `INSERT INTO ${SCHEMA}.positionen (record_key, rechnung, text) VALUES ('p2', 'd1', 'echt')`
      );
    });
    await expect(entferneDemoDaten(rt, appId, 'admin')).rejects.toMatchObject({
      statusCode: 409,
      code: 'CONFLICT',
    });
    expect(await zaehleDemo(db, appId)).toEqual({ positionen: 1, rechnungen: 1 });

    await db.query(`DELETE FROM ${SCHEMA}.positionen WHERE record_key = 'p2'`);
    const ergebnis = await entferneDemoDaten(rt, appId, 'admin');
    expect(ergebnis.tabellen).toEqual({ positionen: 1, rechnungen: 1 });
    expect((await zeilen('rechnungen')).map((r) => r.record_key)).toEqual(['e1']);
    expect(await zaehleDemo(db, appId)).toEqual({});
    // The history records the deletion with its author.
    const hist = await db.query<{ n: string }>(
      `SELECT count(*) AS n FROM app.application_record_history
        WHERE app_id = $1 AND collection = 'rechnungen' AND record_key = 'd1' AND action = 'delete' AND changed_by = 'admin'`,
      [appId]
    );
    expect(Number(hist.rows[0]!.n)).toBe(1);
  });
});

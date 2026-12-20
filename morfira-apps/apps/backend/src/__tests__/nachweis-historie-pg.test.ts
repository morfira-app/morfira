import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The history trigger records who answers for it and who executes (ADR 0420) — against a **real**
 * Postgres: triggers from migrations 188 + 226 + 246 + 251 verbatim, the evidence set via
 * `nachweisSetzen` or `autorSetzenSql` as on every write path. A mock would see neither
 * `set_config` nor the trigger, and that is exactly where it is decided whether a name with quotation marks
 * arrives as a value.
 *
 * Runs only with `TEST_PG_URL` and only against a test/throwaway database: it recreates `app`.
 */

const URL = process.env['TEST_PG_URL'];

vi.mock('../db/pool.js', () => ({ pool: {} }));

const { autorSetzenSql, autorWert, nachweisSetzen, runInDatenLauf } =
  await import('../services/records/daten-lauf.js');
const { runInAiRun, runWithCostBearer } = await import('../services/ai/cost-bearer.js');

const mig = (name: string) =>
  readFileSync(resolve(import.meta.dirname, `../../../../db/migrations/${name}`), 'utf8');

describe.skipIf(!URL)('Nachweis in der Datensatz-Historie (Postgres)', () => {
  let db: pg.Pool;

  async function inTransaktion(fn: (c: pg.PoolClient) => Promise<void>) {
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      await fn(c);
      await c.query('COMMIT');
    } finally {
      c.release();
    }
  }

  const historie = async () =>
    (
      await db.query(
        `SELECT record_key, action, changed_by, run_id, verantwortlich, ausfuehrend
           FROM app.application_record_history ORDER BY id`
      )
    ).rows;

  beforeAll(async () => {
    db = new pg.Pool({ connectionString: URL });
    const name = (await db.query<{ n: string }>('SELECT current_database() AS n')).rows[0]!.n;
    if (!/test|wegwerf/i.test(name)) {
      throw new Error(`TEST_PG_URL zeigt auf '${name}' — nur Test-/Wegwerf-Datenbanken.`);
    }
    await db.query(`
      DROP SCHEMA IF EXISTS app CASCADE; DROP SCHEMA IF EXISTS dach CASCADE;
      CREATE SCHEMA app;
      CREATE TABLE app.application_record_history (
        id bigserial PRIMARY KEY, app_id int NOT NULL, collection text NOT NULL, record_key text NOT NULL,
        action text NOT NULL, data jsonb, changed_by text, changed_at timestamptz NOT NULL DEFAULT now());
      CREATE TABLE app.workflow_run (id serial PRIMARY KEY);
      CREATE TABLE app.workflow_run_step (id serial PRIMARY KEY);
      CREATE TABLE app.audit_log (id serial PRIMARY KEY);
      CREATE TABLE app.ai_run (id serial PRIMARY KEY);`);
    await db.query(mig('188_historie_je_lauf.sql'));
    await db.query(mig('226_kennungen_morfira_datenbank.sql'));
    await db.query(mig('246_workflow_lauf_gedaechtnis.sql'));
    await db.query(mig('251_nachweis_verantwortlich.sql'));
    await db.query(`
      CREATE SCHEMA dach;
      CREATE TABLE dach._suche (collection text, record_key text, text text, PRIMARY KEY (collection, record_key));
      CREATE TABLE dach.angebote (record_key text PRIMARY KEY, kunde text, status text,
        _erstellt timestamptz NOT NULL DEFAULT now(), _geaendert timestamptz NOT NULL DEFAULT now(),
        _anonymisiert timestamptz);
      CREATE TRIGGER morfira_protokoll AFTER INSERT OR UPDATE OR DELETE ON dach.angebote
        FOR EACH ROW EXECUTE FUNCTION app.collection_protokoll('1', 'angebote');`);

    const alice = { bearer: 'alice', verantwortlich: 'alice', ausfuehrend: 'mensch' } as const;

    // 1. A human writes themselves.
    await runWithCostBearer(alice, () =>
      inTransaktion(async (c) => {
        await nachweisSetzen(c, { username: 'alice', mitLauf: true });
        await c.query(
          `INSERT INTO dach.angebote (record_key, kunde, status) VALUES ('A', 'Meier', 'neu')`
        );
      })
    );
    // 2. The build assistant writes on behalf of alice, in its run 5.
    await runWithCostBearer(alice, () =>
      runInAiRun(
        5,
        () =>
          runInDatenLauf(5, () =>
            inTransaktion(async (c) => {
              await nachweisSetzen(c, { username: 'alice', mitLauf: true });
              await c.query(`UPDATE dach.angebote SET status = 'geprueft' WHERE record_key = 'A'`);
            })
          ),
        'bau-assistent'
      )
    );
    // 3. A name with quotation marks — as a value, not as SQL text.
    const mitHochkomma = "o'brien";
    await runWithCostBearer(
      { bearer: mitHochkomma, verantwortlich: mitHochkomma, ausfuehrend: 'mensch' },
      () =>
        inTransaktion(async (c) => {
          await nachweisSetzen(c, { username: mitHochkomma });
          await c.query(`INSERT INTO dach.angebote (record_key, kunde) VALUES ('B', 'Huber')`);
        })
    );
    // 4. The record store's way of writing: one statement **without** a transaction, author and evidence
    //    as one bound value. Author and responsible person may differ.
    await runWithCostBearer(
      { bearer: 'chefin', verantwortlich: 'chefin', ausfuehrend: 'mensch' },
      () =>
        db.query(
          `DELETE FROM dach.angebote t USING ${autorSetzenSql('$1')} WHERE t.record_key = 'B'`,
          [autorWert('buero')]
        )
    );
    // 5. Without an entry point: it is written anyway — without a responsible person.
    await inTransaktion(async (c) => {
      await nachweisSetzen(c, { username: 'system:retention' });
      await c.query(`DELETE FROM dach.angebote WHERE record_key = 'A'`);
    });
  });

  afterAll(async () => {
    await db?.query('DROP SCHEMA IF EXISTS app CASCADE; DROP SCHEMA IF EXISTS dach CASCADE;');
    await db?.end();
  });

  it('schreibt Verantwortlichen und Art in jede Historienzeile', async () => {
    expect(await historie()).toEqual([
      {
        record_key: 'A',
        action: 'create',
        changed_by: 'alice',
        run_id: null,
        verantwortlich: 'alice',
        ausfuehrend: 'mensch',
      },
      {
        record_key: 'A',
        action: 'update',
        changed_by: 'alice',
        run_id: 5,
        verantwortlich: 'alice',
        ausfuehrend: 'bau-assistent',
      },
      {
        record_key: 'B',
        action: 'create',
        changed_by: "o'brien",
        run_id: null,
        verantwortlich: "o'brien",
        ausfuehrend: 'mensch',
      },
      {
        record_key: 'B',
        action: 'delete',
        changed_by: 'buero',
        run_id: null,
        verantwortlich: 'chefin',
        ausfuehrend: 'mensch',
      },
      {
        record_key: 'A',
        action: 'delete',
        changed_by: 'system:retention',
        run_id: null,
        verantwortlich: null,
        ausfuehrend: null,
      },
    ]);
  });

  it('die Migration lässt sich erneut anwenden', async () => {
    await expect(db.query(mig('251_nachweis_verantwortlich.sql'))).resolves.toBeDefined();
  });
});

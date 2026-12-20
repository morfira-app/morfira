import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * A workflow run appears in the record history (ADR 0414) —
 * against a **real** Postgres: triggers from mig. 188 + 226 + 246 verbatim, set via
 * `laufSetzenSql` as on every write path. A mock would see neither `set_config` nor the trigger.
 *
 * Runs only with `TEST_PG_URL` and only against a test/throwaway database: it recreates `app`.
 */

const URL = process.env['TEST_PG_URL'];

vi.mock('../db/pool.js', () => ({ pool: {} }));

const { laufSetzenSql, runInDatenLauf, runInWorkflowLauf } =
  await import('../services/records/daten-lauf.js');

const mig = (name: string) =>
  readFileSync(resolve(import.meta.dirname, `../../../../db/migrations/${name}`), 'utf8');

describe.skipIf(!URL)('Workflow-Lauf in der Datensatz-Historie (Postgres)', () => {
  let db: pg.Pool;

  async function schreibe(sql: string[], opts: { workflow?: number; ki?: number } = {}) {
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      await runInDatenLauf(opts.ki, () =>
        runInWorkflowLauf(opts.workflow, () =>
          c.query(`SELECT set_config('morfira.user', 'buero', true), ${laufSetzenSql()}`)
        )
      );
      for (const s of sql) await c.query(s);
      await c.query('COMMIT');
    } finally {
      c.release();
    }
  }

  const historie = async () =>
    (
      await db.query(
        `SELECT record_key, action, run_id, workflow_run_id, vorher->>'status' AS vorher_status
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
      CREATE TABLE app.workflow_run_step (id serial PRIMARY KEY);`);
    await db.query(mig('188_historie_je_lauf.sql'));
    await db.query(mig('226_kennungen_morfira_datenbank.sql'));
    await db.query(mig('246_workflow_lauf_gedaechtnis.sql'));
    await db.query(`
      CREATE SCHEMA dach;
      CREATE TABLE dach._suche (collection text, record_key text, text text, PRIMARY KEY (collection, record_key));
      CREATE TABLE dach.angebote (record_key text PRIMARY KEY, kunde text, status text,
        _erstellt timestamptz NOT NULL DEFAULT now(), _geaendert timestamptz NOT NULL DEFAULT now(),
        _anonymisiert timestamptz);
      CREATE TRIGGER morfira_protokoll AFTER INSERT OR UPDATE OR DELETE ON dach.angebote
        FOR EACH ROW EXECUTE FUNCTION app.collection_protokoll('1', 'angebote');`);

    await schreibe([
      `INSERT INTO dach.angebote (record_key, kunde, status) VALUES ('A', 'Meier', 'neu')`,
    ]);
    await schreibe([`UPDATE dach.angebote SET status = 'geprueft' WHERE record_key = 'A'`], {
      workflow: 77,
    });
    await schreibe([`UPDATE dach.angebote SET status = 'versendet' WHERE record_key = 'A'`], {
      workflow: 77,
      ki: 5,
    });
    await schreibe([`DELETE FROM dach.angebote WHERE record_key = 'A'`]);
  });

  afterAll(async () => {
    await db?.query('DROP SCHEMA IF EXISTS dach CASCADE');
    await db?.end();
  });

  it('trägt den Workflow-Lauf ein, nur solange er schreibt', async () => {
    expect((await historie()).map((r) => [r['action'], r['workflow_run_id']])).toEqual([
      ['create', null],
      ['update', 77],
      ['update', 77],
      ['delete', null],
    ]);
  });

  it('hält für einen Workflow-Lauf den Stand davor fest', async () => {
    const zeilen = await historie();
    expect(zeilen[1]!['vorher_status']).toBe('neu');
  });

  it('trennt KI-Lauf und Workflow-Lauf', async () => {
    const zeilen = await historie();
    expect(zeilen[1]!['run_id']).toBeNull();
    expect([zeilen[2]!['run_id'], zeilen[2]!['workflow_run_id']]).toEqual([5, 77]);
  });
});

import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Undo of the data changes of a **workflow run** (ADR 0615, README limitation “workflows with AI
 * steps write without approval and cannot be undone”, fixed 2026-12).
 *
 * Against a fully migrated Postgres: the trigger of mig. 325 writes the mark of the undo into a
 * column of its own, because the identifiers of AI runs and workflow runs overlap — this test uses
 * the SAME number for both and checks that neither undo touches the other's changes.
 * Runs only with `TEST_PG_URL` against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];
const SCHEMA = `wfr_${Date.now()}`;

vi.mock('../db/pool.js', () => ({ pool: {} }));
vi.mock('../services/records/collection-table.js', () => ({
  resolveCollectionTable: async (_db: unknown, appId: number, collection: string) => ({
    appId,
    collection,
    dbSchema: SCHEMA,
    ident: `"${SCHEMA}"."${collection}"`,
    schema: { fields: [] },
  }),
}));

const { laufRuecknehmen, laufAenderungen } = await import('../services/records/lauf-ruecknahme.js');
const { laufSetzenSql, runInDatenLauf, runInWorkflowLauf } =
  await import('../services/records/daten-lauf.js');

describe.skipIf(!URL)('Rücknahme je Workflow-Lauf gegen Postgres', () => {
  let db: pg.Pool;
  let appId = 0;
  // The same number for an AI run and a workflow run — the overlap mig. 246 warns about.
  const NUMMER = 77;

  /** Writes as a human, as an AI run or as a workflow run — the way the engine sets the session. */
  async function schreibe(
    wer: string,
    sql: string[],
    lauf: { ki?: number; workflow?: number } = {}
  ): Promise<void> {
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      await runInDatenLauf(lauf.ki, () =>
        runInWorkflowLauf(lauf.workflow, () =>
          c.query(`SELECT set_config('morfira.user', $1, true), ${laufSetzenSql()}`, [wer])
        )
      );
      for (const s of sql) await c.query(s);
      await c.query('COMMIT');
    } finally {
      c.release();
    }
  }
  const stand = async () =>
    (await db.query(`SELECT record_key, name, ort FROM "${SCHEMA}".kunden ORDER BY 1`)).rows;
  const ergebnis = (posten: Array<{ recordKey: string; ergebnis: string }>) =>
    Object.fromEntries(posten.map((p) => [p.recordKey, p.ergebnis]));

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL });
    const da = await db.query(
      `SELECT 1 FROM information_schema.columns
        WHERE table_schema = 'app' AND table_name = 'application_record_history'
          AND column_name = 'ruecknahme_von_workflow'`
    );
    if (da.rowCount === 0) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    appId = (
      await db.query<{ id: number }>(
        'INSERT INTO app.application (slug, name, db_schema) VALUES ($1::text, $1::text, $1::text) RETURNING id',
        [SCHEMA]
      )
    ).rows[0]!.id;
    await db.query(`
      CREATE SCHEMA "${SCHEMA}";
      CREATE TABLE "${SCHEMA}"._suche (collection text, record_key text, text text,
        PRIMARY KEY (collection, record_key));
      CREATE TABLE "${SCHEMA}".kunden (record_key text PRIMARY KEY, name text, ort text,
        _erstellt timestamptz NOT NULL DEFAULT now(), _geaendert timestamptz NOT NULL DEFAULT now(),
        _anonymisiert timestamptz);
      CREATE TRIGGER morfira_protokoll AFTER INSERT OR UPDATE OR DELETE ON "${SCHEMA}".kunden
        FOR EACH ROW EXECUTE FUNCTION app.collection_protokoll('${appId}', 'kunden');
      ALTER SCHEMA "${SCHEMA}" OWNER TO app_owner;
      ALTER TABLE "${SCHEMA}"._suche OWNER TO app_owner;
      ALTER TABLE "${SCHEMA}".kunden OWNER TO app_owner;`);

    await schreibe('mensch', [
      `INSERT INTO "${SCHEMA}".kunden (record_key, name, ort) VALUES
         ('A', 'Meier', 'Ulm'), ('B', 'Huber', 'Bonn'), ('C', 'Kurz', 'Kiel'), ('KI', 'Lang', 'Jena')`,
    ]);
    // The workflow run: changes A, deletes B, changes C, creates D.
    await schreibe(
      'ablauf',
      [
        `UPDATE "${SCHEMA}".kunden SET ort = 'Wien' WHERE record_key = 'A'`,
        `DELETE FROM "${SCHEMA}".kunden WHERE record_key = 'B'`,
        `UPDATE "${SCHEMA}".kunden SET name = 'Kurz GmbH' WHERE record_key = 'C'`,
        `INSERT INTO "${SCHEMA}".kunden (record_key, name, ort) VALUES ('D', 'Neu', 'Graz')`,
      ],
      { workflow: NUMMER }
    );
    // An AI run with the SAME number changes another record; a human changes C afterwards.
    await schreibe('ki', [`UPDATE "${SCHEMA}".kunden SET ort = 'Gera' WHERE record_key = 'KI'`], {
      ki: NUMMER,
    });
    await schreibe('mensch', [`UPDATE "${SCHEMA}".kunden SET ort = 'Köln' WHERE record_key = 'C'`]);
  });

  afterAll(async () => {
    await db?.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
    if (appId) await db?.query('DELETE FROM app.application WHERE id = $1', [appId]);
    await db?.end();
  });

  it('zählt nur, was der Workflow-Lauf berührt hat — nicht den KI-Lauf gleicher Nummer', async () => {
    expect(await laufAenderungen(NUMMER, db, appId, 'workflow')).toEqual({
      datensaetze: 4,
      tabellen: [{ collection: 'kunden', datensaetze: 4 }],
    });
    expect(await laufAenderungen(NUMMER, db, appId)).toEqual({
      datensaetze: 1,
      tabellen: [{ collection: 'kunden', datensaetze: 1 }],
    });
  });

  it('die Vorschau entscheidet je Datensatz und schreibt nichts', async () => {
    const vorher = await stand();
    const posten = await laufRuecknehmen(
      NUMMER,
      { ausfuehren: false, username: 'chefin', art: 'workflow', appId },
      db
    );
    expect(ergebnis(posten)).toEqual({
      A: 'wiederherstellen',
      B: 'wiederherstellen',
      C: 'konflikt', // a human changed C after the run
      D: 'loeschen',
    });
    expect(await stand()).toEqual(vorher);
  });

  it('nimmt zurück, lässt den Konflikt stehen und rührt den KI-Lauf gleicher Nummer nicht an', async () => {
    await laufRuecknehmen(
      NUMMER,
      { ausfuehren: true, username: 'chefin', art: 'workflow', appId },
      db
    );
    expect(await stand()).toEqual([
      { record_key: 'A', name: 'Meier', ort: 'Ulm' },
      { record_key: 'B', name: 'Huber', ort: 'Bonn' },
      { record_key: 'C', name: 'Kurz GmbH', ort: 'Köln' },
      { record_key: 'KI', name: 'Lang', ort: 'Gera' },
    ]);
  });

  it('die Rücknahme trägt ihre eigene Marke — nicht die des KI-Laufs, nicht den Lauf selbst', async () => {
    const r = await db.query(
      `SELECT count(*)::int AS n,
              count(*) FILTER (WHERE ruecknahme_von IS NOT NULL)::int AS als_ki,
              count(*) FILTER (WHERE workflow_run_id IS NOT NULL OR run_id IS NOT NULL)::int AS als_lauf,
              min(changed_by) AS wer
         FROM app.application_record_history
        WHERE app_id = $1 AND ruecknahme_von_workflow = $2`,
      [appId, NUMMER]
    );
    expect(r.rows[0]).toEqual({ n: 3, als_ki: 0, als_lauf: 0, wer: 'chefin' });
  });

  it('erkennt den zweiten Versuch', async () => {
    const posten = await laufRuecknehmen(
      NUMMER,
      { ausfuehren: false, username: 'chefin', art: 'workflow', appId },
      db
    );
    expect(ergebnis(posten)).toMatchObject({ A: 'bereits', B: 'bereits', D: 'bereits' });
  });

  it('der KI-Lauf gleicher Nummer lässt sich danach unabhängig zurücknehmen', async () => {
    // Before ADR 0615 this could not be told apart: one column for both marks would have made the
    // undo of workflow run 77 look like the undo of AI run 77 ("bereits").
    const vorschau = await laufRuecknehmen(
      NUMMER,
      { ausfuehren: false, username: 'chefin', appId },
      db
    );
    expect(ergebnis(vorschau)).toEqual({ KI: 'wiederherstellen' });
    await laufRuecknehmen(NUMMER, { ausfuehren: true, username: 'chefin', appId }, db);
    expect((await stand()).find((z) => z.record_key === 'KI')).toMatchObject({ ort: 'Jena' });
  });
});

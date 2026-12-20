import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Rollback per AI run against a **real** Postgres (ADR 0251, spike V5): trigger from mig. 188
 * verbatim, rollback through the service. A mock would see neither `vorher` (before) nor
 * subtransactions nor foreign keys — exactly where the traps lay in the spike.
 *
 * Runs only with `TEST_PG_URL` (e.g. a throwaway container) and only against a database whose name
 * contains `test` or `wegwerf` (throwaway): it recreates the schemas `app` and `elektro`.
 */

const URL = process.env['TEST_PG_URL'];

vi.mock('../db/pool.js', () => ({ pool: {} }));
vi.mock('../services/records/collection-table.js', () => ({
  resolveCollectionTable: async (_db: unknown, appId: number, collection: string) => ({
    appId,
    collection,
    dbSchema: 'elektro',
    ident: `"elektro"."${collection}"`,
    schema: { fields: [] },
  }),
}));

const { laufRuecknehmen } = await import('../services/records/lauf-ruecknahme.js');
const { laufSetzenSql, runInDatenLauf } = await import('../services/records/daten-lauf.js');

const MIG_188 = readFileSync(
  resolve(import.meta.dirname, '../../../../db/migrations/188_historie_je_lauf.sql'),
  'utf8'
);
// Mig. 226 (ADR 0368) moves the log to `morfira.*` — the state in operation is 188 + 226.
const MIG_226 = readFileSync(
  resolve(import.meta.dirname, '../../../../db/migrations/226_kennungen_morfira_datenbank.sql'),
  'utf8'
);

describe.skipIf(!URL)('Rücknahme je KI-Lauf gegen Postgres', () => {
  let db: pg.Pool;

  /** Writes as a human or — with `lauf` (run) — as an AI run, in one transaction. */
  async function schreibe(wer: string, sql: string[], lauf?: number): Promise<void> {
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      await runInDatenLauf(lauf, () =>
        c.query(`SELECT set_config('morfira.user', $1, true), ${laufSetzenSql()}`, [wer])
      );
      for (const s of sql) await c.query(s);
      await c.query('COMMIT');
    } finally {
      c.release();
    }
  }

  const stand = async () =>
    (
      await db.query(
        'SELECT record_key, kunde, status, betrag::float AS betrag, nummer FROM elektro.auftraege ORDER BY 1'
      )
    ).rows;
  const ergebnis = (posten: Array<{ recordKey: string; ergebnis: string }>) =>
    Object.fromEntries(posten.map((p) => [p.recordKey, p.ergebnis]));

  beforeAll(async () => {
    db = new pg.Pool({ connectionString: URL });
    const name = (await db.query<{ n: string }>('SELECT current_database() AS n')).rows[0]!.n;
    if (!/test|wegwerf/i.test(name)) {
      throw new Error(`TEST_PG_URL zeigt auf '${name}' — nur Test-/Wegwerf-Datenbanken.`);
    }
    await db.query(`
      DROP SCHEMA IF EXISTS app CASCADE; DROP SCHEMA IF EXISTS elektro CASCADE;
      CREATE SCHEMA app;
      CREATE TABLE app.application_record_history (
        id bigserial PRIMARY KEY, app_id int NOT NULL, collection text NOT NULL, record_key text NOT NULL,
        action text NOT NULL, data jsonb, changed_by text, changed_at timestamptz NOT NULL DEFAULT now());`);
    await db.query(MIG_188);
    await db.query(MIG_226);
    await db.query(`
      CREATE SCHEMA elektro;
      CREATE TABLE elektro._suche (collection text, record_key text, text text, PRIMARY KEY (collection, record_key));
      CREATE TABLE elektro.auftraege (record_key text PRIMARY KEY, kunde text, status text, betrag numeric,
        nummer text UNIQUE, _erstellt timestamptz NOT NULL DEFAULT now(),
        _geaendert timestamptz NOT NULL DEFAULT now(), _anonymisiert timestamptz);
      CREATE TABLE elektro.positionen (record_key text PRIMARY KEY,
        auftrag text REFERENCES elektro.auftraege(record_key) ON DELETE RESTRICT, text text,
        _erstellt timestamptz NOT NULL DEFAULT now(), _geaendert timestamptz NOT NULL DEFAULT now(),
        _anonymisiert timestamptz);
      -- Altbestand OHNE Historie (wie 837 von 838 Filmen live): vor dem Trigger angelegt.
      INSERT INTO elektro.auftraege (record_key, kunde, status, betrag, nummer) VALUES ('ALT', 'Alt', 'A', 10, 'N-1');
      CREATE TRIGGER morfira_protokoll AFTER INSERT OR UPDATE OR DELETE ON elektro.auftraege
        FOR EACH ROW EXECUTE FUNCTION app.collection_protokoll('1', 'auftraege');
      CREATE TRIGGER morfira_protokoll AFTER INSERT OR UPDATE OR DELETE ON elektro.positionen
        FOR EACH ROW EXECUTE FUNCTION app.collection_protokoll('1', 'positionen');`);

    await schreibe('mensch', [
      `INSERT INTO elektro.auftraege (record_key, kunde, status, betrag, nummer) VALUES
         ('A', 'Meier', 'A', 100, NULL), ('B', 'Huber', 'A', 200, NULL), ('C', 'Kurz', 'L', 300, NULL),
         ('E', 'Lang', 'A', 50, NULL), ('F', 'Frei', 'A', 1, 'N-2')`,
    ]);
    await schreibe(
      'ki',
      [
        `UPDATE elektro.auftraege SET status = 'E' WHERE record_key = 'A'`,
        `UPDATE elektro.auftraege SET betrag = 150 WHERE record_key = 'A'`,
        `INSERT INTO elektro.auftraege (record_key, kunde, status, betrag) VALUES ('D', 'Neu', 'A', 999), ('G', 'Neu', 'A', 5)`,
        `DELETE FROM elektro.auftraege WHERE record_key = 'B'`,
        `UPDATE elektro.auftraege SET status = 'X' WHERE record_key = 'C'`,
        `UPDATE elektro.auftraege SET kunde = NULL WHERE record_key = 'E'`,
        `UPDATE elektro.auftraege SET status = 'E', betrag = 11 WHERE record_key = 'ALT'`,
        `UPDATE elektro.auftraege SET nummer = 'N-9' WHERE record_key = 'F'`,
      ],
      7
    );
    await schreibe('mensch', [
      `UPDATE elektro.auftraege SET betrag = 333 WHERE record_key = 'C'`,
      `INSERT INTO elektro.positionen (record_key, auftrag, text) VALUES ('P1', 'G', 'Kabel')`,
      `UPDATE elektro.auftraege SET nummer = 'N-2' WHERE record_key = 'E'`,
    ]);
  });

  afterAll(async () => {
    await db?.end();
  });

  it('der Trigger schreibt Lauf und Stand vorher — nur im Lauf', async () => {
    const rows = (
      await db.query(
        `SELECT record_key, run_id, vorher FROM app.application_record_history
          WHERE collection = 'auftraege' AND action = 'update' ORDER BY id`
      )
    ).rows;
    const ki = rows.filter((r) => r.run_id === 7);
    expect(ki.length).toBe(6);
    expect(ki.find((r) => r.record_key === 'ALT')?.vorher).toMatchObject({
      kunde: 'Alt',
      betrag: 10,
    });
    expect(rows.filter((r) => r.run_id === null).every((r) => r.vorher === null)).toBe(true);
  });

  it('die Vorschau entscheidet je Datensatz und schreibt nichts', async () => {
    const vorher = await stand();
    const posten = await laufRuecknehmen(7, { ausfuehren: false, username: 'mensch' }, db);
    expect(ergebnis(posten)).toEqual({
      A: 'wiederherstellen',
      B: 'wiederherstellen',
      C: 'konflikt',
      D: 'loeschen',
      E: 'konflikt', // a human assigned N-2 to E afterwards
      F: 'wiederherstellen',
      G: 'loeschen',
      ALT: 'wiederherstellen',
    });
    expect(await stand()).toEqual(vorher);
  });

  it('nimmt zurück, lässt Konflikte stehen und meldet, was die Datenbank verweigert', async () => {
    const posten = await laufRuecknehmen(7, { ausfuehren: true, username: 'mensch' }, db);
    const e = ergebnis(posten);
    expect(e['G']).toBe('fehler'); // position P1 refers to G
    expect(posten.find((p) => p.recordKey === 'G')?.grund).toContain('foreign key');
    expect(e['F']).toBe('fehler'); // N-2 ist inzwischen an E vergeben
    expect(posten.find((p) => p.recordKey === 'F')?.grund).toContain('unique');

    expect(await stand()).toEqual([
      { record_key: 'A', kunde: 'Meier', status: 'A', betrag: 100, nummer: null },
      { record_key: 'ALT', kunde: 'Alt', status: 'A', betrag: 10, nummer: 'N-1' },
      { record_key: 'B', kunde: 'Huber', status: 'A', betrag: 200, nummer: null },
      { record_key: 'C', kunde: 'Kurz', status: 'X', betrag: 333, nummer: null },
      { record_key: 'E', kunde: null, status: 'A', betrag: 50, nummer: 'N-2' },
      { record_key: 'F', kunde: 'Frei', status: 'A', betrag: 1, nummer: 'N-9' },
      { record_key: 'G', kunde: 'Neu', status: 'A', betrag: 5, nummer: null },
    ]);
  });

  it('erkennt den zweiten Versuch und schreibt die Rücknahme nicht dem Lauf zu', async () => {
    const posten = await laufRuecknehmen(7, { ausfuehren: false, username: 'mensch' }, db);
    expect(ergebnis(posten)).toMatchObject({
      A: 'bereits',
      B: 'bereits',
      D: 'bereits',
      ALT: 'bereits',
    });
    const r = await db.query(
      'SELECT count(*)::int AS n FROM app.application_record_history WHERE ruecknahme_von = 7 AND run_id IS NULL'
    );
    expect(r.rows[0].n).toBe(4);
  });
});

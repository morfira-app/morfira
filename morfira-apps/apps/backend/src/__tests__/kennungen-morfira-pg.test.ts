import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

/**
 * Mig. 226 (ADR 0368) against a **real** Postgres: existing triggers `autarki_*` are renamed — not
 * recreated, otherwise a table would be unprotected between DROP and CREATE — and the log also
 * finds the originator under the old variable name. On rollout the migration runs before the new
 * backend; the old one still sets `autarki.user` until its restart.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or `wegwerf`:
 * it recreates the schemas `app` and `probe`.
 */

const URL = process.env['TEST_PG_URL'];
const mig = (datei: string) =>
  readFileSync(resolve(import.meta.dirname, `../../../../db/migrations/${datei}`), 'utf8');

describe.skipIf(!URL)('Kennungen „morfira“ in der Datenbank (Mig. 226)', () => {
  let db: pg.Pool;
  let oidsVorher: Record<string, number>;

  const trigger = async () =>
    Object.fromEntries(
      (
        await db.query<{ tgname: string; oid: number }>(
          `SELECT tgname, oid::int AS oid FROM pg_trigger
            WHERE tgrelid = 'probe.filme'::regclass AND NOT tgisinternal ORDER BY 1`
        )
      ).rows.map((r) => [r.tgname, r.oid])
    );

  /** Writes a film with the given session variables and returns the logged originator. */
  async function urheber(schluessel: string, variablen: Record<string, string>): Promise<string | null> {
    const c = await db.connect();
    try {
      await c.query('BEGIN');
      for (const [name, wert] of Object.entries(variablen)) {
        await c.query('SELECT set_config($1, $2, true)', [name, wert]);
      }
      await c.query(`INSERT INTO probe.filme (record_key, titel) VALUES ($1, 'Metropolis')`, [schluessel]);
      await c.query('COMMIT');
    } finally {
      c.release();
    }
    const r = await db.query<{ changed_by: string | null }>(
      'SELECT changed_by FROM app.application_record_history WHERE record_key = $1',
      [schluessel]
    );
    return r.rows[0]!.changed_by;
  }

  beforeAll(async () => {
    db = new pg.Pool({ connectionString: URL });
    const name = (await db.query<{ n: string }>('SELECT current_database() AS n')).rows[0]!.n;
    if (!/test|wegwerf/i.test(name)) {
      throw new Error(`TEST_PG_URL zeigt auf '${name}' — nur Test-/Wegwerf-Datenbanken.`);
    }
    await db.query(`
      DROP SCHEMA IF EXISTS app CASCADE; DROP SCHEMA IF EXISTS probe CASCADE;
      CREATE SCHEMA app;
      CREATE TABLE app.application_record_history (
        id bigserial PRIMARY KEY, app_id int NOT NULL, collection text NOT NULL, record_key text NOT NULL,
        action text NOT NULL, data jsonb, changed_by text, changed_at timestamptz NOT NULL DEFAULT now());`);
    // The state before 226: the log reads `autarki.*`, triggers are named `autarki_*`.
    await db.query(mig('188_historie_je_lauf.sql'));
    await db.query(`
      CREATE SCHEMA probe;
      CREATE TABLE probe._suche (collection text, record_key text, text text, PRIMARY KEY (collection, record_key));
      CREATE TABLE probe.filme (record_key text PRIMARY KEY, titel text,
        _erstellt timestamptz NOT NULL DEFAULT now(), _geaendert timestamptz NOT NULL DEFAULT now(),
        _anonymisiert timestamptz);
      CREATE FUNCTION app.probe_unveraendert() RETURNS trigger LANGUAGE plpgsql AS 'BEGIN RETURN NEW; END';
      CREATE TRIGGER autarki_auto BEFORE INSERT ON probe.filme
        FOR EACH ROW EXECUTE FUNCTION app.probe_unveraendert();
      CREATE TRIGGER autarki_protokoll AFTER INSERT OR UPDATE OR DELETE ON probe.filme
        FOR EACH ROW EXECUTE FUNCTION app.collection_protokoll('1', 'filme');`);
    oidsVorher = await trigger();
    await db.query(mig('226_kennungen_morfira_datenbank.sql'));
  });

  afterAll(async () => {
    await db?.end();
  });

  it('benennt bestehende Trigger um, statt sie neu anzulegen', async () => {
    const nachher = await trigger();
    expect(Object.keys(nachher)).toEqual(['morfira_auto', 'morfira_protokoll']);
    expect(nachher['morfira_auto']).toBe(oidsVorher['autarki_auto']);
    expect(nachher['morfira_protokoll']).toBe(oidsVorher['autarki_protokoll']);
  });

  it('das Protokoll findet den Urheber unter dem alten Namen — das Backend vor seinem Neustart', async () => {
    expect(await urheber('alt', { 'autarki.user': 'altes-backend' })).toBe('altes-backend');
  });

  it('der neue Name geht vor, und er allein genügt', async () => {
    expect(await urheber('beide', { 'autarki.user': 'alt', 'morfira.user': 'neu' })).toBe('neu');
    expect(await urheber('neu', { 'morfira.user': 'nur-neu' })).toBe('nur-neu');
  });

  it('die Funktionen, die Trigger anlegen, nennen nur noch die neuen Namen', async () => {
    const r = await db.query<{ proname: string }>(
      `SELECT p.proname FROM pg_proc p JOIN pg_namespace n ON n.oid = p.pronamespace
        WHERE n.nspname = 'app' AND p.prosrc ~ 'autarki_[a-z]'`
    );
    expect(r.rows.map((x) => x.proname)).toEqual([]);
  });
});

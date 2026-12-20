import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * “Where is data about this person?” across all apps (ADR 0617, README limitation “there is no
 * disclosure … across all apps”, fixed 2026-12) — against a fully migrated Postgres: the search
 * tables are filled by the real history trigger, and the fixed places are the real tables.
 *
 * Runs only with `TEST_PG_URL` against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];
const N = Date.now();
const A = `ausk_a_${N}`;
const B = `ausk_b_${N}`;
const LEER = `ausk_leer_${N}`;

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: { query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p) },
}));

const { personenAuskunft, auskunftTreffer, AUSKUNFT_SCHLUESSEL_JE_TABELLE } =
  await import('../services/personen-auskunft.js');

describe.skipIf(!URL)('Personen-Auskunft über alle Apps gegen Postgres', () => {
  const ids: number[] = [];

  async function app(schema: string, tabellen: string[]): Promise<number> {
    const id = (
      await halter.db!.query<{ id: number }>(
        'INSERT INTO app.application (slug, name, db_schema) VALUES ($1::text, $1::text, $1::text) RETURNING id',
        [schema]
      )
    ).rows[0]!.id;
    ids.push(id);
    await halter.db!.query(
      `CREATE SCHEMA "${schema}"; ALTER SCHEMA "${schema}" OWNER TO app_owner;`
    );
    if (tabellen.length === 0) return id;
    await halter.db!.query(
      `CREATE TABLE "${schema}"._suche (collection text, record_key text, text text,
         PRIMARY KEY (collection, record_key));
       ALTER TABLE "${schema}"._suche OWNER TO app_owner;`
    );
    for (const t of tabellen) {
      await halter.db!.query(
        `CREATE TABLE "${schema}"."${t}" (record_key text PRIMARY KEY, name text, notiz text,
           _erstellt timestamptz NOT NULL DEFAULT now(), _geaendert timestamptz NOT NULL DEFAULT now(),
           _anonymisiert timestamptz);
         CREATE TRIGGER morfira_protokoll AFTER INSERT OR UPDATE OR DELETE ON "${schema}"."${t}"
           FOR EACH ROW EXECUTE FUNCTION app.collection_protokoll('${id}', '${t}');
         ALTER TABLE "${schema}"."${t}" OWNER TO app_owner;`
      );
    }
    return id;
  }

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query("SELECT to_regclass('app.application_record_history') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    await app(A, ['kunden', 'auftraege']);
    await app(B, ['mitglieder']);
    await app(LEER, []);
    await halter.db.query(`
      INSERT INTO "${A}".kunden (record_key, name, notiz) VALUES
        ('K1', 'Erika Meier', 'ruft montags an'), ('K2', 'Hans Huber', NULL), ('K3', '100% Rabatt GmbH', NULL);
      INSERT INTO "${A}".auftraege (record_key, name, notiz) VALUES
        ('A7', 'Dachrinne', 'Ansprechpartnerin: Erika Meier'), ('A8', 'Zaun', NULL);
      INSERT INTO "${B}".mitglieder (record_key, name, notiz) VALUES ('M1', 'MEIER, Erika', NULL);`);
    // Fixed places: rows that carry the login name — as the product writes them.
    await halter.db.query(
      `INSERT INTO app.audit_log (username, action, object_type) VALUES
         ('e.meier', 'update', 'record'), ('E.Meier', 'update', 'record'), ('jemand', 'update', 'record')`
    );
    await halter.db.query(
      `INSERT INTO app.application_record_history (app_id, collection, record_key, action, changed_by)
       VALUES ($1, 'kunden', 'K2', 'update', 'e.meier')`,
      [ids[0]]
    );
  });

  afterAll(async () => {
    for (const s of [A, B, LEER]) await halter.db?.query(`DROP SCHEMA IF EXISTS "${s}" CASCADE`);
    if (ids.length) await halter.db?.query('DELETE FROM app.application WHERE id = ANY($1)', [ids]);
    await halter.db?.query(
      "DELETE FROM app.audit_log WHERE username IN ('e.meier','E.Meier','jemand')"
    );
    await halter.db?.end();
  });

  /** Only this test's apps — a shared database may hold others. */
  const meine = (a: Awaited<ReturnType<typeof personenAuskunft>>) =>
    a.apps.filter((x) => [A, B, LEER].includes(x.slug));

  it('findet die Person in jeder App und nennt Tabelle und Schlüssel — nicht den Inhalt', async () => {
    const a = await personenAuskunft({ begriff: 'Meier' });
    expect(meine(a)).toEqual([
      {
        appId: ids[0],
        name: A,
        slug: A,
        tabellen: [
          { collection: 'auftraege', anzahl: 1, mehr: false, schluessel: ['A7'] },
          { collection: 'kunden', anzahl: 1, mehr: false, schluessel: ['K1'] },
        ],
      },
      {
        appId: ids[1],
        name: B,
        slug: B,
        tabellen: [{ collection: 'mitglieder', anzahl: 1, mehr: false, schluessel: ['M1'] }],
      },
    ]);
    // Places, not contents: no field value appears anywhere in the answer.
    expect(JSON.stringify(meine(a))).not.toContain('montags');
    expect(a.orte).toEqual([]);
    expect(auskunftTreffer({ ...a, apps: meine(a) })).toEqual({ datensaetze: 3, orte: 0 });
  });

  it('eine App ohne Tabellen stört nicht und taucht nicht auf', async () => {
    const a = await personenAuskunft({ begriff: 'Meier' });
    expect(a.apps.some((x) => x.slug === LEER)).toBe(false);
    expect(a.nichtGelesen).not.toContain(LEER);
  });

  it('Sonderzeichen des Begriffs sind Zeichen, keine Platzhalter', async () => {
    // `%` alone would match every record of every app.
    const prozent = meine(await personenAuskunft({ begriff: '100%' }));
    expect(prozent.flatMap((x) => x.tabellen.flatMap((t) => t.schluessel))).toEqual(['K3']);
    const unterstrich = meine(await personenAuskunft({ begriff: 'Me_er' }));
    expect(unterstrich).toEqual([]);
  });

  it('zählt die festen Orte für den Anmeldenamen — ohne Groß-/Kleinschreibung', async () => {
    const a = await personenAuskunft({ login: 'e.meier' });
    expect(a.apps).toEqual([]);
    const orte = Object.fromEntries(a.orte.map((o) => [o.ort, o.anzahl]));
    expect(orte['audit']).toBe(2);
    expect(orte['historie']).toBe(1);
    expect(orte['konto']).toBeUndefined();
  });

  it('nennt höchstens die ersten Schlüssel je Tabelle, zählt aber alle', async () => {
    const viele = Array.from({ length: AUSKUNFT_SCHLUESSEL_JE_TABELLE + 5 }, (_, i) => i);
    await halter.db!.query(
      `INSERT INTO "${B}".mitglieder (record_key, name)
       SELECT 'V' || lpad(n::text, 3, '0'), 'Vielfach Muster' FROM unnest($1::int[]) n`,
      [viele]
    );
    const t = meine(await personenAuskunft({ begriff: 'Vielfach' }))[0]!.tabellen[0]!;
    expect(t.anzahl).toBe(AUSKUNFT_SCHLUESSEL_JE_TABELLE + 5);
    expect(t.schluessel).toHaveLength(AUSKUNFT_SCHLUESSEL_JE_TABELLE);
    expect(t.schluessel[0]).toBe('V000');
  });
});

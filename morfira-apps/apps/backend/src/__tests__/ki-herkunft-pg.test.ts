import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * “Last written by an AI” per record (ADR 0618, README limitation “what an AI writes into records …
 * is not marked as AI text”, decision D10) — against a fully migrated Postgres: the history is
 * written by the real trigger, with the session settings the product sets.
 *
 * Runs only with `TEST_PG_URL` against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];
const SCHEMA = `kih_${Date.now()}`;

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => ({
  pool: { query: (sql: string, p?: unknown[]) => halter.db!.query(sql, p) },
}));

const { kiZuletzt, markiereKiHerkunft, istKiEintrag, KI_AUSFUEHRENDE } =
  await import('../services/records/ki-herkunft.js');

describe('istKiEintrag', () => {
  it('ein KI-Lauf oder ein Assistent/fremder Agent als Ausführender', () => {
    expect(istKiEintrag({ run_id: 7, ausfuehrend: null })).toBe(true);
    for (const a of KI_AUSFUEHRENDE)
      expect(istKiEintrag({ run_id: null, ausfuehrend: a })).toBe(true);
  });

  it('ein Mensch, ein Ablauf und der Betrieb sind es nicht', () => {
    for (const a of ['mensch', 'workflow', 'system', null]) {
      expect(istKiEintrag({ run_id: null, ausfuehrend: a })).toBe(false);
    }
  });
});

describe.skipIf(!URL)('KI-Herkunft je Datensatz gegen Postgres', () => {
  let appId = 0;

  /** One write, with the session the product sets: author, AI run, evidence (`ausfuehrend`). */
  async function schreibe(
    sql: string,
    wer: { user: string; run?: number; ausfuehrend?: string }
  ): Promise<void> {
    const c = await halter.db!.connect();
    try {
      await c.query('BEGIN');
      await c.query(
        `SELECT set_config('morfira.user', $1, true), set_config('morfira.run', $2, true),
                set_config('morfira.nachweis', $3, true)`,
        [
          wer.user,
          wer.run ? String(wer.run) : '',
          wer.ausfuehrend
            ? JSON.stringify({ verantwortlich: wer.user, ausfuehrend: wer.ausfuehrend })
            : '',
        ]
      );
      await c.query(sql);
      await c.query('COMMIT');
    } finally {
      c.release();
    }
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
    appId = (
      await halter.db.query<{ id: number }>(
        'INSERT INTO app.application (slug, name, db_schema) VALUES ($1::text, $1::text, $1::text) RETURNING id',
        [SCHEMA]
      )
    ).rows[0]!.id;
    await halter.db.query(`
      CREATE SCHEMA "${SCHEMA}";
      CREATE TABLE "${SCHEMA}"._suche (collection text, record_key text, text text,
        PRIMARY KEY (collection, record_key));
      CREATE TABLE "${SCHEMA}".kunden (record_key text PRIMARY KEY, name text,
        _erstellt timestamptz NOT NULL DEFAULT now(), _geaendert timestamptz NOT NULL DEFAULT now(),
        _anonymisiert timestamptz);
      CREATE TRIGGER morfira_protokoll AFTER INSERT OR UPDATE OR DELETE ON "${SCHEMA}".kunden
        FOR EACH ROW EXECUTE FUNCTION app.collection_protokoll('${appId}', 'kunden');
      ALTER SCHEMA "${SCHEMA}" OWNER TO app_owner;
      ALTER TABLE "${SCHEMA}"._suche OWNER TO app_owner;
      ALTER TABLE "${SCHEMA}".kunden OWNER TO app_owner;`);
    const t = `"${SCHEMA}".kunden`;
    // MENSCH: written by a human. ASSISTENT: created by a human, then changed by an assistant's run.
    // AGENT: created by a foreign agent. ZURUECK: changed by an assistant, then edited by a human.
    // ABLAUF: written by a workflow — not an AI as far as the history knows.
    await schreibe(
      `INSERT INTO ${t} (record_key, name) VALUES ('MENSCH', 'a'), ('ASSISTENT', 'a'), ('ZURUECK', 'a')`,
      { user: 'chefin', ausfuehrend: 'mensch' }
    );
    await schreibe(`UPDATE ${t} SET name = 'b' WHERE record_key IN ('ASSISTENT', 'ZURUECK')`, {
      user: 'chefin',
      run: 41,
      ausfuehrend: 'anwender-assistent',
    });
    await schreibe(`INSERT INTO ${t} (record_key, name) VALUES ('AGENT', 'a')`, {
      user: 'chefin',
      ausfuehrend: 'mcp',
    });
    await schreibe(`UPDATE ${t} SET name = 'c' WHERE record_key = 'ZURUECK'`, {
      user: 'chefin',
      ausfuehrend: 'mensch',
    });
    await schreibe(`INSERT INTO ${t} (record_key, name) VALUES ('ABLAUF', 'a')`, {
      user: 'system:cron',
      ausfuehrend: 'workflow',
    });
  });

  afterAll(async () => {
    await halter.db?.query(`DROP SCHEMA IF EXISTS "${SCHEMA}" CASCADE`);
    if (appId) await halter.db?.query('DELETE FROM app.application WHERE id = $1', [appId]);
    await halter.db?.end();
  });

  it('der jüngste Eintrag entscheidet — wer danach bearbeitet, nimmt die Markierung weg', async () => {
    const ki = await kiZuletzt(appId, 'kunden', [
      'MENSCH',
      'ASSISTENT',
      'AGENT',
      'ZURUECK',
      'ABLAUF',
    ]);
    expect([...ki].sort()).toEqual(['AGENT', 'ASSISTENT']);
  });

  it('nur die gefragten Schlüssel, und ohne Schlüssel keine Abfrage', async () => {
    expect([...(await kiZuletzt(appId, 'kunden', ['MENSCH', 'ASSISTENT']))]).toEqual(['ASSISTENT']);
    expect((await kiZuletzt(appId, 'kunden', [])).size).toBe(0);
    expect((await kiZuletzt(appId, 'andere', ['ASSISTENT'])).size).toBe(0);
  });

  it('setzt das Merkmal nur auf die betroffenen Zeilen einer Seite', async () => {
    const rows: Array<Record<string, unknown>> = [
      { record_key: 'MENSCH', name: 'a' },
      { record_key: 'ASSISTENT', name: 'b' },
      { record_key: 'ZURUECK', name: 'c' },
    ];
    await markiereKiHerkunft(appId, 'kunden', rows);
    expect(rows).toEqual([
      { record_key: 'MENSCH', name: 'a' },
      { record_key: 'ASSISTENT', name: 'b', _ki: true },
      { record_key: 'ZURUECK', name: 'c' },
    ]);
  });
});

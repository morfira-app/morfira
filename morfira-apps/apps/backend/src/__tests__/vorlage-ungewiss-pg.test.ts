import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Uncertain outcome (ADR 0564) — against a **real**, fully migrated Postgres: a proposal whose
 * execution did not finish becomes `ungewiss` (uncertain) — all of them at startup, in operation
 * after the deadline —, it shows up for the person who approved it even without a current
 * permission, and only that person records the outcome. A note never starts a run.
 *
 * Runs only with `TEST_PG_URL` (owner role of a throwaway DB, name with `test`/`wegwerf`).
 */
// pg-tests: rolle=app_owner — `scripts/pg-tests.mjs` verbindet als Eigentümer, wie die DDL im Betrieb.

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => {
  const p = {
    query: (sql: string, params?: unknown[]) => halter.db!.query(sql, params),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  };
  return { pool: p, ddlPool: p, queryReadOnly: vi.fn() };
});
vi.mock('../services/sse-manager.js', () => ({ sendToUser: vi.fn() }));
// Nobody may approve anything today — the uncertain proposal must still show up for Anna.
vi.mock('../services/assistant/aktionen.js', async (orig) => ({
  ...(await orig<typeof import('../services/assistant/aktionen.js')>()),
  anwenderAktionen: vi.fn(async () => ({ ausfuehrbar: [], nurUeberDieSeite: [] })),
}));

const {
  vorlageAnlegen,
  offeneVorlagen,
  vorlageKlaeren,
  unterbrocheneAlsUngewiss,
  AUSFUEHRUNG_UNGEWISS_NACH_MINUTEN,
} = await import('../services/vorlagen.js');

const ANNA = { username: 'anna', isAdmin: false };
const FRITZ = { username: 'fritz', isAdmin: false };

describe.skipIf(!URL)('Ausgang ungewiss (Postgres)', () => {
  let appId = 0;
  let actionId = 0;
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  const stand = async (id: number) =>
    (await sql('SELECT stand FROM app.aktion_vorlage WHERE id = $1', [id])).rows[0].stand as string;
  /** A proposal that Anna approved `minuten` minutes ago and whose execution never finished. */
  const laufend = async (minuten: number) => {
    const v = await vorlageAnlegen({
      appId,
      appSlug: 'ungewiss',
      actionId,
      aktion: 'Mahnung verschicken',
      params: { nr: 'R1' },
      begruendung: null,
      zugangId: null,
      vorgelegtVon: 'mcp:agent#1',
      zugangVerantwortlich: null,
    });
    await sql(
      `UPDATE app.aktion_vorlage SET stand = 'in_ausfuehrung', entschieden_von = 'anna',
              entschieden_am = now() - make_interval(mins => $2) WHERE id = $1`,
      [v.id, minuten]
    );
    return v.id;
  };

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 2 });
    const da = await halter.db.query("SELECT to_regclass('app.aktion_vorlage') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    const slug = `ungewiss-${Date.now()}`;
    appId = (
      await sql(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Ungewiss', '{}', $2) RETURNING id",
        [slug, slug.replace('-', '_')]
      )
    ).rows[0].id;
    actionId = (
      await sql(
        "INSERT INTO app.application_action (app_id, name, config) VALUES ($1, 'Mahnung verschicken', '{}') RETURNING id",
        [appId]
      )
    ).rows[0].id;
  });

  afterAll(async () => {
    if (appId) await sql('DELETE FROM app.application WHERE id = $1', [appId]);
    await halter.db?.end();
  });

  it('eine frische Ausführung läuft noch; nach der Frist ist sie ungewiss', async () => {
    const frisch = await laufend(1);
    const alt = await laufend(AUSFUEHRUNG_UNGEWISS_NACH_MINUTEN + 1);
    const offen = await offeneVorlagen(appId, ANNA);
    expect(await stand(frisch)).toBe('in_ausfuehrung');
    expect(await stand(alt)).toBe('ungewiss');
    // Anna sees it although she may not approve anything today; Fritz does not.
    expect(offen.map((v) => v.id)).toEqual([alt]);
    expect(offen[0]!.stand).toBe('ungewiss');
    expect(await offeneVorlagen(appId, FRITZ)).toEqual([]);
  });

  it('beim Start ist alles Unterbrochene ungewiss — gleich wie alt', async () => {
    const frisch = await laufend(0);
    expect(await unterbrocheneAlsUngewiss()).toBeGreaterThanOrEqual(1);
    expect(await stand(frisch)).toBe('ungewiss');
  });

  it('nur wer freigegeben hat, vermerkt den Ausgang — und nur einmal', async () => {
    const id = await laufend(0);
    await unterbrocheneAlsUngewiss();
    await expect(vorlageKlaeren(appId, id, FRITZ, true)).rejects.toMatchObject({
      statusCode: 404,
    });
    const v = await vorlageKlaeren(appId, id, ANNA, false);
    expect(v).toMatchObject({ stand: 'gescheitert', nachgeprueftVon: 'anna' });
    await expect(vorlageKlaeren(appId, id, ANNA, true)).rejects.toMatchObject({
      statusCode: 404,
    });
    // A note does not start a run.
    expect(
      (await sql('SELECT lauf_id FROM app.aktion_vorlage WHERE id = $1', [id])).rows[0].lauf_id
    ).toBeNull();
  });
});

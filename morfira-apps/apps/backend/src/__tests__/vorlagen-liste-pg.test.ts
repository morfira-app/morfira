import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Listing your own proposals (ADR 0422, addendum B12) — against a **real**, fully migrated Postgres.
 * The mocked pool in `vorlage-zur-freigabe.test.ts` checks no columns; here the query runs against
 * `app.aktion_vorlage`: only the proposals of the requesting account, newest first, filtered by
 * status, capped with `truncated`, expiry brought up to date on reading.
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

const { vorlageAnlegen, vorlagenDesZugangs } = await import('../services/vorlagen.js');

const ERNST = 'mcp:Hausverwaltung Ernst - Agent#26';
const FREMD = 'mcp:anderer-agent#27';

describe.skipIf(!URL)('Eigene Vorlagen auflisten (Postgres)', () => {
  let appId = 0;
  let actionId = 0;
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  const anlegen = (vorgelegtVon: string, wunsch: string) =>
    vorlageAnlegen({
      appId,
      appSlug: 'liste',
      actionId,
      aktion: 'Terminwunsch einreichen',
      params: { wunsch },
      begruendung: null,
      zugangId: null,
      vorgelegtVon,
      zugangVerantwortlich: null,
    });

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
    const slug = `liste-${Date.now()}`;
    appId = (
      await sql(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Liste', '{}', $2) RETURNING id",
        [slug, slug.replace('-', '_')]
      )
    ).rows[0].id;
    actionId = (
      await sql(
        "INSERT INTO app.application_action (app_id, name, config) VALUES ($1, 'Terminwunsch einreichen', '{}') RETURNING id",
        [appId]
      )
    ).rows[0].id;
    await anlegen(ERNST, 'eins');
    await anlegen(FREMD, 'fremd');
    await anlegen(ERNST, 'zwei');
    const drei = await anlegen(ERNST, 'drei');
    // An expired proposal that is still waiting — reading moves it to "verfallen" (expired).
    await sql(
      "UPDATE app.aktion_vorlage SET laeuft_ab_am = now() - interval '1 hour' WHERE id = $1",
      [drei.id]
    );
  });

  afterAll(async () => {
    await halter.db?.end();
  });

  it('nennt nur die eigenen, neueste zuerst, und zieht den Verfall nach', async () => {
    const { vorlagen, truncated } = await vorlagenDesZugangs(appId, ERNST);
    expect(vorlagen.map((v) => v.params['wunsch'])).toEqual(['drei', 'zwei', 'eins']);
    expect(vorlagen[0]!.stand).toBe('verfallen');
    expect(vorlagen.every((v) => v.vorgelegtVon === ERNST)).toBe(true);
    expect(truncated).toBe(false);
  });

  it('filtert nach Stand und meldet die Kappung', async () => {
    const wartend = await vorlagenDesZugangs(appId, ERNST, { stand: 'wartet' });
    expect(wartend.vorlagen.map((v) => v.params['wunsch'])).toEqual(['zwei', 'eins']);
    const eine = await vorlagenDesZugangs(appId, ERNST, { limit: 1 });
    expect(eine.vorlagen).toHaveLength(1);
    expect(eine.truncated).toBe(true);
  });
});

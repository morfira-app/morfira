import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * **Routines against a real database** (ADR 0572). Only the read tool (what the query returns), the
 * assistant (is it resting?) and the Core (the test run) are stubbed. What is proven is what only
 * the database decides:
 *
 * - **switching on only with a test run**, and only the person;
 * - **one** run per routine and day, on schedule and from its hour — even if the timer comes every five
 *   minutes;
 * - **silent** if the result has not changed or is empty; reported on change;
 * - not during quiet time, not if the assistant is resting, not paused; nothing is made up for later;
 * - the upper limit; account deletion takes everything along.
 *
 * Runs only with `TEST_PG_URL` (throwaway DB, name with `test`/`wegwerf`).
 */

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

const lage = vi.hoisted(() => ({
  /** Was `apps_query_records` gerade liefert. */
  zeilen: [] as Array<{ record_key: string; _updatedAt: string }>,
  ruht: null as string | null,
  abfragen: [] as unknown[],
}));
vi.mock('../mcp/read-tools.js', async (orig) => ({
  ...(await orig<object>()),
  queryRecordsTool: vi.fn(async (args: unknown) => {
    lage.abfragen.push(args);
    return {
      content: [
        {
          type: 'text',
          text: JSON.stringify({ rows: lage.zeilen, total: lage.zeilen.length, truncated: false }),
        },
      ],
    };
  }),
}));
vi.mock('../services/assistent-zugang.js', async (orig) => ({
  ...(await orig<object>()),
  assistentRuht: vi.fn(async () => lage.ruht),
  assistentZeile: vi.fn(async (person: string) => ({
    person,
    agent: `${person}-assistent`,
    eingerichtet_am: new Date(),
    pausiert: false,
    zuletzt_gesehen: new Date(),
  })),
}));
vi.mock('../services/ai/core-agenten.js', async (orig) => ({
  ...(await orig<object>()),
  bucheAgentenLauf: vi.fn(async () => undefined),
  coreAgenten: vi.fn(async (pfad: string) =>
    pfad.endsWith('/run')
      ? {
          run_id: 'r-1',
          answer: 'Zwei Rechnungen sind überfällig.',
          finish_reason: 'stop',
          agent_path: [],
          tool_calls: [
            {
              tool: 'mcp_morfira_apps_query_records',
              arguments: {
                app: 'dach',
                collection: 'rechnungen',
                where: [{ field: 'faellig_am', op: 'lt', value: 'today' }],
              },
              error: false,
            },
          ],
          usage: { prompt_tokens: 1, completion_tokens: 1, total_tokens: 2 },
          output_valid: null,
          output_error: null,
        }
      : pfad.startsWith('/agents?')
        ? { agents: [] }
        : {}
  ),
}));
vi.mock('../services/sse-manager.js', async (orig) => ({
  ...(await orig<object>()),
  sendToUser: vi.fn(),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { routinenLauf } = await import('../services/heute/routinen.js');
const { melde } = await import('../services/heute/zustellung.js');
const { raeumePersonAuf } = await import('../services/assistent-aufraeumen.js');

const app = createApp();

describe.skipIf(!URL)('Routinen (Postgres)', () => {
  const marke = Date.now();
  const anna = `anna-${marke}`;
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  const kopf = () => ({
    Authorization: `Bearer ${signToken({
      userId: 1,
      username: anna,
      displayName: anna,
      domain: 'morfira',
      roles: [],
      isAdmin: false,
      isSuperAdmin: false,
    })}`,
  });
  const post = (p: string, b: object = {}) => request(app).post(p).set(kopf()).send(b);
  const glocke = async () =>
    (
      await sql(
        `SELECT title, angelegenheit FROM app.application_notification
          WHERE recipient = $1 ORDER BY id`,
        [anna]
      )
    ).rows as Array<{ title: string; angelegenheit: string }>;
  /** Wednesday, 2 Dec 2026, Berlin, `stunde`:05 — and `wochen` weeks later. */
  const mittwoch = (stunde: number, wochen = 0, tage = 0) =>
    new Date(Date.UTC(2026, 11, 2 + wochen * 7 + tage, stunde - 1, 5));
  const zeile = (k: string, wann = 'a') => ({ record_key: k, _updatedAt: wann });
  let id = 0;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 4 });
    const da = await halter.db.query("SELECT to_regclass('app.application') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    await sql(
      `INSERT INTO app.instance_setting (key, value) VALUES ('assistent.erlaubt', 'true')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
    );
    await sql("DELETE FROM app.instance_setting WHERE key = 'assistent.routinen.max'");
    const zugang = await sql(
      'SELECT 1 FROM app.mcp_client WHERE im_auftrag = true AND revoked_at IS NULL AND is_active'
    );
    if (!zugang.rowCount) {
      await sql(
        `INSERT INTO app.mcp_client (name, token_hash, scopes, app_ids, verantwortlich, im_auftrag)
         VALUES ('assistent-test', $1, '[]', '[]', 'admin', true)`,
        [`hash-${marke}`]
      );
    }
    await sql(`INSERT INTO app.heute_stand (person, zeitzone) VALUES ($1, 'Europe/Berlin')`, [
      anna,
    ]);
  });

  afterAll(async () => {
    await sql('DELETE FROM app.routine WHERE person = $1', [anna]);
    await sql('DELETE FROM app.application_notification WHERE recipient = $1', [anna]);
    await sql('DELETE FROM app.heute_stand WHERE person = $1', [anna]);
    await halter.db?.end();
  });

  it('anlegen ist „aus“; einschalten erst nach dem Probelauf — der die Spur mit relativen Daten merkt', async () => {
    const neu = await post('/api/heute/routinen', {
      wortlaut: 'Zeig mir die überfälligen Rechnungen',
      takt: 'woechentlich',
      wochentag: 3,
      stunde: 8,
    });
    expect(neu.status).toBe(201);
    id = neu.body.data.id;
    expect(neu.body.data).toMatchObject({ stand: 'aus', quelle: 'person', spur: null });
    expect((await post(`/api/heute/routinen/${id}/einschalten`)).status).toBe(409);

    const probe = await post(`/api/heute/routinen/${id}/probelauf`);
    expect(probe.status).toBe(200);
    expect(probe.body.data.spur).toEqual([
      {
        tool: 'apps_query_records',
        args: {
          app: 'dach',
          collection: 'rechnungen',
          where: [{ field: 'faellig_am', op: 'lt', value: 'today' }],
        },
      },
    ]);
    expect(probe.body.data.vorschau).toBe('Zwei Rechnungen sind überfällig.');
    const an = await post(`/api/heute/routinen/${id}/einschalten`);
    expect(an.status).toBe(200);
    expect(an.body.data.stand).toBe('an');
  });

  it('im Takt einmal je Tag; still ohne Änderung, gemeldet bei Änderung', async () => {
    lage.zeilen = [zeile('RE-1'), zeile('RE-2')];
    expect(await routinenLauf(mittwoch(7), melde)).toBe(0); // before its hour
    expect(await routinenLauf(mittwoch(8), melde)).toBe(1);
    expect(await routinenLauf(mittwoch(8, 0, 0), melde)).toBe(0); // derselbe Tag
    expect(await routinenLauf(mittwoch(9, 0, 1), melde)).toBe(0); // Donnerstag
    expect(await glocke()).toEqual([
      { title: 'Zeig mir die überfälligen Rechnungen', angelegenheit: `routine:${id}` },
    ]);
    // The next week, the same result: silent.
    expect(await routinenLauf(mittwoch(8, 1), melde)).toBe(0);
    // An invoice was changed: reported.
    lage.zeilen = [zeile('RE-1', 'b'), zeile('RE-2')];
    expect(await routinenLauf(mittwoch(8, 2), melde)).toBe(1);
    // Empty: silent — and the next result is a change again.
    lage.zeilen = [];
    expect(await routinenLauf(mittwoch(8, 3), melde)).toBe(0);
    lage.zeilen = [zeile('RE-1', 'b'), zeile('RE-2')];
    expect(await routinenLauf(mittwoch(8, 4), melde)).toBe(1);
    const r = (await request(app).get('/api/heute/routinen').set(kopf())).body.data.routinen[0];
    expect(r.letzteMeldung).toMatch(
      /^Zeig mir die überfälligen Rechnungen — rechnungen: 2 Einträge/
    );
  });

  it('nicht in der Ruhezeit, nicht wenn der Assistent ruht, nicht pausiert — und nichts wird nachgeholt', async () => {
    lage.zeilen = [zeile('RE-9')];
    await sql('UPDATE app.heute_stand SET ruhe_von = 8, ruhe_bis = 9 WHERE person = $1', [anna]);
    expect(await routinenLauf(mittwoch(8, 5), melde)).toBe(0);
    await sql('UPDATE app.heute_stand SET ruhe_von = NULL, ruhe_bis = NULL WHERE person = $1', [
      anna,
    ]);
    lage.ruht = 'gesperrt';
    expect(await routinenLauf(mittwoch(10, 5), melde)).toBe(0);
    lage.ruht = null;
    // No catching up: on Thursday it is not due, even if Wednesday was skipped.
    expect(await routinenLauf(mittwoch(10, 5, 1), melde)).toBe(0);
    expect(
      (await post('/api/heute/routinen/pausieren', { pausieren: true })).body.data.geaendert
    ).toBe(1);
    expect(await routinenLauf(mittwoch(8, 6), melde)).toBe(0);
    expect(
      (await post('/api/heute/routinen/pausieren', { pausieren: false })).body.data.geaendert
    ).toBe(1);
    expect(await routinenLauf(mittwoch(8, 7), melde)).toBe(1);
  });

  it('die Obergrenze des Betreibers; die Kontolöschung nimmt Routinen und Spur mit', async () => {
    await sql(
      `INSERT INTO app.instance_setting (key, value) VALUES ('assistent.routinen.max', '1')
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`
    );
    const zweite = await post('/api/heute/routinen', { wortlaut: 'x', takt: 'taeglich' });
    expect(zweite.status).toBe(409);
    await sql("DELETE FROM app.instance_setting WHERE key = 'assistent.routinen.max'");
    await sql(
      `INSERT INTO app.lauf_spur (run_id, person, tool, args) VALUES ('r-x', $1, 'apps_query_records', '{}')`,
      [anna]
    );
    await raeumePersonAuf(anna);
    const rest = await sql(
      `SELECT (SELECT count(*) FROM app.routine WHERE person = $1)::int AS r,
              (SELECT count(*) FROM app.lauf_spur WHERE person = $1)::int AS s`,
      [anna]
    );
    expect(rest.rows[0]).toEqual({ r: 0, s: 0 });
  });
});

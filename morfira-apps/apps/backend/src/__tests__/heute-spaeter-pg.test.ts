import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * **"Später" (Later) against a real database** (ADR 0558) — migration `306_heute_spaeter.sql`, the routes
 * `POST/DELETE /api/heute/spaeter` and what the collection reads afterwards.
 *
 * Verified: day of return on the instance's calendar day, snoozing again only postpones, each
 * person only their own, expired entries clear themselves away, the upper limit, and what cannot be a
 * matter the route does not accept.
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

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { ZURUECKGESTELLT_HOECHSTENS, tagPlus, zurueckgestellt } = await import(
  '../services/heute/spaeter.js'
);
const { kalendertag } = await import('../services/records/datums-ausdruecke.js');
const { AI_USAGE_TIMEZONE_KEY, validTimezone } = await import('../services/ai/ai-usage.js');
const { getInstanceSetting } = await import('../services/instance-settings.js');

const app = createApp();

describe.skipIf(!URL)('Heute: „später“ (Postgres)', () => {
  const marke = Date.now();
  const anna = `anna-${marke}`;
  const bert = `bert-${marke}`;
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  const token = (username: string) =>
    signToken({
      userId: 1,
      username,
      displayName: username,
      domain: 'morfira',
      roles: [],
      isAdmin: false,
      isSuperAdmin: false,
    });
  const spaeter = (wer: string, body: object) =>
    request(app).post('/api/heute/spaeter').set('Authorization', `Bearer ${token(wer)}`).send(body);
  const zeigen = (wer: string, schluessel: string) =>
    request(app)
      .delete(`/api/heute/spaeter/${encodeURIComponent(schluessel)}`)
      .set('Authorization', `Bearer ${token(wer)}`);
  let tag = '';

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 4 });
    const da = await halter.db.query("SELECT to_regclass('app.heute_spaeter') AS t");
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
    tag = kalendertag(new Date(), validTimezone(await getInstanceSetting(AI_USAGE_TIMEZONE_KEY)));
  }, 600_000);

  afterAll(async () => {
    await halter.db?.query('DELETE FROM app.heute_spaeter WHERE person = ANY($1)', [[anna, bert]]);
    await halter.db?.end();
  });

  it('stellt bis morgen oder eine Woche zurück — erneut heißt: verschieben', async () => {
    const morgen = await spaeter(anna, { schluessel: 'aufgabe:17', dauer: 'morgen' });
    expect(morgen.status).toBe(200);
    expect(morgen.body.data).toEqual({ schluessel: 'aufgabe:17', bis: tagPlus(tag, 1) });
    expect(await zurueckgestellt(anna, tag)).toEqual(new Map([['aufgabe:17', tagPlus(tag, 1)]]));

    const woche = await spaeter(anna, { schluessel: 'aufgabe:17', dauer: 'woche' });
    expect(woche.body.data.bis).toBe(tagPlus(tag, 7));
    expect((await zurueckgestellt(anna, tag)).get('aufgabe:17')).toBe(tagPlus(tag, 7));
    // On the day of return it no longer applies.
    expect((await zurueckgestellt(anna, tagPlus(tag, 7))).size).toBe(0);
  });

  it('jede Person nur das Eigene — zurückholen geht einmal', async () => {
    expect((await zurueckgestellt(bert, tag)).size).toBe(0);
    expect((await zeigen(bert, 'aufgabe:17')).status).toBe(404);
    expect((await zeigen(anna, 'aufgabe:17')).status).toBe(204);
    expect((await zeigen(anna, 'aufgabe:17')).status).toBe(404);
    expect((await zurueckgestellt(anna, tag)).size).toBe(0);
  });

  it('nimmt nur, was eine Angelegenheit sein kann, und nur die beiden Dauern', async () => {
    for (const body of [
      { schluessel: 'irgendwas', dauer: 'morgen' },
      { schluessel: 'aufgabe:', dauer: 'morgen' },
      { schluessel: 'aufgabe:1 OR 1=1', dauer: 'morgen' },
      { schluessel: 'notiz:abc:123', dauer: 'jahr' },
      { schluessel: 'notiz:abc:123' },
    ]) {
      expect((await spaeter(anna, body)).status).toBe(400);
    }
    expect((await spaeter(anna, { schluessel: 'notiz:n-1:ab12cd', dauer: 'morgen' })).status).toBe(
      200
    );
    expect((await spaeter(anna, { schluessel: 'freigabe:7f3e-aa', dauer: 'woche' })).status).toBe(
      200
    );
  });

  it('räumt Abgelaufenes weg und hält die Obergrenze — ein erneutes Zurückstellen zählt nicht doppelt', async () => {
    await sql(
      `INSERT INTO app.heute_spaeter (person, schluessel, bis)
       VALUES ($1, 'vorlage:1', $2::date - 1)`,
      [anna, tag]
    );
    await spaeter(anna, { schluessel: 'vorlage:2', dauer: 'morgen' });
    const alt = await sql(
      "SELECT 1 FROM app.heute_spaeter WHERE person = $1 AND schluessel = 'vorlage:1'",
      [anna]
    );
    expect(alt.rowCount).toBe(0);

    await sql('DELETE FROM app.heute_spaeter WHERE person = $1', [bert]);
    await sql(
      `INSERT INTO app.heute_spaeter (person, schluessel, bis)
       SELECT $1, 'aufgabe:' || g, $2::date + 1 FROM generate_series(1, $3::int) g`,
      [bert, tag, ZURUECKGESTELLT_HOECHSTENS]
    );
    const voll = await spaeter(bert, { schluessel: 'aufgabe:9999', dauer: 'morgen' });
    expect(voll.status).toBe(409);
    expect(voll.body.code).toBe('CONFLICT');
    expect((await spaeter(bert, { schluessel: 'aufgabe:1', dauer: 'woche' })).status).toBe(200);
  });

  it('die Sammlung führt Zurückgestelltes in eigener Liste — ohne Eintrag bleibt sie leer', async () => {
    const res = await request(app).get('/api/heute').set('Authorization', `Bearer ${token(anna)}`);
    expect(res.status).toBe(200);
    // Anna has no app and no task: Her keys match no entry.
    expect(res.body.data.zurueckgestellt).toEqual([]);
    expect(res.body.data.leer).toBe(true);
  });
});

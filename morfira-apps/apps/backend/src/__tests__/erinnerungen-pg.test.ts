import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * **Reminders against a real database** (ADR 0571). What is shown is what only the database can
 * decide:
 *
 * - a due reminder reports **once** in the bell, without an app, with its key —
 *   even if the run comes every five minutes and delivery (the “Regler”, control) is off;
 * - **not before its time**, not to a locked account, not during quiet hours — after that, yes;
 * - a **suggestion** from the assistant reports only when the person accepts it;
 * - it stays under “Fällig” (due) until it is done; there are no foreign reminders for anyone;
 * - at most 50 open; deleting the account takes them along.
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
vi.mock('../services/aufsicht.js', async (orig) => ({
  ...(await orig<typeof import('../services/aufsicht.js')>()),
  wartetAufMich: vi.fn(async () => ({ apps: [], zugewiesen: [], anzahl: 0 })),
}));
vi.mock('../services/sse-manager.js', async (orig) => ({
  ...(await orig<typeof import('../services/sse-manager.js')>()),
  sendToUser: vi.fn(),
}));
vi.mock('../services/ai/core-agenten.js', async (orig) => ({
  ...(await orig<object>()),
  coreAgenten: vi.fn(async (pfad: string) => (pfad.startsWith('/agents?') ? { agents: [] } : {})),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { zustellLauf } = await import('../services/heute/zustellung.js');
const { legeAn, ERINNERUNGEN_MAX } = await import('../services/heute/erinnerungen.js');
const { AI_USAGE_DEFAULT_TIMEZONE } = await import('../services/ai/ai-usage.js');
const { kalendertag } = await import('../services/records/datums-ausdruecke.js');
const { raeumePersonAuf } = await import('../services/assistent-aufraeumen.js');

const app = createApp();

describe.skipIf(!URL)('Erinnerungen (Postgres)', () => {
  const marke = Date.now();
  const anna = `anna-${marke}`;
  const bernd = `bernd-${marke}`;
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
  const als = (wer: string) => {
    const kopf = { Authorization: `Bearer ${token(wer)}` };
    return {
      get: (p: string) => request(app).get(p).set(kopf),
      post: (p: string, b: object = {}) => request(app).post(p).set(kopf).send(b),
      delete: (p: string) => request(app).delete(p).set(kopf),
    };
  };
  const glocke = async (wer: string) =>
    (
      await sql(
        `SELECT app_id, title, angelegenheit FROM app.application_notification
          WHERE recipient = $1 ORDER BY id`,
        [wer]
      )
    ).rows as Array<{ app_id: number | null; title: string; angelegenheit: string }>;
  // The day as the person counts it (no zone of their own, so the instance's default). In UTC it is
  // still yesterday for the first hours of a German day, and a reminder for yesterday is rejected.
  const tag = (inTagen: number) =>
    kalendertag(new Date(Date.now() + inTagen * 86_400_000), AI_USAGE_DEFAULT_TIMEZONE);
  const morgen = tag(1);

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
    for (const wer of [anna, bernd]) {
      await sql('INSERT INTO app.user_account (login, password_hash) VALUES ($1, $2)', [wer, 'x']);
    }
  });

  afterAll(async () => {
    await sql('DELETE FROM app.erinnerung WHERE person IN ($1, $2)', [anna, bernd]);
    await sql('DELETE FROM app.application_notification WHERE recipient IN ($1, $2)', [
      anna,
      bernd,
    ]);
    await sql('DELETE FROM app.user_account WHERE login IN ($1, $2)', [anna, bernd]);
    await halter.db?.end();
  });

  it('meldet sich einmal zur Zeit — ohne App, auch bei ausgeschalteter Zustellung', async () => {
    const res = await als(anna).post('/api/heute/erinnerungen', {
      text: 'Angebot Kaiser nachfassen',
      faellig: `${morgen}T09:30`,
    });
    expect(res.status).toBe(201);
    const id = res.body.data.id as number;
    expect(res.body.data).toMatchObject({ quelle: 'person', vorschlag: false, ganztags: false });

    // Before its time: nothing.
    await zustellLauf(new Date());
    expect(await glocke(anna)).toEqual([]);
    // After: exactly once, also on the next pass.
    const spaeter = new Date(Date.now() + 2 * 86_400_000);
    expect((await zustellLauf(spaeter)).erinnerungen).toBeGreaterThanOrEqual(1);
    await zustellLauf(new Date(spaeter.getTime() + 5 * 60_000));
    expect(await glocke(anna)).toEqual([
      {
        app_id: null,
        title: 'Erinnerung: Angebot Kaiser nachfassen',
        angelegenheit: `erinnerung:${id}`,
      },
    ]);

    // Only she may complete it.
    expect((await als(bernd).post(`/api/heute/erinnerungen/${id}/erledigt`)).status).toBe(404);
    expect((await als(anna).post(`/api/heute/erinnerungen/${id}/erledigt`)).status).toBe(200);
    expect((await als(anna).get('/api/heute/erinnerungen')).body.data).toEqual([]);
  });

  it('steht unter „Fällig“, sobald ihre Zeit da ist', async () => {
    const e = await legeAn(anna, {
      text: 'Kühlung prüfen',
      faellig: tag(0),
      quelle: 'person',
    });
    const res = await als(anna).get('/api/heute');
    const da = (res.body.data.faellig as Array<{ schluessel: string; dringlichkeit: string }>).find(
      (x) => x.schluessel === `erinnerung:${e.id}`
    );
    // A day without a time of day reports at the person's morning hour (default 7 a.m.); before that
    // it is not there yet.
    expect(e.ganztags).toBe(true);
    if (new Date(e.faelligAm) <= new Date()) expect(da).toMatchObject({ dringlichkeit: 'heute' });
    else expect(da).toBeUndefined();
    // Fremde sehen nichts davon.
    const fremd = await als(bernd).get('/api/heute');
    expect(JSON.stringify(fremd.body.data)).not.toContain(`erinnerung:${e.id}`);
    expect((await als(bernd).delete(`/api/heute/erinnerungen/${e.id}`)).status).toBe(404);
    expect((await als(anna).delete(`/api/heute/erinnerungen/${e.id}`)).status).toBe(204);
  });

  it('nicht an ein gesperrtes Konto und nicht in der Ruhezeit — danach schon', async () => {
    const e = await legeAn(bernd, { text: 'Lieferung prüfen', faellig: morgen, quelle: 'person' });
    const spaeter = new Date(Date.now() + 2 * 86_400_000);
    await sql('UPDATE app.user_account SET locked = true WHERE login = $1', [bernd]);
    await zustellLauf(spaeter);
    expect(await glocke(bernd)).toEqual([]);
    await sql('UPDATE app.user_account SET locked = false WHERE login = $1', [bernd]);
    // Quiet hours around the clock except one hour: right now quiet in Berlin.
    const stunde = Number(
      new Intl.DateTimeFormat('en-GB', {
        timeZone: 'Europe/Berlin',
        hour: '2-digit',
        hourCycle: 'h23',
      }).format(spaeter)
    );
    await sql(
      `INSERT INTO app.heute_stand (person, zeitzone, ruhe_von, ruhe_bis)
       VALUES ($1, 'Europe/Berlin', $2, $3)
       ON CONFLICT (person) DO UPDATE
         SET zeitzone = EXCLUDED.zeitzone, ruhe_von = EXCLUDED.ruhe_von, ruhe_bis = EXCLUDED.ruhe_bis`,
      [bernd, stunde, (stunde + 23) % 24]
    );
    await zustellLauf(spaeter);
    expect(await glocke(bernd)).toEqual([]);
    await zustellLauf(new Date(spaeter.getTime() + 23 * 3_600_000));
    expect((await glocke(bernd)).map((g) => g.angelegenheit)).toEqual([`erinnerung:${e.id}`]);
  });

  it('ein Vorschlag meldet sich erst, wenn die Person ihn übernimmt', async () => {
    const v = await legeAn(anna, {
      text: 'Rückruf Fuchs',
      faellig: morgen,
      quelle: 'assistent',
      vorschlag: true,
      auftrag: 'erinnere mich morgen an den Rückruf',
    });
    const spaeter = new Date(Date.now() + 2 * 86_400_000);
    const vorher = (await glocke(anna)).length;
    await zustellLauf(spaeter);
    expect((await glocke(anna)).length).toBe(vorher);
    const offen = (await als(anna).get('/api/heute/erinnerungen')).body.data as Array<{
      id: number;
      vorschlag: boolean;
      auftrag: string;
    }>;
    expect(offen.find((x) => x.id === v.id)).toMatchObject({
      vorschlag: true,
      auftrag: 'erinnere mich morgen an den Rückruf',
    });
    expect((await als(anna).post(`/api/heute/erinnerungen/${v.id}/uebernehmen`)).status).toBe(200);
    await zustellLauf(spaeter);
    expect((await glocke(anna)).map((g) => g.angelegenheit)).toContain(`erinnerung:${v.id}`);
  });

  it('höchstens 50 offene; die Kontolöschung nimmt sie mit', async () => {
    await sql('DELETE FROM app.erinnerung WHERE person = $1', [anna]);
    for (let i = 0; i < ERINNERUNGEN_MAX; i++) {
      await sql(
        `INSERT INTO app.erinnerung (person, text, faellig_am, quelle)
         VALUES ($1, $2, now() + interval '3 days', 'person')`,
        [anna, `Nr. ${i}`]
      );
    }
    const zuviel = await als(anna).post('/api/heute/erinnerungen', {
      text: 'eine zu viel',
      faellig: morgen,
    });
    expect(zuviel.status).toBe(409);
    await raeumePersonAuf(anna);
    const rest = await sql('SELECT count(*)::int AS n FROM app.erinnerung WHERE person = $1', [
      anna,
    ]);
    expect(rest.rows[0].n).toBe(0);
  });
});

import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * **Extension I14–I18 against a real database** (ADR 0579–0582): conditional follow-up through
 * the real delivery (the look-up is stubbed), return via `GET /api/heute` (the gap is
 * recorded before the visit updates `zuletzt_da`), the follow-up question only for the person themselves
 * and the test bench's storage. Runs only with `TEST_PG_URL` (throwaway DB).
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
// The look-up with the person's permissions is stubbed: a real record would need an app, page
// and roles — what is checked here is what Morfira does with the answer.
const nachsehen = vi.hoisted(() => ({
  antwort: {
    schritte: [] as Array<{ zeilen: Array<Record<string, unknown>> }>,
    fehler: null as string | null,
  },
}));
vi.mock('../services/heute/routinen.js', async (orig) => ({
  ...(await orig<object>()),
  spielNach: vi.fn(async () => nachsehen.antwort),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { zustellLauf } = await import('../services/heute/zustellung.js');
const { legeAn } = await import('../services/heute/erinnerungen.js');
const { legeAuswahlAn } = await import('../services/assistent-auswahl.js');
const { letzteLaeufe } = await import('../services/assistent-pruefstand.js');

const app = createApp();

describe.skipIf(!URL)('Erweiterung I14–I18 (Postgres)', () => {
  const marke = Date.now();
  const anna = `anna-erw-${marke}`;
  const bernd = `bernd-erw-${marke}`;
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  const token = (username: string, isAdmin = false) =>
    signToken({
      userId: 1,
      username,
      displayName: username,
      domain: 'morfira',
      roles: [],
      isAdmin,
      isSuperAdmin: false,
    });
  const als = (wer: string) => {
    const kopf = { Authorization: `Bearer ${token(wer)}` };
    return {
      get: (p: string) => request(app).get(p).set(kopf),
      post: (p: string, b: object = {}) => request(app).post(p).set(kopf).send(b),
    };
  };
  const glocke = async (wer: string) =>
    (
      await sql(
        'SELECT title, body FROM app.application_notification WHERE recipient = $1 ORDER BY id',
        [wer]
      )
    ).rows as Array<{ title: string; body: string | null }>;
  const NW = {
    app: 'dach',
    tabelle: 'auftraege',
    schluessel: 'A-7',
    feld: 'status',
    vergleich: 'gleich' as const,
    wert: 'Angebot',
  };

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

  beforeEach(async () => {
    await sql('DELETE FROM app.erinnerung WHERE person IN ($1, $2)', [anna, bernd]);
    await sql('DELETE FROM app.application_notification WHERE recipient IN ($1, $2)', [
      anna,
      bernd,
    ]);
  });

  afterAll(async () => {
    for (const t of ['erinnerung', 'heute_stand', 'assistent_auswahl']) {
      await sql(`DELETE FROM app.${t} WHERE person IN ($1, $2)`, [anna, bernd]);
    }
    await sql('DELETE FROM app.application_notification WHERE recipient IN ($1, $2)', [
      anna,
      bernd,
    ]);
    await sql('DELETE FROM app.user_account WHERE login IN ($1, $2)', [anna, bernd]);
    await sql(`DELETE FROM app.assistent_pruefung WHERE gestartet_von = $1`, [anna]);
    await halter.db?.end();
  });

  const morgen = () => new Date(Date.now() + 86_400_000).toISOString().slice(0, 10);
  const spaeter = () => new Date(Date.now() + 2 * 86_400_000);

  it('Bedingung gilt nicht mehr: die Erinnerung entfällt still, mit Grund, und steht unter „Entfallen“', async () => {
    const e = await legeAn(anna, {
      text: 'Angebot Kaiser nachfassen',
      faellig: morgen(),
      quelle: 'assistent',
      nurWenn: NW,
    });
    expect(e.nurWenn).toEqual(NW);
    nachsehen.antwort = { schritte: [{ zeilen: [{ status: 'Angenommen' }] }], fehler: null };
    await zustellLauf(spaeter());
    expect(await glocke(anna)).toEqual([]);
    const { rows } = await sql('SELECT erledigt_am, entfallen FROM app.erinnerung WHERE id = $1', [
      e.id,
    ]);
    expect(rows[0].erledigt_am).not.toBeNull();
    expect(rows[0].entfallen).toContain('„Angenommen“');
    const liste = await als(anna).get('/api/heute/erinnerungen/entfallen');
    expect(liste.body.data.map((x: { id: number }) => x.id)).toEqual([e.id]);
    // Bernd does not see Anna's lapsed items.
    expect((await als(bernd).get('/api/heute/erinnerungen/entfallen')).body.data).toEqual([]);
  });

  it('Bedingung gilt noch: sie meldet sich wie jede andere', async () => {
    await legeAn(anna, {
      text: 'Angebot Kaiser nachfassen',
      faellig: morgen(),
      quelle: 'assistent',
      nurWenn: NW,
    });
    nachsehen.antwort = { schritte: [{ zeilen: [{ status: 'angebot' }] }], fehler: null };
    await zustellLauf(spaeter());
    expect((await glocke(anna)).map((g) => g.title)).toEqual([
      'Erinnerung: Angebot Kaiser nachfassen',
    ]);
  });

  it('nicht lesbar: im Zweifel melden, mit Hinweis', async () => {
    await legeAn(anna, {
      text: 'Angebot Kaiser nachfassen',
      faellig: morgen(),
      quelle: 'assistent',
      nurWenn: NW,
    });
    nachsehen.antwort = { schritte: [], fehler: 'keine Rechte' };
    await zustellLauf(spaeter());
    const g = await glocke(anna);
    expect(g).toHaveLength(1);
    expect(g[0]!.body).toContain('nicht prüfen');
  });

  it('Rückkehr: die Lücke wird festgehalten, bevor der Besuch zuletzt_da nachzieht, und bleibt bis „gelesen“', async () => {
    await sql(
      `INSERT INTO app.heute_stand (person, gesehen_bis, zuletzt_da) VALUES ($1, now() - interval '6 days', now() - interval '5 days')
       ON CONFLICT (person) DO UPDATE SET zuletzt_da = EXCLUDED.zuletzt_da, rueckkehr_seit = NULL`,
      [anna]
    );
    const erst = await als(anna).get('/api/heute');
    expect(erst.status).toBe(200);
    expect(erst.body.data.rueckkehr).toMatchObject({ tage: 5, meldungen: 0 });
    // Reloading does not remove it — although zuletzt_da has meanwhile been updated.
    await new Promise((r) => setTimeout(r, 100));
    expect((await als(anna).get('/api/heute')).body.data.rueckkehr).toMatchObject({ tage: 5 });
    await als(anna).post('/api/heute/rueckkehr/gelesen');
    expect((await als(anna).get('/api/heute')).body.data.rueckkehr).toBeNull();
    // Whoever was there yesterday gets none.
    await sql(
      `INSERT INTO app.heute_stand (person, gesehen_bis, zuletzt_da) VALUES ($1, now(), now() - interval '1 day')
       ON CONFLICT (person) DO NOTHING`,
      [bernd]
    );
    expect((await als(bernd).get('/api/heute')).body.data.rueckkehr).toBeNull();
  });

  it('Rückfrage: nur die eigene, die letzte des Laufs', async () => {
    const lauf = 'abcdef12-3456-7890-abcd-ef1234567890';
    await legeAuswahlAn(anna, lauf, 'Welcher Kaiser?', [
      'Familie Kaiser, K-1012',
      'Kaiser GmbH, K-1031',
    ]);
    const meine = await als(anna).get(`/api/assistent/auswahl/${lauf}`);
    expect(meine.body.data).toEqual({
      frage: 'Welcher Kaiser?',
      antworten: ['Familie Kaiser, K-1012', 'Kaiser GmbH, K-1031'],
    });
    expect((await als(bernd).get(`/api/assistent/auswahl/${lauf}`)).body.data).toBeNull();
    expect((await als(anna).get('/api/assistent/auswahl/keine-kennung!')).status).toBe(400);
    await expect(legeAuswahlAn(anna, lauf, 'Welcher?', ['nur eine'])).rejects.toThrow(/2 to 5/);
  });

  it('Prüfstand: der Speicher liefert Läufe mit Ampel; ein laufender hat keine', async () => {
    await sql(
      `INSERT INTO app.assistent_pruefung (modell, gestartet_von, gesamt, bestanden, fertig_am, faelle)
       VALUES ('m-fertig', $1, 8, 7, now(), '[]'), ('m-laeuft', $1, 8, NULL, NULL, '[]')`,
      [anna]
    );
    const l = (await letzteLaeufe()).filter((x) => x.gestartetVon === anna);
    expect(l.find((x) => x.modell === 'm-fertig')?.ampel).toBe('gelb');
    expect(l.find((x) => x.modell === 'm-laeuft')?.ampel).toBeNull();
  });
});

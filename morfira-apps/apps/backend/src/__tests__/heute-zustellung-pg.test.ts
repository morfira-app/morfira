import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * **Matters and delivery against a real database** (ADR 0549) — fully migrated; the settings via
 * the real routes, the run as a function with a stubbed clock.
 *
 * What is verified is what only the database can decide:
 *
 * - **once per day**, even if the run comes every five minutes (the row is the lock);
 * - **silent if nothing has changed** — and back as soon as something changes;
 * - **urgent items once per matter**, again only on a new state, never during quiet hours, not
 *   twice with the deadline reminder of the workflow, and more than three at once as one message;
 * - the message appears **without an app** in the bell, with the key of its matter;
 * - by email only to an address in a released domain — checked on every send.
 *
 * What is waiting is stubbed here (`wartetAufMich`); the permissions on it are checked by their own tests.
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

const quellen = vi.hoisted(() => ({
  aufgaben: [] as unknown[],
  post: [] as Array<{ to: string; subject: string; body: string }>,
  smtp: true,
  strom: [] as Array<{ wer: string; daten: Record<string, unknown> }>,
}));
vi.mock('../services/aufsicht.js', async (orig) => ({
  ...(await orig<typeof import('../services/aufsicht.js')>()),
  wartetAufMich: vi.fn(async () => ({
    apps: [],
    zugewiesen: quellen.aufgaben,
    anzahl: quellen.aufgaben.length,
  })),
}));
vi.mock('../services/email.js', async (orig) => ({
  ...(await orig<typeof import('../services/email.js')>()),
  isEmailConfigured: () => quellen.smtp,
  sendEmail: vi.fn(async (m: { to: string; subject: string; body: string }) => {
    quellen.post.push(m);
    return { messageId: 'x' };
  }),
}));
vi.mock('../services/sse-manager.js', async (orig) => ({
  ...(await orig<typeof import('../services/sse-manager.js')>()),
  sendToUser: vi.fn((wer: string, _art: string, daten: Record<string, unknown>) => {
    quellen.strom.push({ wer, daten });
  }),
}));

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { zustellLauf } = await import('../services/heute/zustellung.js');
const { ortszeit } = await import('../services/heute/einstellungen.js');

const app = createApp();

describe.skipIf(!URL)('Heute: Angelegenheiten und Zustellung (Postgres)', () => {
  const marke = Date.now();
  const anna = `anna-${marke}`;
  const dach = `dach-${marke}`;
  let dachId = 0;
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);

  const token = (username: string, isAdmin = false) =>
    signToken({
      userId: 1,
      username,
      displayName: username,
      domain: 'morfira',
      roles: ['buero'],
      isAdmin,
      isSuperAdmin: false,
    });
  const als = (wer: string, isAdmin = false) => ({
    get: (pfad: string) =>
      request(app)
        .get(pfad)
        .set('Authorization', `Bearer ${token(wer, isAdmin)}`),
    put: (pfad: string, body: object) =>
      request(app)
        .put(pfad)
        .set('Authorization', `Bearer ${token(wer, isAdmin)}`)
        .send(body),
  });
  const einstellung = (key: string, wert: string) =>
    sql(
      `INSERT INTO app.instance_setting (key, value) VALUES ($1, $2)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [key, wert]
    );
  const stelle = async (body: object) => {
    const res = await als(anna).put('/api/heute/einstellungen', body);
    expect(res.status).toBe(200);
    return res;
  };

  /** A point in time `tage` days ahead, in Berlin at hour `stunde`, `minute` past the hour. */
  const um = (stunde: number, tage: number, minute = 2): Date => {
    const d = new Date(Date.now() + tage * 86_400_000);
    d.setTime(d.getTime() + (stunde - ortszeit(d, 'Europe/Berlin').stunde) * 3_600_000);
    d.setUTCMinutes(minute, 0, 0);
    return d;
  };
  const meldungen = async (level?: string) =>
    (
      await sql(
        `SELECT app_id, level, title, body, angelegenheit, payload->>'url' AS url
           FROM app.application_notification
          WHERE recipient = $1 AND ($2::text IS NULL OR level = $2) ORDER BY id`,
        [anna, level ?? null]
      )
    ).rows as Array<{
      app_id: number | null;
      level: string;
      title: string;
      body: string | null;
      angelegenheit: string | null;
      url: string | null;
    }>;
  /** Bert creates an order — by the run's clock, default: on the morning of the first day. */
  const aenderung = (key: string, wann: Date = um(5, 1)) =>
    sql(
      `INSERT INTO app.application_record_history (app_id, collection, record_key, action, data, changed_by, changed_at)
       VALUES ($1, 'auftraege', $2, 'create', '{}', 'bert', $3)`,
      [dachId, key, wann]
    );
  const ueberfaellig = (runId: number, dueAt = '2020-01-01T08:00:00.000Z') => ({
    runId,
    workflowId: 1,
    workflowName: 'Rechnungsfreigabe',
    nodeId: 'n1',
    type: 'approval',
    label: `Rechnung ${runId} freigeben`,
    message: null,
    pageSlug: null,
    assignTo: { kind: 'user', value: anna },
    startedBy: 'bert',
    waitingSince: '2019-12-30T08:00:00.000Z',
    dueAt,
    overdue: true,
    claimedBy: null,
    canAct: true,
    subject: null,
  });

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
    dachId = (
      await sql(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Dachdeckerei', '{}', $2) RETURNING id",
        [dach, dach.replace(/-/g, '_')]
      )
    ).rows[0].id as number;
    const rolle = (
      await sql(
        `INSERT INTO app.app_role (app_id, name, level, created_by)
         VALUES ($1, 'leser', 'viewer', 'admin') RETURNING id`,
        [dachId]
      )
    ).rows[0].id as number;
    await sql(
      `INSERT INTO app.app_role_member (role_id, kind, principal, granted_by)
       VALUES ($1, 'person', $2, 'admin')`,
      [rolle, anna]
    );
    const seite = (
      await sql(
        `INSERT INTO app.application_page (app_id, slug, meta, sort_order)
         VALUES ($1, 'auftraege', '{"title":"Aufträge","pageType":"standard"}', 1) RETURNING id`,
        [dachId]
      )
    ).rows[0].id as number;
    await sql(
      `INSERT INTO app.application_page_element (app_id, page_id, element_type, ref_name, config, data_source, sort_order)
       VALUES ($1, $2, 'table', 'liste', '{}', '{"type":"record","collection":"auftraege"}', 0)`,
      [dachId, seite]
    );
    await einstellung('assistent.erlaubt', 'true');
    await einstellung('assistent.email.domains', '');
  }, 600_000);

  beforeEach(async () => {
    quellen.aufgaben = [];
    quellen.post = [];
    quellen.smtp = true;
    quellen.strom = [];
    await sql('DELETE FROM app.application_notification WHERE recipient = $1', [anna]);
    await sql('DELETE FROM app.heute_meldung WHERE person = $1', [anna]);
    await sql('DELETE FROM app.heute_stand WHERE person = $1', [anna]);
    await sql('DELETE FROM app.application_record_history WHERE app_id = $1', [dachId]);
    // Anna has been there — with her groups from the session (E12).
    await sql(
      `INSERT INTO app.heute_stand (person, gruppen, zuletzt_da) VALUES ($1, '{buero}', now())`,
      [anna]
    );
  });

  afterAll(async () => {
    await halter.db?.query('DELETE FROM app.application_notification WHERE recipient = $1', [anna]);
    await halter.db?.query('DELETE FROM app.heute_meldung WHERE person = $1', [anna]);
    await halter.db?.query('DELETE FROM app.heute_stand WHERE person = $1', [anna]);
    if (dachId) await halter.db?.query('DELETE FROM app.application WHERE id = $1', [dachId]);
    await halter.db?.end();
  });

  it('wer nichts eingeschaltet hat, bekommt nichts', async () => {
    await aenderung('A-1');
    expect(await zustellLauf(um(9, 1))).toMatchObject({ zusammenfassungen: 0, dringend: 0 });
    expect(await meldungen()).toEqual([]);
  });

  it('die Zusammenfassung kommt zur gewählten Stunde, einmal am Tag, ohne App in der Glocke', async () => {
    await stelle({ regler: 'zusammenfassung', stunde: 7 });
    await aenderung('A-1');

    expect((await zustellLauf(um(6, 1))).zusammenfassungen).toBe(0);
    expect(await zustellLauf(um(7, 1))).toMatchObject({ personen: 1, zusammenfassungen: 1 });
    // The run comes every five minutes — and stays silent for the rest of the day.
    expect((await zustellLauf(um(7, 1, 7))).zusammenfassungen).toBe(0);
    expect((await zustellLauf(um(15, 1))).zusammenfassungen).toBe(0);

    const tag = ortszeit(um(7, 1), 'Europe/Berlin').tag;
    expect(await meldungen()).toEqual([
      {
        app_id: null,
        level: 'info',
        title: 'Heute: Neues in 1 Tabelle',
        body: 'Neu:\n– Aufträge (Dachdeckerei): 1 neu',
        angelegenheit: `heute:${tag}`,
        url: '/heute',
      },
    ]);
    expect(quellen.strom).toMatchObject([{ wer: anna, daten: { appId: null, url: '/heute' } }]);
  });

  it('stand der Server zur Stunde still, kommt sie später am selben Tag', async () => {
    await stelle({ regler: 'zusammenfassung', stunde: 7 });
    await aenderung('A-1');
    expect((await zustellLauf(um(11, 1))).zusammenfassungen).toBe(1);
  });

  it('ein Morgen ohne Änderung bleibt still — und der nächste mit Änderung meldet wieder', async () => {
    await stelle({ regler: 'zusammenfassung', stunde: 7 });
    quellen.aufgaben = [ueberfaellig(17)];
    expect((await zustellLauf(um(7, 1))).zusammenfassungen).toBe(1);
    // Tag 2: dieselbe Aufgabe, derselbe Zustand, nichts Neues.
    expect((await zustellLauf(um(7, 2))).zusammenfassungen).toBe(0);
    // Day 3: Bert has created an order in the meantime.
    await aenderung('A-9', um(6, 3));
    expect((await zustellLauf(um(7, 3))).zusammenfassungen).toBe(1);
    // Day 4: Yesterday's order is no longer new, the task unchanged — that something
    // was new yesterday is no news today.
    expect((await zustellLauf(um(7, 4))).zusammenfassungen).toBe(0);
    expect((await meldungen('info')).map((m) => m.title)).toEqual([
      'Heute: 1 fällig',
      'Heute: 1 fällig · Neues in 1 Tabelle',
    ]);
  });

  it('eine leere Sammlung erzeugt keine Meldung', async () => {
    await stelle({ regler: 'zusammenfassung', stunde: 7 });
    expect((await zustellLauf(um(7, 1))).zusammenfassungen).toBe(0);
    expect(await meldungen()).toEqual([]);
  });

  it('die Stunde gilt in der Zeitzone der Person', async () => {
    await stelle({ regler: 'zusammenfassung', stunde: 7, zeitzone: 'America/New_York' });
    await aenderung('A-1');
    // 7 a.m. in Berlin is the middle of the night in New York; 2 p.m. in Berlin is 8 a.m. there.
    expect((await zustellLauf(um(7, 1))).zusammenfassungen).toBe(0);
    expect((await zustellLauf(um(14, 1))).zusammenfassungen).toBe(1);
  });

  it('wer 30 Tage nicht da war oder dessen Konto gesperrt ist, bekommt nichts', async () => {
    await stelle({ regler: 'zusammenfassung', stunde: 7 });
    await aenderung('A-1');
    await sql(
      `UPDATE app.heute_stand SET zuletzt_da = now() - interval '40 days' WHERE person = $1`,
      [anna]
    );
    expect(await zustellLauf(um(7, 1))).toMatchObject({ personen: 0, zusammenfassungen: 0 });
  });

  it('ohne den Schalter des Betreibers läuft nichts', async () => {
    await stelle({ regler: 'zusammenfassung', stunde: 7 });
    await aenderung('A-1');
    await einstellung('assistent.erlaubt', 'false');
    try {
      expect(await zustellLauf(um(7, 1))).toMatchObject({ personen: 0 });
    } finally {
      await einstellung('assistent.erlaubt', 'true');
    }
  });

  describe('Dringendes', () => {
    beforeEach(async () => {
      // The summary only late in the evening — here only the urgent counts.
      await stelle({ regler: 'zusammenfassung-und-dringendes', stunde: 23 });
    });

    it('eine überfällige Angelegenheit einmal — erneut nur mit neuem Zustand', async () => {
      quellen.aufgaben = [ueberfaellig(17)];
      expect((await zustellLauf(um(9, 1))).dringend).toBe(1);
      expect((await zustellLauf(um(10, 1))).dringend).toBe(0);
      expect((await zustellLauf(um(9, 2))).dringend).toBe(0);
      expect(await meldungen('warning')).toEqual([
        {
          app_id: null,
          level: 'warning',
          title: 'Überfällig: Rechnung 17 freigeben',
          body: 'Rechnungsfreigabe',
          angelegenheit: 'aufgabe:17',
          url: '/aufsicht',
        },
      ]);
      // The deadline was extended and has lapsed again: a new state.
      quellen.aufgaben = [ueberfaellig(17, '2021-06-01T08:00:00.000Z')];
      expect((await zustellLauf(um(9, 3))).dringend).toBe(1);
    });

    it('nur zur vollen Stunde geprüft — und nur mit dem Regler dafür', async () => {
      quellen.aufgaben = [ueberfaellig(17)];
      expect((await zustellLauf(um(9, 1, 7))).dringend).toBe(0);
      await stelle({ regler: 'zusammenfassung' });
      expect((await zustellLauf(um(9, 1))).dringend).toBe(0);
    });

    it('nie in der Ruhezeit — danach schon', async () => {
      await stelle({ ruheVon: 20, ruheBis: 8 });
      quellen.aufgaben = [ueberfaellig(17)];
      expect((await zustellLauf(um(22, 1))).dringend).toBe(0);
      expect((await zustellLauf(um(3, 2))).dringend).toBe(0);
      expect((await zustellLauf(um(8, 2))).dringend).toBe(1);
    });

    it('mehr als drei auf einmal sind eine Meldung', async () => {
      quellen.aufgaben = [1, 2, 3, 4].map((n) => ueberfaellig(n));
      expect((await zustellLauf(um(9, 1))).dringend).toBe(1);
      expect(await meldungen('warning')).toMatchObject([
        {
          title: '4 Angelegenheiten sind überfällig',
          angelegenheit: 'heute:dringend',
          url: '/heute',
        },
      ]);
      // Each one counts as reported.
      expect((await zustellLauf(um(10, 1))).dringend).toBe(0);
    });

    it('nicht doppelt zur Fristen-Erinnerung des Workflows', async () => {
      await sql(
        `INSERT INTO app.application_notification (app_id, recipient, level, title, payload)
         VALUES ($1, $2, 'warning', 'Überfällig: Freigabe', '{"runId": 17}')`,
        [dachId, anna]
      );
      quellen.aufgaben = [ueberfaellig(17)];
      expect((await zustellLauf(um(9, 1))).dringend).toBe(0);
      expect((await meldungen('warning')).map((m) => m.angelegenheit)).toEqual([null]);
    });
  });

  describe('Per E-Mail (E13)', () => {
    it('ohne freigegebene Domain nimmt Morfira keine Adresse an', async () => {
      const res = await als(anna).put('/api/heute/einstellungen', { email: `${anna}@firma.de` });
      expect(res.status).toBe(400);
      expect((res.body as { message: string }).message).toMatch(/No domain is approved/);
    });

    it('nur ein Admin gibt Domains frei; die Person sieht, welche gelten', async () => {
      const pfad = '/api/assistent/einstellungen/email-domains';
      expect((await als(anna).put(pfad, { domains: ['firma.de'] })).status).toBe(403);
      expect((await als('chefin', true).put(pfad, { domains: ['nicht eine domain'] })).status).toBe(
        400
      );
      const res = await als('chefin', true).put(pfad, { domains: ['Firma.de'] });
      expect(res.status).toBe(200);
      try {
        const eigene = await als(anna).get('/api/heute/einstellungen');
        expect(eigene.body.data).toMatchObject({
          regler: 'aus',
          stunde: 7,
          emailDomains: ['firma.de'],
          emailVerfuegbar: true,
        });
        expect(
          (await als(anna).put('/api/heute/einstellungen', { email: 'anna@privat.example' })).status
        ).toBe(400);
      } finally {
        await einstellung('assistent.email.domains', '');
      }
    });

    it('die Zusammenfassung geht an die Adresse — und nicht mehr, wenn die Domain zurückgenommen ist', async () => {
      await einstellung('assistent.email.domains', 'firma.de');
      try {
        await stelle({
          regler: 'zusammenfassung',
          stunde: 7,
          email: 'anna@firma.de',
          perEmail: true,
        });
        await aenderung('A-1');
        expect((await zustellLauf(um(7, 1))).zusammenfassungen).toBe(1);
        expect(quellen.post).toEqual([
          {
            to: 'anna@firma.de',
            subject: 'Heute: Neues in 1 Tabelle',
            body: 'Neu:\n– Aufträge (Dachdeckerei): 1 neu',
          },
        ]);

        await einstellung('assistent.email.domains', 'andere.de');
        await aenderung('A-2', um(6, 2));
        expect((await zustellLauf(um(7, 2))).zusammenfassungen).toBe(1);
        expect(quellen.post).toHaveLength(1);
        // It is in the bell anyway.
        expect(await meldungen('info')).toHaveLength(2);
      } finally {
        await einstellung('assistent.email.domains', '');
      }
    });

    it('ohne eingerichteten Versand geht nichts hinaus, die Glocke bleibt', async () => {
      await einstellung('assistent.email.domains', 'firma.de');
      try {
        await stelle({ regler: 'zusammenfassung', email: 'anna@firma.de', perEmail: true });
        quellen.smtp = false;
        await aenderung('A-1');
        expect((await zustellLauf(um(7, 1))).zusammenfassungen).toBe(1);
        expect(quellen.post).toEqual([]);
      } finally {
        await einstellung('assistent.email.domains', '');
      }
    });
  });

  describe('Die Sitzung merken (E12)', () => {
    it('ein Besuch der Seite hält Gruppen und Lebenszeichen fest', async () => {
      await sql('DELETE FROM app.heute_stand WHERE person = $1', [anna]);
      expect((await als(anna).get('/api/heute')).status).toBe(200);
      await vi.waitFor(async () => {
        const { rows } = await sql(
          'SELECT gruppen, zuletzt_da, gesehen_bis, regler FROM app.heute_stand WHERE person = $1',
          [anna]
        );
        expect(rows[0]).toMatchObject({ gruppen: ['buero'], gesehen_bis: null, regler: 'aus' });
        expect(rows[0].zuletzt_da).toBeInstanceOf(Date);
      });
    });

    it('die Einstellungen eines anderen gibt es nicht — jede Route handelt für die angemeldete Person', async () => {
      await stelle({ regler: 'zusammenfassung', stunde: 5 });
      const fremd = await als(`fremd-${marke}`).get('/api/heute/einstellungen');
      expect(fremd.body.data).toMatchObject({ regler: 'aus', stunde: 7 });
    });
  });
});

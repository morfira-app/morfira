import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * **The "Heute" (Today) page against a real database** (ADR 0548) — fully migrated, via the real
 * route `GET /api/heute`.
 *
 * What is verified is the "New" part, because it is the only one that recalculates:
 *
 * - new, changed, deleted per table — and what was created **and** deleted in the period does not count;
 * - the person's own changes do not count;
 * - **only what the person sees**: no table of a page that is locked to them, none whose rows
 *   are filtered by person, no app without a role;
 * - tables that a page shows only through a query (ADR 0556) — without WITH parts, foreign schemas
 *   and queries with identity;
 * - a bulk change as one row;
 * - the "seen" marker: It only moves on request, never back, and what happens afterwards is new.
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
const { MASSE_AB } = await import('../services/heute/aenderungen.js');

const app = createApp();

interface Aenderung {
  appSlug: string;
  tabelle: string;
  titel: string;
  pageSlug: string | null;
  neu: number;
  geaendert: number;
  geloescht: number;
  von: string[];
}
interface Antwort {
  stand: string;
  leer: boolean;
  neu: {
    seit: string;
    markiert: boolean;
    gekuerzt: boolean;
    aenderungen: Aenderung[];
    masse: Array<{ appSlug: string; von: string; datensaetze: number; tabellen: number }>;
  };
  quellen: { notizen: string; agenten: boolean };
}

describe.skipIf(!URL)('Heute: was sich geändert hat (Postgres)', () => {
  const marke = Date.now();
  const dach = `dach-${marke}`;
  const fremd = `fremd-${marke}`;
  let dachId = 0;
  let fremdId = 0;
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
  const heute = async (wer: string, isAdmin = false) => {
    const res = await request(app)
      .get('/api/heute')
      .set('Authorization', `Bearer ${token(wer, isAdmin)}`);
    return { status: res.status, data: (res.body as { data: Antwort }).data, body: res.body };
  };
  const schalter = (wert: string) =>
    sql(
      `INSERT INTO app.instance_setting (key, value) VALUES ('assistent.erlaubt', $1)
       ON CONFLICT (key) DO UPDATE SET value = EXCLUDED.value`,
      [wert]
    );
  /** An entry of the history — `vor` hours before now. */
  const historie = (
    appId: number,
    collection: string,
    key: string,
    action: 'create' | 'update' | 'delete',
    von: string | null,
    vor = 1
  ) =>
    sql(
      `INSERT INTO app.application_record_history (app_id, collection, record_key, action, data, changed_by, changed_at)
       VALUES ($1, $2, $3, $4, '{}', $5, now() - make_interval(secs => $6))`,
      [appId, collection, key, action, von, vor * 3600]
    );
  const derDach = (a: Antwort) => a.neu.aenderungen.filter((x) => x.appSlug === dach);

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
    const anlegen = async (slug: string) =>
      (
        await sql(
          "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, $1, '{}', $2) RETURNING id",
          [slug, slug.replace(/-/g, '_')]
        )
      ).rows[0].id as number;
    dachId = await anlegen(dach);
    fremdId = await anlegen(fremd);

    // Anna is a reader of the roofing app (app role `leser`), in the foreign app she has no role.
    const rolle = (
      await sql(
        `INSERT INTO app.app_role (app_id, name, level, created_by)
         VALUES ($1, 'leser', 'viewer', 'admin') RETURNING id`,
        [dachId]
      )
    ).rows[0].id as number;
    await sql(
      `INSERT INTO app.app_role_member (role_id, kind, principal, granted_by)
       VALUES ($1, 'person', 'anna', 'admin')`,
      [rolle]
    );

    const seite = async (
      appId: number,
      slug: string,
      meta: Record<string, unknown>,
      quelle: object
    ) => {
      const id = (
        await sql(
          'INSERT INTO app.application_page (app_id, slug, meta, sort_order) VALUES ($1, $2, $3, 1) RETURNING id',
          [appId, slug, JSON.stringify({ pageType: 'standard', ...meta })]
        )
      ).rows[0].id as number;
      await sql(
        `INSERT INTO app.application_page_element (app_id, page_id, element_type, ref_name, config, data_source, sort_order)
         VALUES ($1, $2, 'table', 'liste', '{}', $3, 0)`,
        [appId, id, JSON.stringify(quelle)]
      );
    };
    await seite(
      dachId,
      'auftraege',
      { title: 'Aufträge' },
      { type: 'record', collection: 'auftraege' }
    );
    await seite(dachId, 'buero', { title: 'Büro' }, { type: 'record', collection: 'kunden' });
    // Only for the app role `chef` — Anna does not see the page.
    await seite(
      dachId,
      'kasse',
      { title: 'Kasse', roles: ['chef'] },
      { type: 'record', collection: 'rechnungen' }
    );
    // Filtered by person — Anna only sees her rows there.
    await seite(
      dachId,
      'meine-zeiten',
      { title: 'Meine Zeiten' },
      { type: 'record', collection: 'zeiten', filter: { mitarbeiter: '${user.username}' } }
    );
    await seite(fremdId, 'lager', { title: 'Lager' }, { type: 'record', collection: 'lager' });

    await historie(dachId, 'auftraege', 'A-1', 'create', 'bert', 5);
    await historie(dachId, 'auftraege', 'A-1', 'update', 'carla', 4); // stays new, last by Carla
    await historie(dachId, 'auftraege', 'A-2', 'update', 'bert');
    await historie(dachId, 'auftraege', 'A-3', 'delete', 'bert');
    await historie(dachId, 'auftraege', 'A-4', 'create', 'bert', 3); // angelegt …
    await historie(dachId, 'auftraege', 'A-4', 'delete', 'bert', 2); // … and deleted again
    await historie(dachId, 'auftraege', 'A-5', 'update', 'anna'); // her own change
    await historie(dachId, 'auftraege', 'A-6', 'update', 'bert', 24 * 10); // ten days ago
    await historie(dachId, 'kunden', 'K-1', 'update', null); // the system
    await historie(dachId, 'rechnungen', 'R-1', 'create', 'bert'); // gesperrte Seite
    await historie(dachId, 'zeiten', 'Z-1', 'create', 'bert'); // gefilterte Tabelle
    await historie(fremdId, 'lager', 'L-1', 'create', 'bert'); // app without a role
    await schalter('true');
  }, 600_000);

  afterAll(async () => {
    await halter.db?.query('DELETE FROM app.heute_stand WHERE person IN ($1, $2)', [
      'anna',
      'dora',
    ]);
    for (const id of [dachId, fremdId]) {
      if (id) await halter.db?.query('DELETE FROM app.application WHERE id = $1', [id]);
    }
    await halter.db?.end();
  });

  it('zählt je Tabelle, was am Ende gilt — mit Titel und Ziel der Seite', async () => {
    const { status, data } = await heute('anna');
    expect(status).toBe(200);
    expect(data.neu.markiert).toBe(false);
    expect(derDach(data)).toEqual([
      {
        appSlug: dach,
        appName: dach,
        tabelle: 'auftraege',
        titel: 'Aufträge',
        pageSlug: 'auftraege',
        neu: 1,
        geaendert: 1,
        geloescht: 1,
        von: ['bert', 'carla'],
      },
      {
        appSlug: dach,
        appName: dach,
        tabelle: 'kunden',
        titel: 'Büro',
        pageSlug: 'buero',
        neu: 0,
        geaendert: 1,
        geloescht: 0,
        von: [],
      },
    ]);
    expect(data.leer).toBe(false);
    expect(data.quellen.notizen).toBe('keine');
  });

  it('zeigt nichts aus einer gesperrten Seite, einer gefilterten Tabelle oder einer App ohne Rolle', async () => {
    const { data } = await heute('anna');
    const tabellen = data.neu.aenderungen.map((a) => a.tabelle);
    expect(tabellen).not.toContain('rechnungen');
    expect(tabellen).not.toContain('zeiten');
    expect(data.neu.aenderungen.some((a) => a.appSlug === fremd)).toBe(false);
  });

  it('wer keine Rolle hat, sieht nichts — und bekommt trotzdem eine Antwort', async () => {
    const { status, data } = await heute('dora');
    expect(status).toBe(200);
    expect(data.neu.aenderungen).toEqual([]);
    expect(data.leer).toBe(true);
  });

  it('ein Admin sieht auch die gesperrte Seite und die fremde App, die gefilterte Tabelle nicht', async () => {
    const { data } = await heute('chefin', true);
    const paare = data.neu.aenderungen.map((a) => `${a.appSlug}/${a.tabelle}`);
    expect(paare).toContain(`${dach}/rechnungen`);
    expect(paare).toContain(`${fremd}/lager`);
    expect(paare).not.toContain(`${dach}/zeiten`);
  });

  it('zählt auch, was eine Seite nur über eine Abfrage zeigt (ADR 0556)', async () => {
    const schema = dach.replace(/-/g, '_');
    const abfrageSeite = async (slug: string, title: string, query: string) => {
      const id = (
        await sql(
          'INSERT INTO app.application_page (app_id, slug, meta, sort_order) VALUES ($1, $2, $3, 1) RETURNING id',
          [dachId, slug, JSON.stringify({ pageType: 'standard', title })]
        )
      ).rows[0].id as number;
      await sql(
        `INSERT INTO app.application_page_element (app_id, page_id, element_type, ref_name, config, data_source, sort_order)
         VALUES ($1, $2, 'table', 'liste', '{}', $3, 0)`,
        [dachId, id, JSON.stringify({ type: 'sql', query })]
      );
    };
    // An overview: join, subquery, a WITH part, a table of a foreign schema and
    // the table that another page filters by person.
    await abfrageSeite(
      'start',
      'Start',
      `WITH entwurf AS (SELECT * FROM ${schema}.material WHERE status = 'entwurf')
       SELECT m.*, l.name FROM ${schema}.material m JOIN lieferanten l ON l.record_key = m.lieferant
        WHERE EXISTS (SELECT 1 FROM zeiten z WHERE z.material = m.record_key)
          AND m.record_key NOT IN (SELECT record_key FROM entwurf)
          AND m.werkzeug IN (SELECT record_key FROM anderes_schema.werkzeug)`
    );
    await abfrageSeite('lieferanten', 'Lieferanten', 'SELECT * FROM lieferanten ORDER BY name');
    // Filtered by person — contributes nothing.
    await abfrageSeite(
      'meine-stunden',
      'Meine Stunden',
      'SELECT * FROM stunden WHERE mitarbeiter = ${user.username}'
    );
    for (const tabelle of ['material', 'lieferanten', 'stunden', 'werkzeug', 'entwurf']) {
      await historie(dachId, tabelle, `${tabelle}-1`, 'create', 'bert');
    }

    const { data } = await heute('anna');
    const jeTabelle = new Map(derDach(data).map((a) => [a.tabelle, a]));
    expect(jeTabelle.get('material')).toMatchObject({ titel: 'Material', pageSlug: 'start', neu: 1 });
    expect(jeTabelle.get('lieferanten')).toMatchObject({
      titel: 'Lieferanten',
      pageSlug: 'lieferanten',
      neu: 1,
    });
    for (const nie of ['stunden', 'werkzeug', 'entwurf', 'zeiten', 'rechnungen']) {
      expect(jeTabelle.has(nie)).toBe(false);
    }
    // What already came via a source keeps the title and target of its page.
    expect(jeTabelle.get('auftraege')).toMatchObject({ titel: 'Aufträge', pageSlug: 'auftraege' });
  });

  it('eine Massenänderung ist eine Zeile und steht in keiner Tabelle', async () => {
    await sql(
      `INSERT INTO app.application_record_history (app_id, collection, record_key, action, data, changed_by)
       SELECT $1, 'kunden', 'M-' || g, 'create', '{}', 'einspieler' FROM generate_series(1, $2::int) g`,
      [dachId, MASSE_AB]
    );
    const { data } = await heute('anna');
    expect(data.neu.masse.filter((m) => m.appSlug === dach)).toEqual([
      { appSlug: dach, appName: dach, von: 'einspieler', datensaetze: MASSE_AB, tabellen: 1 },
    ]);
    expect(derDach(data).find((a) => a.tabelle === 'kunden')).toMatchObject({
      neu: 0,
      geaendert: 1,
    });
  });

  it('„gesehen“ rückt die Marke: danach ist nur neu, was danach geschah — und sie rückt nie zurück', async () => {
    const vorher = await heute('anna');
    const res = await request(app)
      .post('/api/heute/gesehen')
      .set('Authorization', `Bearer ${token('anna')}`)
      .send({ bis: vorher.data.stand });
    expect(res.status).toBe(200);

    const leer = await heute('anna');
    expect(leer.data.neu.markiert).toBe(true);
    expect(derDach(leer.data)).toEqual([]);
    expect(leer.data.neu.masse).toEqual([]);

    await sql(
      `INSERT INTO app.application_record_history (app_id, collection, record_key, action, data, changed_by)
       VALUES ($1, 'auftraege', 'A-7', 'create', '{}', 'bert')`,
      [dachId]
    );
    expect(derDach((await heute('anna')).data)).toMatchObject([{ tabelle: 'auftraege', neu: 1 }]);

    // An older state (a second, old window) does not bring back what has been read.
    await request(app)
      .post('/api/heute/gesehen')
      .set('Authorization', `Bearer ${token('anna')}`)
      .send({ bis: new Date(Date.now() - 86_400_000).toISOString() });
    expect(derDach((await heute('anna')).data)).toMatchObject([
      { tabelle: 'auftraege', neu: 1, geaendert: 0 },
    ]);
  });

  it('eine Marke, die weiter zurückliegt als das Fenster, wird gekürzt — und die Seite sagt es', async () => {
    await sql(
      `INSERT INTO app.heute_stand (person, gesehen_bis) VALUES ('dora', now() - interval '30 days')
       ON CONFLICT (person) DO UPDATE SET gesehen_bis = EXCLUDED.gesehen_bis`
    );
    const { data } = await heute('dora');
    expect(data.neu.gekuerzt).toBe(true);
    expect(Date.now() - Date.parse(data.neu.seit)).toBeLessThan(8 * 86_400_000);
  });

  it('weist ab, was kein Zeitpunkt ist', async () => {
    const res = await request(app)
      .post('/api/heute/gesehen')
      .set('Authorization', `Bearer ${token('anna')}`)
      .send({ bis: 'gestern' });
    expect(res.status).toBe(400);
  });

  it('ohne den Schalter des Betreibers gibt es die Seite nicht — für Admins schon', async () => {
    await schalter('false');
    try {
      const anna = await heute('anna');
      expect(anna.status).toBe(409);
      expect((anna.body as { code: string }).code).toBe('FEATURE_DISABLED');
      expect((await heute('chefin', true)).status).toBe(200);
    } finally {
      await schalter('true');
    }
  });

  describe('Der formulierte Text (ADR 0550)', () => {
    const textFuer = (wer: string) =>
      request(app)
        .post('/api/heute/text')
        .set('Authorization', `Bearer ${token(wer)}`)
        .send({});
    const modellSetzen = (wer: string, admin: boolean, body: object) =>
      request(app)
        .put('/api/assistent/einstellungen/heute-modell')
        .set('Authorization', `Bearer ${token(wer, admin)}`)
        .send(body);

    it('ohne Modell des Betreibers gibt es keinen Text — und die Route sagt, warum', async () => {
      const res = await textFuer('anna');
      expect(res.status).toBe(200);
      expect(res.body.data).toEqual({ text: null, grund: 'aus' });
    });

    it('nur ein Admin nennt das Modell — als @verbindung/modell, und nur eines, das es gibt', async () => {
      expect((await modellSetzen('anna', false, { modell: '@x/y' })).status).toBe(403);
      expect((await modellSetzen('chefin', true, { modell: 'gemma' })).status).toBe(400);
      expect((await modellSetzen('chefin', true, { modell: '@gibt-es-nicht/modell' })).status).toBe(
        503
      );
      // Empty is allowed: no text.
      const leer = await modellSetzen('chefin', true, { modell: '' });
      expect(leer.status).toBe(200);
      expect(leer.body.data).toEqual({ heuteModell: '', heuteModellExtern: false });
    });

    it('ein Modell außer Haus nur mit ausdrücklicher Freigabe — und der Stand steht in den Einstellungen', async () => {
      await sql(
        `INSERT INTO app.llm_connection (slug, name, provider, config, is_active, created_by)
         VALUES ($1, 'Fern', 'openai-compatible', '{"baseUrl":"https://fern.example/v1"}', true, 'admin')`,
        [`fern-${marke}`]
      );
      const ref = `@fern-${marke}/irgendwas`;
      try {
        const ohne = await modellSetzen('chefin', true, { modell: ref });
        expect(ohne.status).toBe(409);
        const mit = await modellSetzen('chefin', true, { modell: ref, extern: true });
        expect(mit.status).toBe(200);
        const stand = await request(app)
          .get('/api/assistent/einstellungen')
          .set('Authorization', `Bearer ${token('anna')}`);
        expect(stand.body.data).toMatchObject({ heuteModell: ref, heuteModellExtern: true });
      } finally {
        await modellSetzen('chefin', true, { modell: '' });
        await sql('DELETE FROM app.llm_connection WHERE slug = $1', [`fern-${marke}`]);
      }
    });
  });

  it('ohne Anmeldung nichts', async () => {
    expect((await request(app).get('/api/heute')).status).toBe(401);
  });
});

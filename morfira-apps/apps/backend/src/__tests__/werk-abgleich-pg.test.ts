import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * The reconciliation of the built-in parts (ADR 0451) against a **real**, fully migrated Postgres —
 * with the real bundles (Core administration: 31 pages, 88 actions; Knowledge: 16 pages, 18 actions):
 *
 * 1. empty database ⇒ both are created, marked, with state and keys; a second run does nothing;
 * 2. changed bundle ⇒ upgraded: backup version before, and what belongs to the operator and the
 *    users survives — page and element permissions, variable values, secrets, personal layouts;
 *    the variables are in the order of the bundle array, also with `sortOrder` 0,0,0 (ADR 0455);
 * 3. broken bundle ⇒ no throw, reason in the row, app unchanged;
 * 4. two simultaneous runs ⇒ exactly one creation (advisory lock);
 * 5. existing data as on a production instance (created via the old seed path, without checksum,
 *    without marker, one person in the admin role) ⇒ recognized, marked, upgraded, roles stay.
 *
 * The duration of creating and upgrading the console is in the log (`console.warn`, measurement for
 * ADR 0451).
 * Runs only with `TEST_PG_URL` (owner role of a throwaway DB, name with `test`/`wegwerf`).
 */
// pg-tests: rolle=app_owner — `scripts/pg-tests.mjs` verbindet als Eigentümer, wie die DDL im Betrieb.

const URL = process.env['TEST_PG_URL'];
const APPS = resolve(import.meta.dirname, '../../../..');
// setSecret encrypts with SECRETS_KEY — as set in the bundle.
process.env['SECRETS_KEY'] ??= 'wegwerf-schluessel-fuer-den-abgleich-test-0123456789';

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', async (original) => {
  const echt = await original<typeof import('../db/pool.js')>();
  const p = {
    query: (sql: string, params?: unknown[]) => halter.db!.query(sql, params),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  };
  return { ...echt, pool: p, ddlPool: p, checkDbConnection: vi.fn().mockResolvedValue(true) };
});

const { gleicheBestandteileAb } = await import('../services/werk-abgleich.js');
const { bestandteilVon, setzeBestandteileFuerTest } = await import('../services/bestandteile.js');
const { decryptSecret } = await import('../services/secrets/crypto.js');
const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');

const app = createApp();
const token = `Bearer ${signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: [],
  isAdmin: true,
  isSuperAdmin: true,
})}`;

const SCHLUESSEL = { CORE_ADMIN_KEY: 'admin-schluessel', CORE_API_KEY: 'act-as-schluessel' };
const CORE = 'http://core-backend:8000';

describe.skipIf(!URL)('Abgleich der Bestandteile (Postgres)', () => {
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  let verzeichnis = '';
  const lauf = (software: string) =>
    gleicheBestandteileAb({ verzeichnis, coreUrl: CORE, schluessel: SCHLUESSEL, software });
  const appVon = async (key: string) =>
    (await sql('SELECT id FROM app.application WHERE system_key = $1', [key])).rows[0]?.id as
      | number
      | undefined;
  const fassungen = async (appId: number) =>
    Number(
      (await sql('SELECT count(*) FROM app.application_version WHERE app_id = $1', [appId])).rows[0]
        .count
    );
  const geheimnis = async (appId: number, key: string) => {
    const r = await sql(
      'SELECT ciphertext FROM app.application_secret WHERE app_id = $1 AND key = $2',
      [appId, key]
    );
    return r.rows[0] ? decryptSecret(r.rows[0].ciphertext, process.env['SECRETS_KEY']!) : null;
  };
  /** Change a bundle in the throwaway directory. */
  const aendere = (datei: string, fn: (b: Record<string, unknown>) => void) => {
    const pfad = join(verzeichnis, datei);
    const b = JSON.parse(readFileSync(pfad, 'utf8')) as Record<string, unknown>;
    fn(b);
    writeFileSync(pfad, JSON.stringify(b));
  };
  const seiten = (b: Record<string, unknown>) =>
    b['pages'] as Array<{ slug: string; meta: Record<string, unknown> }>;
  const variablen = (b: Record<string, unknown>) =>
    b['variables'] as Array<{ key: string; value: string; sortOrder?: number }>;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 12 });
    const da = await halter.db.query("SELECT to_regclass('app.bestandteil_abgleich') AS t");
    if (!da.rows[0]?.t) {
      // Only needed outside `pnpm test:pg` — there the database is already migrated.
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: APPS,
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    verzeichnis = mkdtempSync(join(tmpdir(), 'bestandteile-'));
    for (const datei of ['core-console/core-console.json', 'wissen/wissen.json']) {
      mkdirSync(join(verzeichnis, datei.split('/')[0]!), { recursive: true });
      copyFileSync(resolve(APPS, 'bundles', datei), join(verzeichnis, datei));
    }
    setzeBestandteileFuerTest([]); // marker ready, empty — the reconciliation catches up
  });

  afterAll(async () => {
    setzeBestandteileFuerTest(null);
    rmSync(verzeichnis, { recursive: true, force: true });
    await halter.db?.end();
  });

  let konsole = 0;
  let wissen = 0;

  it('leere Datenbank: beide entstehen, markiert, mit Zustand und Schlüsseln', async () => {
    const ergebnisse = await lauf('t1');
    expect(ergebnisse.map((e) => [e.schluessel, e.aktion, e.fehler])).toEqual([
      ['core-verwaltung', 'angelegt', undefined],
      ['wissen', 'angelegt', undefined],
    ]);
    console.warn(
      `[Messung ADR 0451] Anlegen: Core-Verwaltung ${ergebnisse[0]!.dauerMs} ms, Wissen ${ergebnisse[1]!.dauerMs} ms`
    );
    konsole = (await appVon('core-verwaltung'))!;
    wissen = (await appVon('wissen'))!;
    expect(await bestandteilVon(konsole)).toBe('core-verwaltung'); // the process marker is right
    expect(await bestandteilVon(wissen)).toBe('wissen');
    const zahl = await sql(
      `SELECT (SELECT count(*) FROM app.application_page WHERE app_id = $1)::int AS seiten,
              (SELECT count(*) FROM app.application_action WHERE app_id = $1 AND name NOT LIKE '%::%')::int AS aktionen,
              (SELECT slug FROM app.application WHERE id = $1) AS slug`,
      [konsole]
    );
    // 32 pages: "Kontakte" (contacts) was dropped (ADR 0465), the agent workspace was added (ADR 0510).
    expect(zahl.rows[0]).toEqual({ seiten: 32, aktionen: 92, slug: 'core-console' });
    // The core host is rewritten, the connectors are live (factory, not file).
    const conn = await sql(
      "SELECT config, is_active FROM app.application_http_connector WHERE app_id = $1 AND name = 'core-admin'",
      [konsole]
    );
    expect(conn.rows[0].config.baseUrl).toBe(CORE);
    expect(conn.rows[0].is_active).toBe(true);
    // Keys from the environment as the app's own secrets.
    expect(await geheimnis(konsole, 'CORE_ADMIN_KEY')).toBe('admin-schluessel');
    expect(await geheimnis(konsole, 'CORE_API_KEY')).toBe('act-as-schluessel');
    expect(await geheimnis(wissen, 'CORE_API_KEY')).toBe('act-as-schluessel');
    expect(await geheimnis(wissen, 'CORE_ADMIN_KEY')).toBeNull(); // Knowledge does not need it
    // Nobody gets a role — instance admins see the app anyway.
    const mitglieder = await sql(
      `SELECT count(*)::int AS n FROM app.app_role_member m JOIN app.app_role r ON r.id = m.role_id
        WHERE r.app_id = ANY($1)`,
      [[konsole, wissen]]
    );
    expect(mitglieder.rows[0].n).toBe(0);
    const zustand = await sql(
      'SELECT system_key, pruefsumme, fassung, software, letzter_fehler, geheimnisse FROM app.bestandteil_abgleich ORDER BY 1'
    );
    expect(
      zustand.rows.map((z) => [
        z.system_key,
        z.fassung,
        z.software,
        z.letzter_fehler,
        z.geheimnisse,
      ])
    ).toEqual([
      ['core-verwaltung', 1, 't1', null, null],
      ['wissen', 1, 't1', null, null],
    ]);
    expect(zustand.rows[0].pruefsumme).toMatch(/^[0-9a-f]{64}$/);
    const protokoll = await sql(
      "SELECT count(*)::int AS n FROM app.audit_log WHERE object_type = 'bestandteil' AND action = 'create'"
    );
    expect(protokoll.rows[0].n).toBe(2);
  });

  it('zweiter Lauf mit demselben Bündel tut nichts — keine neue Fassung', async () => {
    const vorher = [await fassungen(konsole), await fassungen(wissen)];
    const ergebnisse = await lauf('t1');
    expect(ergebnisse.map((e) => e.aktion)).toEqual(['unveraendert', 'unveraendert']);
    expect([await fassungen(konsole), await fassungen(wissen)]).toEqual(vorher);
    // An unchanged key does not appear in the audit log on every start.
    const gesetzt = await sql(
      "SELECT count(*)::int AS n FROM app.audit_log WHERE object_type = 'application_secret' AND app_id = ANY($1)",
      [[konsole, wissen]]
    );
    expect(gesetzt.rows[0].n).toBe(3);
  });

  it('geändertes Bündel wird gehoben — Rechte, Werte, Geheimnisse und Layouts überleben', async () => {
    // What the operator has set:
    await sql(
      `INSERT INTO app.app_role (app_id, name, label, level, builtin, created_by)
       VALUES ($1, 'leser', 'Leser', 'viewer', false, 'admin')`,
      [konsole]
    );
    await sql(
      `UPDATE app.application_page SET meta = meta || '{"roles":["leser"],"writeRoles":["leser"]}'
        WHERE app_id = $1 AND slug = 'models'`,
      [konsole]
    );
    const element = (
      await sql(
        `SELECT e.id, e.ref_name FROM app.application_page_element e
           JOIN app.application_page p ON p.id = e.page_id
          WHERE p.app_id = $1 AND p.slug = 'budgets' AND e.element_type = 'table' AND e.ref_name IS NOT NULL
          ORDER BY e.id LIMIT 1`,
        [konsole]
      )
    ).rows[0] as { id: number; ref_name: string };
    await sql(
      `UPDATE app.application_page_element SET config = config || '{"roles":["leser"]}' WHERE id = $1`,
      [element.id]
    );
    // … and what the users have set up for themselves (personal layout, ADR 0075).
    await sql(
      `INSERT INTO app.application_element_layout (app_id, element_id, username, state)
       VALUES ($1, $2, 'anna', '{"hidden":["id"]}'), ($1, $2, 'ben', '{"sort":[{"id":"name"}]}')`,
      [konsole, element.id]
    );
    await sql(
      `UPDATE app.application_variable SET value = CASE key WHEN 'WISSENS_SETUP' THEN '@env/wissen-fragen'
                                                            WHEN 'COLLECTION' THEN 'firmenwissen' END
        WHERE app_id = $1 AND key IN ('WISSENS_SETUP', 'COLLECTION')`,
      [wissen]
    );
    await sql(
      `INSERT INTO app.application_variable (app_id, key, value, created_by)
       VALUES ($1, 'AGENT_TOOLS_ENABLED', 'true', 'admin')`,
      [wissen]
    );
    await sql(
      `INSERT INTO app.application_secret (app_id, key, ciphertext, created_by)
       SELECT $1, 'EIGENES', ciphertext, 'admin' FROM app.application_secret WHERE app_id = $1 AND key = 'CORE_API_KEY'`,
      [wissen]
    );

    // The new version brings changed bundles.
    aendere('core-console/core-console.json', (b) => {
      seiten(b).find((s) => s.slug === 'models')!.meta['title'] = 'Modelle (neu)';
    });
    let wissenSchluessel: string[] = [];
    aendere('wissen/wissen.json', (b) => {
      variablen(b).find((v) => v.key === 'VORLAGEN_ORDNER')!.value = 'Muster';
      // Like the bundle until ADR 0455: every variable with `sortOrder: 0`.
      for (const v of variablen(b)) v.sortOrder = 0;
      wissenSchluessel = variablen(b).map((v) => v.key);
    });

    const vorher = await fassungen(konsole);
    const ergebnisse = await lauf('t2');
    expect(ergebnisse.map((e) => [e.aktion, e.fehler])).toEqual([
      ['gehoben', undefined],
      ['gehoben', undefined],
    ]);
    console.warn(
      `[Messung ADR 0451] Heben: Core-Verwaltung ${ergebnisse[0]!.dauerMs} ms, Wissen ${ergebnisse[1]!.dauerMs} ms`
    );
    // Sicherungs-Fassung davor, Auslieferung danach.
    const neu = await sql(
      `SELECT version, title, snapshot ->> '_herkunft' AS herkunft FROM app.application_version
        WHERE app_id = $1 AND version > $2 ORDER BY version`,
      [konsole, vorher]
    );
    expect(neu.rows).toEqual([
      { version: vorher + 1, title: 'Stand vor Auslieferung t2', herkunft: null },
      { version: vorher + 2, title: 'Auslieferung t2', herkunft: 'werk' },
    ]);
    // The bundle arrived …
    const models = (
      await sql("SELECT meta FROM app.application_page WHERE app_id = $1 AND slug = 'models'", [
        konsole,
      ])
    ).rows[0].meta;
    expect(models.title).toBe('Modelle (neu)');
    // … and the operator's permission stayed.
    expect(models.roles).toEqual(['leser']);
    expect(models.writeRoles).toEqual(['leser']);
    const elementNeu = (
      await sql(
        `SELECT e.id, e.config -> 'roles' AS roles FROM app.application_page_element e
           JOIN app.application_page p ON p.id = e.page_id
          WHERE p.app_id = $1 AND p.slug = 'budgets' AND e.ref_name = $2`,
        [konsole, element.ref_name]
      )
    ).rows[0];
    expect(elementNeu.id).not.toBe(element.id); // elements recreated (the page stays, ADR 0456) …
    expect(elementNeu.roles).toEqual(['leser']); // … with the permission
    const layouts = await sql(
      'SELECT username, state FROM app.application_element_layout WHERE element_id = $1 ORDER BY username',
      [elementNeu.id]
    );
    expect(layouts.rows).toEqual([
      { username: 'anna', state: { hidden: ['id'] } },
      { username: 'ben', state: { sort: [{ id: 'name' }] } },
    ]);
    expect(ergebnisse[0]!.erhalten).toEqual({
      layouts: { erhalten: 2, verloren: 0 },
      rechte: { erhalten: 2, verloren: [] },
      variablen: [],
      // In place (ADR 0456): nothing deleted, no action changed — only a page title.
      geloescht: {
        seiten: [],
        aktionen: [],
        berichte: [],
        variablen: [],
        fragmente: [],
        connectoren: [],
        httpConnectoren: [],
        stylesheets: [],
        rechenvorschriften: [],
      },
      neueFassungen: { aktionen: [], berichte: [] },
    });
    // Variables: changed by the operator ⇒ stays; untouched ⇒ new bundle value; switch stays.
    const werte = Object.fromEntries(
      (
        await sql('SELECT key, value FROM app.application_variable WHERE app_id = $1', [wissen])
      ).rows.map((r) => [r.key, r.value])
    );
    expect(werte).toMatchObject({
      WISSENS_SETUP: '@env/wissen-fragen',
      COLLECTION: 'firmenwissen',
      VORLAGEN_ORDNER: 'Muster',
      AGENT_TOOLS_ENABLED: 'true',
      CORE_BASE_URL: CORE,
    });
    // The order is that of the bundle array — not `sortOrder: 0` (that would be alphabetical), and
    // the operator's switch comes after it (ADR 0455, N1).
    const reihe = (
      await sql(
        'SELECT key, sort_order FROM app.application_variable WHERE app_id = $1 ORDER BY sort_order, key',
        [wissen]
      )
    ).rows;
    expect(reihe.map((r) => r.key)).toEqual([...wissenSchluessel, 'AGENT_TOOLS_ENABLED']);
    expect(reihe.map((r) => r.sort_order)).toEqual(reihe.map((_r, i) => i));
    expect([...ergebnisse[1]!.erhalten!.variablen!].sort()).toEqual([
      'AGENT_TOOLS_ENABLED',
      'COLLECTION',
      'WISSENS_SETUP',
    ]);
    // Secrets stay (including the operator's own), and so does the app-defined role.
    expect(await geheimnis(wissen, 'EIGENES')).toBe('act-as-schluessel');
    expect(await geheimnis(konsole, 'CORE_ADMIN_KEY')).toBe('admin-schluessel');
    const rolle = await sql("SELECT 1 FROM app.app_role WHERE app_id = $1 AND name = 'leser'", [
      konsole,
    ]);
    expect(rolle.rows.length).toBe(1);
    const z = await sql(
      "SELECT fassung, software FROM app.bestandteil_abgleich WHERE system_key = 'core-verwaltung'"
    );
    expect(z.rows[0]).toEqual({ fassung: vorher + 2, software: 't2' });
  });

  it('kaputtes Bündel: kein Wurf, Grund in der Zeile, App unverändert', async () => {
    const seitenVorher = (
      await sql('SELECT count(*)::int AS n FROM app.application_page WHERE app_id = $1', [wissen])
    ).rows[0].n;
    const fassungenVorher = await fassungen(wissen);
    aendere('wissen/wissen.json', (b) => {
      b['pages'] = 'keine Liste';
    });
    const ergebnisse = await lauf('t3');
    expect(ergebnisse[0]!.aktion).toBe('unveraendert'); // the console is not bothered by that
    expect(ergebnisse[1]).toMatchObject({ schluessel: 'wissen', aktion: 'fehler' });
    expect(ergebnisse[1]!.fehler).toContain('pages');
    const zeile = (
      await sql(
        "SELECT letzter_fehler, software FROM app.bestandteil_abgleich WHERE system_key = 'wissen'"
      )
    ).rows[0];
    expect(zeile.letzter_fehler).toContain('pages');
    expect(zeile.software).toBe('t2'); // angewandt bleibt, was angewandt war
    expect(
      (await sql('SELECT count(*)::int AS n FROM app.application_page WHERE app_id = $1', [wissen]))
        .rows[0].n
    ).toBe(seitenVorher);
    expect(await fassungen(wissen)).toBe(fassungenVorher);

    // And an upgrade that fails in the transaction leaves no backup behind.
    writeFileSync(join(verzeichnis, 'wissen/wissen.json'), 'kein JSON {');
    expect((await lauf('t3'))[1]!.aktion).toBe('fehler');
    copyFileSync(
      resolve(APPS, 'bundles/wissen/wissen.json'),
      join(verzeichnis, 'wissen/wissen.json')
    );
    expect((await lauf('t4'))[1]).toMatchObject({ aktion: 'gehoben' });
    expect(
      (await sql("SELECT letzter_fehler FROM app.bestandteil_abgleich WHERE system_key = 'wissen'"))
        .rows[0].letzter_fehler
    ).toBeNull();
  });

  it('zwei gleichzeitige Läufe: genau ein Anlegen', async () => {
    await sql('DELETE FROM app.application WHERE system_key IS NOT NULL');
    await sql('DELETE FROM app.bestandteil_abgleich');
    copyFileSync(
      resolve(APPS, 'bundles/core-console/core-console.json'),
      join(verzeichnis, 'core-console/core-console.json')
    );
    const [a, b] = await Promise.all([lauf('t5'), lauf('t5')]);
    const aktionen = [...a!, ...b!].map((e) => `${e.schluessel}:${e.aktion}`).sort();
    expect(aktionen).toEqual([
      'core-verwaltung:angelegt',
      'core-verwaltung:unveraendert',
      'wissen:angelegt',
      'wissen:unveraendert',
    ]);
    const apps = await sql(
      "SELECT count(*)::int AS n FROM app.application WHERE slug IN ('core-console', 'wissen')"
    );
    expect(apps.rows[0].n).toBe(2);
  });

  it('Bestand wie auf einer Produktiv-Instanz: erkannt, markiert, gehoben — Rollen bleiben', async () => {
    await sql("DELETE FROM app.application WHERE slug IN ('core-console', 'wissen')");
    await sql('DELETE FROM app.bestandteil_abgleich');
    // The old seed path: HTTP import with origin=factory (host rewritten), as admin.
    const alt = JSON.parse(
      JSON.stringify(
        JSON.parse(readFileSync(resolve(APPS, 'bundles/core-console/core-console.json'), 'utf8'))
      )
        .split('http://localhost:8000')
        .join(CORE)
        .split('"localhost"')
        .join('"core-backend"')
    ) as Record<string, unknown>;
    seiten(alt).find((s) => s.slug === 'anbindung')!.meta['title'] = 'Anbindung (Stand Oktober)';
    // The short name `core-console` has been reserved for new apps since ADR 0452 — the existing data
    // from back then carries it anyway. So import under a helper short name and set the short name as it was.
    const res = await request(app)
      .post('/api/admin/apps/import?slug=core-console-bestand&origin=factory')
      .set('Authorization', token)
      .send(alt);
    expect(res.status, JSON.stringify(res.body)).toBe(201);
    const id = res.body.data.appId as number;
    await sql("UPDATE app.application SET slug = 'core-console' WHERE id = $1", [id]);
    expect(
      (await sql('SELECT system_key FROM app.application WHERE id = $1', [id])).rows[0].system_key
    ).toBeNull(); // HTTP no longer marks — here the existing data stands before mig. 268
    await sql(
      `INSERT INTO app.app_role_member (role_id, kind, principal, granted_by)
       SELECT id, 'person', 'chefin', 'admin' FROM app.app_role WHERE app_id = $1 AND name = 'admin'`,
      [id]
    );
    const mitgliederVorher = (
      await sql(
        `SELECT r.name, m.principal FROM app.app_role_member m JOIN app.app_role r ON r.id = m.role_id
          WHERE r.app_id = $1 ORDER BY 2`,
        [id]
      )
    ).rows;
    expect(mitgliederVorher).toEqual([
      { name: 'admin', principal: 'admin' },
      { name: 'admin', principal: 'chefin' },
    ]);

    const [ergebnis] = await lauf('t6');
    expect(ergebnis).toMatchObject({ schluessel: 'core-verwaltung', aktion: 'gehoben', appId: id });
    expect(
      (await sql('SELECT system_key FROM app.application WHERE id = $1', [id])).rows[0].system_key
    ).toBe('core-verwaltung');
    expect(await bestandteilVon(id)).toBe('core-verwaltung');
    const titel = (
      await sql(
        // The title is bilingual since Mehrsprachigkeit AP5c — lifted with both languages.
        "SELECT meta -> 'title' AS t FROM app.application_page WHERE app_id = $1 AND slug = 'anbindung'",
        [id]
      )
    ).rows[0].t;
    expect(titel).toEqual({ $i18n: { de: 'Anbindung an Core', en: 'Connection to Core' } });
    const mitgliederNachher = (
      await sql(
        `SELECT r.name, m.principal FROM app.app_role_member m JOIN app.app_role r ON r.id = m.role_id
          WHERE r.app_id = $1 ORDER BY 2`,
        [id]
      )
    ).rows;
    expect(mitgliederNachher).toEqual(mitgliederVorher);
  });
});

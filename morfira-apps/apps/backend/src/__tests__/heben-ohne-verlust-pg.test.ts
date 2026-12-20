import { execFileSync } from 'node:child_process';
import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { BESTANDTEILE, type AppBundle } from '@morfira/zod-schemas';

/**
 * **Lifting without loss** (ADR 0456) against a real, fully migrated Postgres with the real
 * bundles.
 *
 * Until ADR 0456, lifting a built-in part deleted pages, actions, reports, variables and fragments
 * and recreated them. By cascade, runs including their steps, versions of the actions, pages and
 * reports, and waiting agent templates went; without a cascade, actions lost `is_active`, webhook,
 * `agent_stand`, `eingeschaltet`, `verantwortlich`, and workflow steps with `actionId` pointed nowhere.
 *
 * 1. **Nothing is lost:** Before lifting, there is something of everything in the Core administration —
 *    afterwards action and page IDs are the same, all counts are preserved, the operating fields
 *    unchanged, the workflow reference valid; the changed action and the changed report each have a
 *    new version "Auslieferung …" (release), the others do not; what the bundle no longer knows is
 *    gone and named.
 * 2. **Equivalence:** `exportApp` after lifting in place is (without shortcut, schema and
 *    timestamps, lists ordered by name) deeply equal to `exportApp` after a fresh import
 *    of the same bundle — for both real bundles, lifted from a differing state (actions,
 *    pages, subpages, order, parents, variables all different).
 *
 * Runs only with `TEST_PG_URL` (owner role of a throwaway DB, name with `test`/`wegwerf`).
 */
// pg-tests: rolle=app_owner — `scripts/pg-tests.mjs` verbindet als Eigentümer, wie die DDL im Betrieb.

const URL = process.env['TEST_PG_URL'];
const APPS = resolve(import.meta.dirname, '../../../..');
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

const { gleicheBestandteileAb, leseWerkBuendel, ABGLEICH_NUTZER } =
  await import('../services/werk-abgleich.js');
const { setzeBestandteileFuerTest } = await import('../services/bestandteile.js');
const { exportApp, importApp } = await import('../services/app-transfer.js');

const SCHLUESSEL = { CORE_ADMIN_KEY: 'admin-schluessel', CORE_API_KEY: 'act-as-schluessel' };
const CORE = 'http://core-backend:8000';

type Roh = Record<string, unknown>;
type RohSeite = {
  slug: string;
  parentSlug?: string | null;
  sortOrder?: number | undefined;
  meta: Roh;
  elements: unknown[];
  layouts?: Roh;
};
type RohAktion = { name: string; description?: string | null; config: Roh };

/** An export without what must differ per app; lists without order sorted by name. */
function vergleichbar(b: AppBundle): unknown {
  const nachName = <T extends { name: string }>(xs: T[] | undefined) =>
    [...(xs ?? [])].sort((a, z) => a.name.localeCompare(z.name));
  const kopie = JSON.parse(JSON.stringify(b)) as AppBundle & Roh;
  delete kopie['exportedAt'];
  const application: Roh = { ...kopie.application };
  delete application['slug'];
  delete application['dbSchema'];
  return {
    ...kopie,
    application,
    actions: nachName(kopie.actions),
    reports: nachName(kopie.reports),
    connectors: nachName(kopie.connectors),
    httpConnectors: nachName(kopie.httpConnectors),
    fragments: nachName(kopie.fragments as { name: string }[]),
    jsFunctions: nachName(kopie.jsFunctions as { name: string }[]),
    stylesheets: nachName(kopie.stylesheets),
    pages: [...kopie.pages].sort((a, z) => a.slug.localeCompare(z.slug)),
  };
}

describe.skipIf(!URL)('Heben ohne Verlust (Postgres)', () => {
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  let verzeichnis = '';
  const lauf = (software: string) =>
    gleicheBestandteileAb({ verzeichnis, coreUrl: CORE, schluessel: SCHLUESSEL, software });
  const appVon = async (key: string) =>
    (await sql('SELECT id FROM app.application WHERE system_key = $1', [key])).rows[0].id as number;
  const zahl = async (text: string, params: unknown[]) =>
    Number((await sql(text, params)).rows[0].n);
  const original = (datei: string) =>
    JSON.parse(readFileSync(resolve(APPS, 'bundles', datei), 'utf8')) as Roh;
  const schreibe = (datei: string, b: Roh) =>
    writeFileSync(join(verzeichnis, datei), JSON.stringify(b));
  const echtZurueck = (datei: string) =>
    copyFileSync(resolve(APPS, 'bundles', datei), join(verzeichnis, datei));
  const seiten = (b: Roh) => b['pages'] as RohSeite[];
  const aktionen = (b: Roh) => b['actions'] as RohAktion[];
  /** ID per name (actions) or shortcut (pages) of an app. */
  const kennungen = async (tabelle: string, spalte: string, appId: number) =>
    Object.fromEntries(
      (await sql(`SELECT ${spalte} AS k, id FROM ${tabelle} WHERE app_id = $1`, [appId])).rows.map(
        (r) => [r.k as string, r.id as number]
      )
    );

  const CC = 'core-console/core-console.json';
  const WI = 'wissen/wissen.json';

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 12 });
    const da = await halter.db.query("SELECT to_regclass('app.bestandteil_abgleich') AS t");
    if (!da.rows[0]?.t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: APPS,
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    verzeichnis = mkdtempSync(join(tmpdir(), 'heben-'));
    for (const datei of [CC, WI]) {
      mkdirSync(join(verzeichnis, datei.split('/')[0]!), { recursive: true });
      echtZurueck(datei);
    }
    setzeBestandteileFuerTest([]);
  });

  afterAll(async () => {
    setzeBestandteileFuerTest(null);
    rmSync(verzeichnis, { recursive: true, force: true });
    await halter.db?.end();
  });

  it('Heben an Ort und Stelle: Kennungen, Läufe, Fassungen, Vorlagen und Betriebsfelder bleiben', async () => {
    // ── State t1: the real bundle plus a report, an action and two pages that leave later.
    const t1 = original(CC);
    const [geaendert, abgeschaltet] = aktionen(t1)
      .slice(0, 2)
      .map((a) => a.name) as [string, string];
    aktionen(t1).push({
      name: 'nur_im_alten_buendel',
      description: 'geht beim Heben',
      config: { steps: [] },
    });
    t1['reports'] = [
      { name: 'Monatsbericht', description: 'alt', config: { blocks: [], page: { size: 'A4' } } },
    ];
    t1['stylesheets'] = [{ name: 'akzent', source: '.hinweis { color: red; }' }];
    const vorlage = seiten(t1)[0]!;
    seiten(t1).push(
      { ...vorlage, slug: 'alt-eltern', parentSlug: null, sortOrder: 900 },
      { ...vorlage, slug: 'alt-kind', parentSlug: 'alt-eltern', sortOrder: 901 }
    );
    schreibe(CC, t1);
    expect((await lauf('t1'))[0]).toMatchObject({ aktion: 'angelegt' });
    const konsole = await appVon('core-verwaltung');

    const aktionenVorher = await kennungen('app.application_action', 'name', konsole);
    const seitenVorher = await kennungen('app.application_page', 'slug', konsole);
    const idGeaendert = aktionenVorher[geaendert]!;
    const idAbgeschaltet = aktionenVorher[abgeschaltet]!;
    const seiteId = seitenVorher[vorlage.slug]!;
    const berichtId = (
      await sql(
        "SELECT id FROM app.application_report WHERE app_id = $1 AND name = 'Monatsbericht'",
        [konsole]
      )
    ).rows[0].id as number;

    // ── What depends on it in operation.
    const lauf1 = (
      await sql(
        `INSERT INTO app.application_action_run (action_id, app_id, status, started_by)
         VALUES ($1, $2, 'success', 'anna') RETURNING id`,
        [idGeaendert, konsole]
      )
    ).rows[0].id as number;
    await sql(
      `INSERT INTO app.application_action_run_step (run_id, step_index, step_type, status)
       VALUES ($1, 0, 'http_request', 'success')`,
      [lauf1]
    );
    await sql(
      `INSERT INTO app.application_action_version (action_id, version, snapshot, created_by, comment)
       VALUES ($1, 1, '{"name":"vorher"}', 'admin', 'von Hand')`,
      [idGeaendert]
    );
    await sql(
      `INSERT INTO app.aktion_vorlage (app_id, action_id, aktion_name, vorgelegt_von)
       VALUES ($1, $2, $3, 'agent:test')`,
      [konsole, idAbgeschaltet, abgeschaltet]
    );
    await sql(
      `INSERT INTO app.application_page_version (page_id, version, snapshot, created_by)
       VALUES ($1, 1, '{}', 'admin')`,
      [seiteId]
    );
    await sql(
      `INSERT INTO app.application_report_version (report_id, version, snapshot, created_by)
       VALUES ($1, 1, '{}', 'admin')`,
      [berichtId]
    );
    await sql('UPDATE app.application_action SET is_active = false WHERE id = $1', [
      idAbgeschaltet,
    ]);
    await sql(
      `UPDATE app.application_action
          SET webhook_token_hash = 'hash-des-betreibers', verantwortlich = 'chefin',
              agent_stand = '{"stand":"geprueft"}', eingeschaltet = '{"von":"chefin"}'
        WHERE id = $1`,
      [idGeaendert]
    );
    await sql(
      `UPDATE app.application_stylesheet SET is_active = true WHERE app_id = $1 AND name = 'akzent'`,
      [konsole]
    );
    const workflow = (
      await sql(
        `INSERT INTO app.workflow (name, config, created_by)
         VALUES ('nutzt die Konsole', $1, 'admin') RETURNING id`,
        [
          JSON.stringify({
            steps: [{ type: 'invoke_action', targetAppId: konsole, actionId: idGeaendert }],
          }),
        ]
      )
    ).rows[0].id as number;
    const betrieb = (id: number) =>
      sql(
        `SELECT is_active, webhook_token_hash, verantwortlich, agent_stand, eingeschaltet, created_by
           FROM app.application_action WHERE id = $1`,
        [id]
      ).then((r) => r.rows[0] as Roh);
    const betriebVorher = [await betrieb(idGeaendert), await betrieb(idAbgeschaltet)];

    // ── State t2: one action changed, the report changed, one action and two pages removed,
    // one page with a new title and a new order.
    const t2 = original(CC);
    aktionen(t2).find((a) => a.name === geaendert)!.description = 'Neu in t2';
    t2['reports'] = [
      { name: 'Monatsbericht', description: 'neu', config: { blocks: [], page: { size: 'A5' } } },
    ];
    t2['stylesheets'] = [{ name: 'akzent', source: '.hinweis { color: blue; }' }];
    const seiteT2 = seiten(t2).find((s) => s.slug === vorlage.slug)!;
    seiteT2.meta = { ...seiteT2.meta, title: 'Neu in t2' };
    seiteT2.sortOrder = 77;
    schreibe(CC, t2);

    const [ergebnis] = await lauf('t2');
    expect(ergebnis).toMatchObject({ aktion: 'gehoben', appId: konsole });

    // IDs stay for everything that both states know.
    const aktionenNachher = await kennungen('app.application_action', 'name', konsole);
    const seitenNachher = await kennungen('app.application_page', 'slug', konsole);
    const aktionenErwartet = { ...aktionenVorher };
    delete aktionenErwartet['nur_im_alten_buendel'];
    expect(aktionenNachher).toEqual(aktionenErwartet);
    const seitenErwartet = { ...seitenVorher };
    delete seitenErwartet['alt-eltern'];
    delete seitenErwartet['alt-kind'];
    expect(seitenNachher).toEqual(seitenErwartet);
    expect(
      (await sql('SELECT id FROM app.application_report WHERE app_id = $1', [konsole])).rows
    ).toEqual([{ id: berichtId }]);

    // What depended on it is still there.
    expect(
      await zahl('SELECT count(*) AS n FROM app.application_action_run WHERE action_id = $1', [
        idGeaendert,
      ])
    ).toBe(1);
    expect(
      await zahl('SELECT count(*) AS n FROM app.application_action_run_step WHERE run_id = $1', [
        lauf1,
      ])
    ).toBe(1);
    expect(
      await zahl(
        "SELECT count(*) AS n FROM app.aktion_vorlage WHERE action_id = $1 AND stand = 'wartet'",
        [idAbgeschaltet]
      )
    ).toBe(1);
    expect(
      await zahl('SELECT count(*) AS n FROM app.application_page_version WHERE page_id = $1', [
        seiteId,
      ])
    ).toBe(1);
    // Operating fields unchanged — including `created_by`.
    expect([await betrieb(idGeaendert), await betrieb(idAbgeschaltet)]).toEqual(betriebVorher);
    expect(betriebVorher[1]!['is_active']).toBe(false);
    expect(betriebVorher[0]!['webhook_token_hash']).toBe('hash-des-betreibers');
    // The workflow still points to an action of this app.
    const verweis = await sql(
      `SELECT a.name FROM app.workflow w,
              jsonb_array_elements(w.config -> 'steps') s
         JOIN app.application_action a ON a.id = (s ->> 'actionId')::int
                                      AND a.app_id = (s ->> 'targetAppId')::int
        WHERE w.id = $1`,
      [workflow]
    );
    expect(verweis.rows).toEqual([{ name: geaendert }]);

    // New version only on the changed action and the changed report — with the bundle state.
    const fassungen = await sql(
      `SELECT version, comment, created_by, snapshot ->> 'description' AS beschreibung
         FROM app.application_action_version WHERE action_id = $1 ORDER BY version`,
      [idGeaendert]
    );
    expect(fassungen.rows).toEqual([
      { version: 1, comment: 'von Hand', created_by: 'admin', beschreibung: null },
      {
        version: 2,
        comment: 'Auslieferung t2',
        created_by: ABGLEICH_NUTZER,
        beschreibung: 'Neu in t2',
      },
    ]);
    expect(
      await zahl(
        'SELECT count(*) AS n FROM app.application_action_version WHERE action_id = ANY($1)',
        [Object.values(aktionenErwartet).filter((id) => id !== idGeaendert)]
      )
    ).toBe(0);
    const berichtFassungen = await sql(
      `SELECT version, comment, snapshot -> 'config' -> 'page' ->> 'size' AS format
         FROM app.application_report_version WHERE report_id = $1 ORDER BY version`,
      [berichtId]
    );
    expect(berichtFassungen.rows).toEqual([
      { version: 1, comment: null, format: null },
      { version: 2, comment: 'Auslieferung t2', format: 'A5' },
    ]);

    // The content arrived: description, page titles and order, stylesheet (release stays).
    expect(
      (await sql('SELECT description FROM app.application_action WHERE id = $1', [idGeaendert]))
        .rows[0].description
    ).toBe('Neu in t2');
    expect(
      (await sql('SELECT meta, sort_order FROM app.application_page WHERE id = $1', [seiteId]))
        .rows[0]
    ).toMatchObject({ meta: { title: 'Neu in t2' }, sort_order: 77 });
    expect(
      (
        await sql('SELECT source, is_active FROM app.application_stylesheet WHERE app_id = $1', [
          konsole,
        ])
      ).rows
    ).toEqual([{ source: '.hinweis { color: blue; }', is_active: true }]);

    // What went is named; the elements are new (as with replacing), the page is not.
    expect(ergebnis!.erhalten).toEqual({
      layouts: { erhalten: 0, verloren: 0 },
      rechte: { erhalten: 0, verloren: [] },
      variablen: [],
      geloescht: {
        seiten: ['alt-eltern', 'alt-kind'],
        aktionen: ['nur_im_alten_buendel'],
        berichte: [],
        variablen: [],
        fragmente: [],
        connectoren: [],
        httpConnectoren: [],
        stylesheets: [],
        rechenvorschriften: [],
      },
      neueFassungen: { aktionen: [geaendert], berichte: ['Monatsbericht'] },
    });
    const protokoll = await sql(
      `SELECT after -> 'erhalten' -> 'geloescht' -> 'aktionen' AS aktionen FROM app.audit_log
        WHERE object_type = 'bestandteil' AND action = 'update' ORDER BY id DESC LIMIT 1`
    );
    expect(protokoll.rows[0].aktionen).toEqual(['nur_im_alten_buendel']);
  });

  /** Export of the lifted app against the export of a fresh import of the same bundle. */
  const gleichwertig = async (def: (typeof BESTANDTEILE)[number], stand: string) => {
    const gehoben = await appVon(def.schluessel);
    const { bundle } = await leseWerkBuendel(def, verzeichnis, CORE);
    const frisch = await importApp(bundle, {
      slug: `frisch-${stand}-${def.werkKuerzel}`,
      username: ABGLEICH_NUTZER,
      origin: 'factory',
      eigentuemer: false,
    });
    const [nachHeben, nachImport] = [
      vergleichbar(await exportApp(gehoben)),
      vergleichbar(await exportApp(frisch.appId)),
    ];
    expect(nachHeben, `${def.schluessel} (${stand})`).toEqual(nachImport);
  };

  it('Gleichwertigkeit: Export nach dem Heben = Export nach frischem Import — beide echten Bündel', async () => {
    // Knowledge from a differing state: action changed and one missing, one additional, one
    // subpage missing, one hangs elsewhere, two pages swap places, variables differ.
    const abweichend = original(WI);
    const wSeiten = seiten(abweichend);
    const kinder = wSeiten.filter((s) => s.parentSlug);
    const fehlend = kinder[0]!;
    const umgehaengt = kinder[1]!;
    abweichend['pages'] = wSeiten.filter((s) => s.slug !== fehlend.slug);
    umgehaengt.parentSlug = null;
    const [a, b] = wSeiten.filter((s) => !s.parentSlug);
    [a!.sortOrder, b!.sortOrder] = [b!.sortOrder, a!.sortOrder];
    const wAktionen = aktionen(abweichend);
    wAktionen[0]!.description = 'alter Text';
    wAktionen.splice(1, 1);
    wAktionen.push({ name: 'veraltet', description: null, config: { steps: [] } });
    const vars = abweichend['variables'] as Array<{ key: string; value: string }>;
    vars.reverse();
    vars.push({ key: 'VERALTET', value: 'x' });
    schreibe(WI, abweichend);
    expect((await lauf('g1'))[1]).toMatchObject({ aktion: 'gehoben' });
    // Even the differing state must arrive like a fresh import: order, parents ("without"
    // included) and variable slots come from the bundle, not from the existing data.
    await gleichwertig(BESTANDTEILE.find((d) => d.schluessel === 'wissen')!, 'g1');

    // Now both real bundles: The console comes from state t2 of the first test.
    echtZurueck(CC);
    echtZurueck(WI);
    const ergebnisse = await lauf('g2');
    expect(ergebnisse.map((e) => [e.aktion, e.fehler])).toEqual([
      ['gehoben', undefined],
      ['gehoben', undefined],
    ]);
    expect(ergebnisse[0]!.erhalten!.geloescht).toMatchObject({
      berichte: ['Monatsbericht'],
      stylesheets: ['akzent'],
    });
    expect(ergebnisse[1]!.erhalten!.geloescht).toMatchObject({
      aktionen: ['veraltet'],
      variablen: ['VERALTET'],
    });

    for (const def of BESTANDTEILE) await gleichwertig(def, 'g2');
  });
});

import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * **Restoring repairs** ("Zurückholen"; ADR 0458) against a real, fully migrated Postgres — a
 * mocked pool knows neither unique indexes nor aborted transactions, and those were exactly the
 * bug.
 *
 * - **N8:** Replacing (`replaceAppFromBundle` without `inPlace`) did not delete stylesheets and
 *   recreated them — on an app with a stylesheet the `INSERT` violated the unique name, a
 *   `try/catch` swallowed the error, and the transaction was aborted afterwards ("current
 *   transaction is aborted"). Every version rollback of an app with a stylesheet failed. Now: the
 *   stylesheet is reconciled via its name (ID and versions stay); the approval applies to a
 *   source — it stays with the same source and expires when restoring changes the source, named in
 *   the report.
 * - **N9:** "Reset page to factory state" ("Seite auf Werkszustand zurücksetzen") wrote the element
 *   configuration from the bundle untranslated into the database: buttons carried `_actionName`
 *   instead of `actionId`, data sources `_connectorName` instead of `connectionId`, the PDF preview
 *   `_reportName` instead of `reportId`. The button triggered nothing, and the trigger check
 *   (ADR 0253) found the action on no page. Now import and factory state share one function
 *   (`schreibeSeiteninhalt`). A deleted page was not brought back by the factory state at all
 *   (`INSERT … created_by` into a table without this column).
 * - **Same class as N8:** `logAudit` swallows write errors — in a caller's transaction a failed
 *   entry aborted the transaction, and the `COMMIT` afterwards silently became a ROLLBACK in
 *   Postgres: the logged operation was gone, without an error. Now with SAVEPOINT.
 *
 * Runs only with `TEST_PG_URL` (owner role of a throwaway DB, name with `test`/`wegwerf`).
 */
// pg-tests: rolle=app_owner — `scripts/pg-tests.mjs` verbindet als Eigentümer, wie die DDL im Betrieb.

const URL = process.env['TEST_PG_URL'];
process.env['SECRETS_KEY'] ??= 'wegwerf-schluessel-fuer-den-zurueckholen-test-0123456789';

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

const { importApp, exportApp } = await import('../services/app-transfer.js');
const { createAppVersion, restoreAppVersion } = await import('../services/app-versioning.js');
const { captureFactoryState, resetPagesToFactory } = await import('../services/factory-state.js');
const { saveStylesheet, setStylesheetActive } = await import('../services/stylesheet-service.js');
const { seitenAktionen } = await import('../services/actions/seiten-aktionen.js');
const { logAudit, auditWriteFailures } = await import('../services/audit-service.js');

const ROT = '.hinweis { color: red; }';
const BLAU = '.hinweis { color: blue; }';

/** A small bundle with everything an element configuration can carry by name. */
function buendel(slug: string): AppBundle {
  const raster = (n: number) => ({
    version: 3,
    gridCols: 12,
    rowHeight: 60,
    gap: 8,
    items: Array.from({ length: n }, (_, i) => ({ elementId: i, x: 0, y: i * 2, w: 12, h: 2 })),
  });
  return {
    morfiraExport: 1,
    exportedAt: '2026-11-15T00:00:00.000Z',
    application: { slug, name: `Zurückholen ${slug}`, meta: {} },
    connectors: [
      {
        name: 'lager',
        type: 'postgres',
        config: { host: 'db.example.invalid', port: 5432, database: 'lager', user: 'leser' },
        secret_ref: null,
      },
    ],
    httpConnectors: [],
    stylesheets: [{ name: 'haus', description: null, source: ROT }],
    reports: [
      {
        name: 'Lieferschein',
        description: null,
        config: { blocks: [], page: { size: 'A4' } },
      },
    ],
    actions: [
      { name: 'sag_hallo', description: 'Knopf', config: { steps: [] } },
      { name: 'zeile_pruefen', description: 'Zeilenaktion', config: { steps: [] } },
    ],
    variables: [],
    pages: [
      {
        slug: 'start',
        parentSlug: null,
        meta: { title: 'Start' },
        sortOrder: 0,
        elements: [
          {
            element_type: 'button',
            ref_name: 'knopf',
            config: { label: 'Hallo', action: { _actionName: 'sag_hallo' } },
            data_source: null,
            sort_order: 0,
          },
          {
            element_type: 'table',
            ref_name: 'liste',
            config: {
              title: 'Liste',
              options: { rowActions: [{ label: 'Prüfen', _actionName: 'zeile_pruefen' }] },
            },
            data_source: { type: 'sql', _connectorName: 'lager', query: 'SELECT 1 AS eins' },
            sort_order: 1,
          },
          {
            element_type: 'pdf-preview',
            ref_name: 'pdf',
            config: { _reportName: 'Lieferschein' },
            data_source: null,
            sort_order: 2,
          },
        ],
        layouts: { desktop: raster(3) },
        uiRules: [],
      },
      {
        slug: 'zweit',
        parentSlug: null,
        meta: { title: 'Zweite' },
        sortOrder: 1,
        elements: [
          {
            element_type: 'button',
            ref_name: 'nochmal',
            config: { label: 'Nochmal', action: { _actionName: 'sag_hallo' } },
            data_source: null,
            sort_order: 0,
          },
        ],
        layouts: { desktop: raster(1) },
        uiRules: [],
      },
    ],
  } as unknown as AppBundle;
}

describe.skipIf(!URL)('Zurückholen repariert (Postgres)', () => {
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);

  beforeAll(() => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 8 });
  });

  afterAll(async () => {
    await halter.db?.end();
  });

  const stylesheet = async (appId: number) =>
    (
      await sql(
        `SELECT id, source, is_active,
                (SELECT count(*)::int FROM app.application_stylesheet_version v WHERE v.stylesheet_id = s.id) AS fassungen
           FROM app.application_stylesheet s WHERE app_id = $1 AND name = 'haus'`,
        [appId]
      )
    ).rows[0] as { id: number; source: string; is_active: boolean; fassungen: number };
  const versionId = async (appId: number, version: number) =>
    (
      await sql('SELECT id FROM app.application_version WHERE app_id = $1 AND version = $2', [
        appId,
        version,
      ])
    ).rows[0].id as number;

  it('N8: eine Fassung einer App mit Stylesheet zurückholen gelingt — Quelle wie damals, Kennung bleibt', async () => {
    const { appId } = await importApp(buendel('zurueck-css'), { username: 'tester' });
    const vorher = await stylesheet(appId);
    expect(vorher).toMatchObject({ source: ROT, is_active: false });
    await setStylesheetActive(vorher.id, true, 'tester');

    // Version 1 holds RED; then a super admin changes the source to BLUE (stays approved).
    const v1 = await createAppVersion(appId, 'rot', null, 'tester');
    await saveStylesheet({ id: vorher.id, appId, name: 'haus', source: BLAU }, 'tester');
    const blau = await stylesheet(appId);
    expect(blau).toMatchObject({ id: vorher.id, source: BLAU, is_active: true });

    // ── Restoring version 1: did not work until ADR 0458 ("current transaction is aborted").
    const erg = await restoreAppVersion(appId, await versionId(appId, v1.version), 'tester');
    expect(erg.restoredFrom).toBe(v1.version);
    const nachher = await stylesheet(appId);
    // Source as in the version, same ID — and with it its versions (one more: the restore).
    expect(nachher.id).toBe(vorher.id);
    expect(nachher.source).toBe(ROT);
    expect(nachher.fassungen).toBe(blau.fassungen + 1);
    // The approval applied to BLUE; a super admin re-arms RED (ADR 0095) — named.
    expect(nachher.is_active).toBe(false);
    expect(erg.erhalten.stylesheetsAusgeschaltet).toEqual(['haus']);

    // ── Same source: the approval stays, nothing is named, no new version.
    await setStylesheetActive(vorher.id, true, 'tester');
    const v2 = await createAppVersion(appId, 'rot, scharf', null, 'tester');
    const erg2 = await restoreAppVersion(appId, await versionId(appId, v2.version), 'tester');
    const zweimal = await stylesheet(appId);
    expect(zweimal).toMatchObject({ id: vorher.id, source: ROT, is_active: true });
    expect(zweimal.fassungen).toBe(nachher.fassungen);
    expect(erg2.erhalten.stylesheetsAusgeschaltet).toBeUndefined();
  });

  it('N8: der ganze Werkszustand einer App mit Stylesheet lässt sich zurückholen', async () => {
    const { appId } = await importApp(buendel('zurueck-werk-app'), { username: 'tester' });
    const { versionId: werk } = await captureFactoryState(appId, 'tester');
    await sql("UPDATE app.application_action SET description = 'verändert' WHERE app_id = $1", [
      appId,
    ]);
    // The same path as "App to factory state" (`POST …/factory/reset` with `scope: 'app'`).
    await restoreAppVersion(appId, werk, 'tester');
    const beschreibungen = (
      await sql('SELECT description FROM app.application_action WHERE app_id = $1 ORDER BY name', [
        appId,
      ])
    ).rows.map((r) => r.description as string);
    expect(beschreibungen).toEqual(['Knopf', 'Zeilenaktion']);
    expect((await stylesheet(appId)).source).toBe(ROT);
  });

  it('N9: Seiten auf Werkszustand zurücksetzen übersetzt Aktionen, Connectoren und Berichte in Kennungen', async () => {
    const { appId } = await importApp(buendel('zurueck-seite'), { username: 'tester' });
    await captureFactoryState(appId, 'tester');
    const seitenVorher = (await exportApp(appId)).pages;

    const idVon = async (tabelle: string, name: string) =>
      (await sql(`SELECT id FROM ${tabelle} WHERE app_id = $1 AND name = $2`, [appId, name]))
        .rows[0].id as number;
    const hallo = await idVon('app.application_action', 'sag_hallo');
    const pruefen = await idVon('app.application_action', 'zeile_pruefen');
    const lager = await idVon('app.application_connector', 'lager');
    const lieferschein = await idVon('app.application_report', 'Lieferschein');

    // "Botched": the start page's elements are gone, the second page entirely.
    await sql(
      "DELETE FROM app.application_page_element WHERE page_id = (SELECT id FROM app.application_page WHERE app_id = $1 AND slug = 'start')",
      [appId]
    );
    await sql("DELETE FROM app.application_page WHERE app_id = $1 AND slug = 'zweit'", [appId]);
    expect((await seitenAktionen(appId, 'alle')).has(hallo)).toBe(false);

    expect(await resetPagesToFactory(appId, ['start', 'zweit'])).toEqual({
      reset: ['start', 'zweit'],
      missing: [],
    });

    const elemente = Object.fromEntries(
      (
        await sql(
          `SELECT e.ref_name, e.config, e.data_source FROM app.application_page_element e
             JOIN app.application_page p ON p.id = e.page_id WHERE p.app_id = $1`,
          [appId]
        )
      ).rows.map((r) => [r.ref_name as string, r as { config: Record<string, unknown> } & Roh])
    );
    // No more names in the database — only IDs of this app.
    expect(JSON.stringify(elemente)).not.toMatch(/_actionName|_connectorName|_reportName/);
    expect(elemente['knopf']!.config['action']).toMatchObject({ actionId: hallo });
    expect(elemente['nochmal']!.config['action']).toMatchObject({ actionId: hallo });
    expect(
      (elemente['liste']!.config['options'] as { rowActions: Roh[] }).rowActions[0]
    ).toMatchObject({ actionId: pruefen });
    expect(elemente['liste']!['data_source']).toMatchObject({ connectionId: lager });
    expect(elemente['pdf']!.config).toMatchObject({ reportId: lieferschein });

    // The trigger check (ADR 0253) finds both actions again on a page.
    const angeboten = await seitenAktionen(appId, 'alle');
    expect(angeboten.has(hallo)).toBe(true);
    expect(angeboten.has(pruefen)).toBe(true);

    // And the pages are again exactly those of the factory state.
    expect((await exportApp(appId)).pages).toEqual(seitenVorher);
  });

  it('Audit in einer Transaktion: ein gescheiterter Eintrag kippt die Operation nicht still', async () => {
    const { appId } = await importApp(buendel('zurueck-audit'), { username: 'tester' });
    const fehlerVorher = auditWriteFailures();
    const client = await halter.db!.connect();
    try {
      await client.query('BEGIN');
      await client.query(
        "INSERT INTO app.application_variable (app_id, key, value) VALUES ($1, 'geschrieben', 'ja')",
        [appId]
      );
      // `jsonb` does not accept `\u0000` — the INSERT into the log fails for sure.
      await logAudit(client, {
        appId,
        username: 'tester',
        action: 'create',
        objectType: 'application_variable',
        after: { kaputt: '\u0000' },
      });
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    expect(auditWriteFailures()).toBe(fehlerVorher + 1);
    const da = await sql(
      "SELECT value FROM app.application_variable WHERE app_id = $1 AND key = 'geschrieben'",
      [appId]
    );
    expect(da.rows).toEqual([{ value: 'ja' }]);

    // A client without a transaction keeps writing (no SAVEPOINT possible, none needed).
    const ohne = await halter.db!.connect();
    try {
      await logAudit(ohne, {
        appId,
        username: 'tester',
        action: 'create',
        objectType: 'probe_ohne_transaktion',
      });
    } finally {
      ohne.release();
    }
    expect(auditWriteFailures()).toBe(fehlerVorher + 1);
    const eintraege = await sql(
      "SELECT count(*)::int AS n FROM app.audit_log WHERE app_id = $1 AND object_type = 'probe_ohne_transaktion'",
      [appId]
    );
    expect(eintraege.rows[0].n).toBe(1);
  });
});

type Roh = Record<string, unknown>;

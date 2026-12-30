import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { strToU8, zipSync } from 'fflate';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { appBundleSchema, templateShareSchema, type AppBundle } from '@morfira/zod-schemas';

/**
 * **Business rules travel along** (ADR 0499, follow-up App look F1) — against a real, fully migrated
 * Postgres, for each way a bundle gets into an app.
 *
 * Rules on the record (`rules`, ADR 0405), status chains (`transitions`) and “append only”
 * (`appendOnly`, ADR 0406) and rules across several rows (`groupRules`, ADR 0412) were written by the
 * export — the transfer schema did not know them, and Zod silently stripped them on reading: file,
 * package and template import created the tables without rules, `from-bundle` stored the version
 * without them. Returning to an **own** version (backup, factory state) did read the snapshot raw, but
 * did not pass the rules on to the DDL service (`bundleSchemas`): the database kept today's state,
 * `meta` got the version's — the UI showed rules that no longer checked anything, or concealed ones
 * that still did.
 *
 * So each way is checked twice: what `meta` says **and** what the database enforces (CHECK and
 * trigger on the table) — both must match the state of the source.
 *
 * Runs only with `TEST_PG_URL` (owner role of a throwaway DB, name with `test`/`wegwerf`).
 */
// pg-tests: rolle=app_owner — `scripts/pg-tests.mjs` verbindet als Eigentümer, wie die DDL im Betrieb.

const URL = process.env['TEST_PG_URL'];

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

const { importApp, exportApp, buendelFuerAussen } = await import('../services/app-transfer.js');
const { importAppPackage } = await import('../services/app-package.js');
const { createAppVersion, createAppVersionFromSnapshot, restoreAppVersion } =
  await import('../services/app-versioning.js');
const { captureFactoryState } = await import('../services/factory-state.js');
const { buildTemplateShare } = await import('../services/template-share.js');
const { applyCollectionSchema } = await import('../services/records/ddl.js');

const actor = { username: 'tester', via: 'admin' as const };

const MESSUNGEN_FELDER = [
  { name: 'temperatur', type: 'number' },
  { name: 'massnahme', type: 'text' },
];
const TERMINE_FELDER = [
  { name: 'therapeut', type: 'text' },
  { name: 'beginn', type: 'datetime' },
  { name: 'ende', type: 'datetime' },
  { name: 'status', type: 'select', options: ['offen', 'bestaetigt', 'abgesagt'] },
];
const REGEL = {
  name: 'massnahme_pflicht',
  when: 'temperatur > 7',
  check: 'NICHT(ISTLEER(massnahme))',
  message: 'Über 7 °C braucht es eine Maßnahme.',
};
const KETTE = { status: { '': ['offen'], offen: ['bestaetigt', 'abgesagt'] } };
const ZAEHLREGEL = {
  name: 'therapeut_frei',
  kind: 'no_overlap',
  groupBy: ['therapeut'],
  start: 'beginn',
  end: 'ende',
  when: 'status <> "abgesagt"',
  message: 'Der Therapeut hat zu dieser Zeit schon einen Termin.',
};

/** An app with all four business rules — the way the export writes them. */
function buendel(slug: string): AppBundle {
  return {
    morfiraExport: 1,
    exportedAt: '2026-11-21T00:00:00.000Z',
    application: { slug, name: `Fachregeln ${slug}`, meta: {} },
    recordSchemas: [
      {
        collection: 'messungen',
        fields: MESSUNGEN_FELDER,
        description: 'Eine Zeile je Messung.',
        appendOnly: true,
        rules: [REGEL],
      },
      {
        collection: 'termine',
        fields: TERMINE_FELDER,
        transitions: KETTE,
        groupRules: [ZAEHLREGEL],
      },
    ],
    pages: [{ slug: 'start', parentSlug: null, meta: { title: 'Start' }, elements: [] }],
  } as unknown as AppBundle;
}

/** How the routes read a bundle (`validateBody(appBundleSchema)`, template, package). */
const wieGelesen = (b: unknown): AppBundle => appBundleSchema.parse(JSON.parse(JSON.stringify(b)));

describe.skipIf(!URL)('Fachregeln reisen mit (Postgres)', () => {
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  let dir = '';

  beforeAll(() => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 8 });
    dir = mkdtempSync(join(tmpdir(), 'fachregeln-transfer-'));
  });

  afterAll(async () => {
    rmSync(dir, { recursive: true, force: true });
    await halter.db?.end();
  });

  /**
   * The state of a table: the business rules in `meta` and what the database enforces of them — the
   * CHECK conditions and the app's triggers (name + argument; the argument carries the rule).
   */
  async function stand(appId: number) {
    const schema = (await sql('SELECT db_schema FROM app.application WHERE id = $1', [appId]))
      .rows[0].db_schema as string;
    const out: Record<string, unknown> = {};
    for (const collection of ['messungen', 'termine']) {
      const meta = (
        await sql(
          'SELECT meta FROM app.application_record_schema WHERE app_id = $1 AND collection = $2',
          [appId, collection]
        )
      ).rows[0]?.meta as Record<string, unknown> | undefined;
      const rel = `${schema}.${collection}`;
      const checks = (
        await sql(
          `SELECT pg_get_constraintdef(oid) AS d FROM pg_constraint
            WHERE conrelid = $1::regclass AND contype = 'c' ORDER BY 1`,
          [rel]
        )
      ).rows.map((r) => r.d as string);
      const trigger = (
        await sql(
          `SELECT tgname || ':' || encode(tgargs, 'escape') AS t FROM pg_trigger
            WHERE tgrelid = $1::regclass AND NOT tgisinternal
              AND tgname NOT IN ('morfira_geaendert', 'morfira_protokoll') ORDER BY 1`,
          [rel]
        )
      ).rows.map((r) => r.t as string);
      out[collection] = {
        meta: {
          rules: meta?.['rules'],
          transitions: meta?.['transitions'],
          groupRules: meta?.['groupRules'],
          appendOnly: meta?.['appendOnly'],
        },
        checks,
        trigger,
      };
    }
    return out;
  }

  /** Explicitly removes all business rules from an app — the “later” state after a version. */
  async function regelnWeg(appId: number) {
    await applyCollectionSchema(
      appId,
      'messungen',
      { fields: MESSUNGEN_FELDER, rules: [], appendOnly: false } as never,
      { actor }
    );
    await applyCollectionSchema(
      appId,
      'termine',
      { fields: TERMINE_FELDER, transitions: {}, groupRules: [] } as never,
      { actor }
    );
  }

  const versionsZeile = async (appId: number, version: number) =>
    (
      await sql('SELECT id FROM app.application_version WHERE app_id = $1 AND version = $2', [
        appId,
        version,
      ])
    ).rows[0].id as number;

  let quelle = 0;
  let soll: Record<string, unknown> = {};

  it('die Quelle trägt alle vier Fachregeln in meta und in der Datenbank', async () => {
    quelle = (await importApp(buendel('fr-quelle'), { username: 'tester' })).appId;
    soll = await stand(quelle);
    const m = soll['messungen'] as { meta: Record<string, unknown>; checks: string[] };
    const t = soll['termine'] as { meta: Record<string, unknown>; trigger: string[] };
    expect(m.meta).toMatchObject({ rules: [REGEL], appendOnly: true });
    expect(m.checks.length).toBeGreaterThan(0);
    expect(t.meta).toMatchObject({ transitions: KETTE, groupRules: [ZAEHLREGEL] });
    expect(t.trigger.some((x) => x.startsWith('morfira_ablauf:'))).toBe(true);
    // The export writes them (that was never the gap).
    const exp = await exportApp(quelle);
    expect(exp.recordSchemas?.find((s) => s.collection === 'messungen')).toMatchObject({
      rules: [REGEL],
      appendOnly: true,
    });
  });

  it('Datei-Import (`POST /apps/import`): das gelesene Bündel behält die Regeln', async () => {
    const gelesen = wieGelesen(buendelFuerAussen(await exportApp(quelle)));
    const { appId } = await importApp(gelesen, { slug: 'fr-datei', username: 'tester' });
    expect(await stand(appId)).toEqual(soll);
  });

  it('Paket-Import (ZIP): ebenso', async () => {
    const datei = join(dir, 'paket.zip');
    writeFileSync(
      datei,
      zipSync({
        'manifest.json': strToU8(
          JSON.stringify({
            format: 'morfira-app-package',
            version: 1,
            exportedAt: '2026-11-21T00:00:00Z',
            app: { slug: 'fr-quelle', name: 'Fachregeln' },
            tables: [],
          })
        ),
        'bundle.json': strToU8(JSON.stringify(buendelFuerAussen(await exportApp(quelle)))),
      })
    );
    const { appId } = await importAppPackage(datei, {
      slug: 'fr-paket',
      username: 'tester',
      origin: 'file',
    });
    expect(await stand(appId)).toEqual(soll);
  });

  it('Vorlage: speichern, als Datei teilen, einlesen und anlegen — die Regeln bleiben', async () => {
    // “Save as template” stores the export raw; sharing and creating read it through the schema.
    const abgelegt = buendelFuerAussen(await exportApp(quelle));
    const geteilt = templateShareSchema.parse(
      JSON.parse(
        JSON.stringify(
          buildTemplateShare(
            { name: 'FR', description: null, category: 'x' },
            wieGelesen(abgelegt),
            'v0.9.0'
          )
        )
      )
    );
    const { appId } = await importApp(wieGelesen(geteilt.bundle), {
      slug: 'fr-vorlage',
      username: 'tester',
    });
    expect(await stand(appId)).toEqual(soll);
  });

  it('from-bundle + Zurückholen: die abgelegte Fassung bringt die Regeln zurück', async () => {
    const { appId } = await importApp(buendel('fr-fremd'), { username: 'tester' });
    await regelnWeg(appId);
    const ohne = await stand(appId);
    expect(ohne).not.toEqual(soll);
    const gelesen = wieGelesen(buendelFuerAussen(await exportApp(quelle)));
    const v = await createAppVersionFromSnapshot(
      appId,
      gelesen,
      'eingespielt',
      null,
      'tester',
      'fremd'
    );
    await restoreAppVersion(appId, await versionsZeile(appId, v.version), 'tester');
    expect(await stand(appId)).toEqual(soll);
  });

  it('eigene Fassung zurückholen: meta und Datenbank zeigen wieder den Stand der Fassung', async () => {
    const { appId } = await importApp(buendel('fr-eigen'), { username: 'tester' });
    const v = await createAppVersion(appId, 'mit Regeln', null, 'tester');
    await regelnWeg(appId);
    await restoreAppVersion(appId, await versionsZeile(appId, v.version), 'tester');
    expect(await stand(appId)).toEqual(soll);
    // And it takes effect: above 7 °C without a measure, the database rejects it.
    const schema = (await sql('SELECT db_schema FROM app.application WHERE id = $1', [appId]))
      .rows[0].db_schema as string;
    await expect(
      sql(`INSERT INTO ${schema}.messungen (record_key, temperatur) VALUES ('m1', 9)`)
    ).rejects.toThrow();
  });

  it('Werkszustand (ADR 0066): „App auf Werkszustand“ bringt die Regeln zurück', async () => {
    const { appId } = await importApp(buendel('fr-werk'), { username: 'tester' });
    const { versionId } = await captureFactoryState(appId, 'tester');
    await regelnWeg(appId);
    await restoreAppVersion(appId, versionId, 'tester');
    expect(await stand(appId)).toEqual(soll);
  });

  it('eine Fassung ohne Regeln (älter als die Regeln) lässt die heutigen stehen — meta sagt dasselbe wie die Datenbank', async () => {
    const { appId } = await importApp(buendel('fr-alt'), { username: 'tester' });
    await regelnWeg(appId);
    const v = await createAppVersion(appId, 'ohne Regeln', null, 'tester');
    // Rules added (as in the bundle), then the old version back.
    await applyCollectionSchema(
      appId,
      'messungen',
      { fields: MESSUNGEN_FELDER, rules: [REGEL], appendOnly: true } as never,
      { actor }
    );
    await applyCollectionSchema(
      appId,
      'termine',
      { fields: TERMINE_FELDER, transitions: KETTE, groupRules: [ZAEHLREGEL] } as never,
      { actor }
    );
    await restoreAppVersion(appId, await versionsZeile(appId, v.version), 'tester');
    // “Only removed explicitly” (ADR 0405/0406): the version names no rules, they
    // stay — and `meta` no longer conceals them.
    expect(await stand(appId)).toEqual(soll);
  });
});

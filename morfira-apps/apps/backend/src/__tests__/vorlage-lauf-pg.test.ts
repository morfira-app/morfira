import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * Approve together (ADR 0569) — against a **real**, fully migrated Postgres: on one proposal of
 * their assistant the person approves all identical waiting proposals of the same run. Each runs
 * individually with its values; what does not come along is whatever read more third-party text
 * when proposed than the proposal on which they approve.
 */

const URL = process.env['TEST_PG_URL'];

function alsRolle(rolle: string): string {
  const u = new globalThis.URL(URL ?? 'postgres://x@127.0.0.1/x');
  u.searchParams.set('options', `-c role=${rolle}`);
  return u.toString();
}

vi.mock('../services/sse-manager.js', () => ({ sendToUser: vi.fn() }));
const halter: { aktionId: number } = { aktionId: 0 };
vi.mock('../services/assistant/aktionen.js', async (orig) => ({
  ...(await orig<typeof import('../services/assistant/aktionen.js')>()),
  anwenderAktionen: vi.fn(async () => ({
    ausfuehrbar: [
      {
        id: halter.aktionId,
        name: 'Vermerken',
        risk: { level: 'confirm', reasons: [{ kind: 'sql' }] },
        params: [{ key: 'rechnung', label: 'Rechnung', type: 'text', required: true }],
        paramsUsed: ['rechnung'],
      },
    ],
    nurUeberDieSeite: [],
  })),
}));

const SCHEMA = 'h_lauf';
const offen: pg.Pool[] = [];

describe.skipIf(!URL)('Gemeinsam freigeben (Postgres, ADR 0569)', () => {
  let db: pg.Pool;
  const sql = (text: string, values: unknown[] = []) => db.query(text, values);

  beforeAll(() => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL, max: 2 });
  });

  afterAll(async () => {
    await Promise.all(offen.map((p) => p.end().catch(() => undefined)));
    await sql(`DROP SCHEMA IF EXISTS ${SCHEMA} CASCADE`).catch(() => undefined);
    await db?.end();
  });

  it('gibt die gleichen Vorlagen des Laufs einzeln frei — ohne die später befleckte', async () => {
    process.env['DATABASE_URL'] = URL;
    process.env['READ_DATABASE_URL'] = alsRolle('app_reader');
    process.env['DDL_DATABASE_URL'] = alsRolle('app_owner');
    delete process.env['APP_DB_ROLE_SECRET'];
    vi.resetModules();
    await import('../services/actions/steps.js');
    const transfer = await import('../services/app-transfer.js');
    const vorlagen = await import('../services/vorlagen.js');
    const poolMod = await import('../db/pool.js');
    for (const p of [poolMod.pool, poolMod.readPool, poolMod.ddlPool]) offen.push(p);

    const app = await transfer.importApp(
      {
        morfiraExport: 1,
        application: { slug: 'h-lauf', name: 'Lauf', dbSchema: SCHEMA },
        recordSchemas: [
          { collection: 'rechnungen', fields: [{ name: 'bemerkung', type: 'text' }] },
        ],
        actions: [
          {
            name: 'Vermerken',
            config: {
              params: [{ key: 'rechnung', label: 'Rechnung', type: 'text', required: true }],
              nodes: [
                { id: 'start', type: 'start', position: { x: 0, y: 0 } },
                {
                  id: 'w',
                  type: 'write',
                  query: `UPDATE ${SCHEMA}.rechnungen SET bemerkung = 'gemahnt' WHERE record_key = \${params.rechnung}`,
                  position: { x: 0, y: 100 },
                },
              ],
              edges: [{ id: 'e0', source: 'start', target: 'w', sourceHandle: 'out' }],
            },
          },
        ],
        pages: [],
      } as unknown as AppBundle,
      { username: 'admin' }
    );
    await sql(
      `INSERT INTO ${SCHEMA}.rechnungen (record_key) VALUES ('r1'), ('r2'), ('r3'), ('r4')`
    );
    halter.aktionId = (
      await sql("SELECT id FROM app.application_action WHERE app_id = $1 AND name = 'Vermerken'", [
        app.appId,
      ])
    ).rows[0].id as number;

    const anlegen = (rechnung: string, befleckt: string[], lauf = 'lauf-0001') =>
      vorlagen.vorlageAnlegen({
        appId: app.appId,
        appSlug: 'h-lauf',
        actionId: halter.aktionId,
        aktion: 'Vermerken',
        params: { rechnung },
        begruendung: null,
        zugangId: null,
        vorgelegtVon: 'assistent:anna',
        zugangVerantwortlich: null,
        fuerPerson: 'anna',
        auftrag: 'Vermerke alle',
        befleckt,
        coreLauf: lauf,
      });
    const v1 = await anlegen('r1', []);
    const v2 = await anlegen('r2', []);
    const v3 = await anlegen('r3', ['werkzeug:mcp_morfira_apps_query_records']);
    const v4 = await anlegen('r4', [], 'lauf-0002');
    const anna = { username: 'anna', isAdmin: false };

    const liste = await vorlagen.offeneVorlagen(app.appId, anna);
    const gruppe = (id: number) => liste.find((v) => v.id === id)?.gruppe;
    expect(gruppe(v1.id)?.anzahl).toBe(3);
    expect(gruppe(v4.id)).toBeUndefined();

    const gesehen = await Promise.all(
      [v1, v2, v3].map(async (v) => ({
        id: v.id,
        abdruck: (await vorlagen.vorlageVorschau(app.appId, v.id, anna)).abdruck,
      }))
    );
    // A stranger cannot approve anything together.
    await expect(
      vorlagen.vorlagenDesLaufsFreigeben(
        app.appId,
        v1.id,
        { username: 'bernd', isAdmin: false },
        gesehen
      )
    ).rejects.toMatchObject({ statusCode: 404 });

    const ergebnis = await vorlagen.vorlagenDesLaufsFreigeben(app.appId, v1.id, anna, gesehen);
    expect(ergebnis).toEqual([
      { id: v1.id, stand: 'freigegeben' },
      { id: v2.id, stand: 'freigegeben' },
      { id: v3.id, stand: 'uebersprungen' },
    ]);
    const zeilen = (await sql(`SELECT record_key, bemerkung FROM ${SCHEMA}.rechnungen ORDER BY 1`))
      .rows;
    expect(zeilen).toEqual([
      { record_key: 'r1', bemerkung: 'gemahnt' },
      { record_key: 'r2', bemerkung: 'gemahnt' },
      { record_key: 'r3', bemerkung: null },
      { record_key: 'r4', bemerkung: null },
    ]);
    const staende = (
      await sql('SELECT id, stand FROM app.aktion_vorlage WHERE id = ANY($1) ORDER BY id', [
        [v3.id, v4.id],
      ])
    ).rows;
    expect(staende).toEqual([
      { id: v3.id, stand: 'wartet' },
      { id: v4.id, stand: 'wartet' },
    ]);
    await sql('DELETE FROM app.application WHERE id = $1', [app.appId]);
  }, 60_000);
});

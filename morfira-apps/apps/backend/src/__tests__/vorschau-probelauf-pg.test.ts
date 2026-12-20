import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * Test run with effect (ADR 0566; spike V8) — against a **real**, fully migrated Postgres, with and
 * without per-app roles (authored SQL in its own connection):
 *
 *  - Data steps write during the run; the effect (before → after) comes from the history of both
 *    connections, once per record — and afterwards **nothing** is written.
 *  - Without `vorschau` the test run stays as it was.
 *  - The preview of a proposal names records and external effect including the mail text (E24); an
 *    approval against an outdated fingerprint is rejected with the new preview (E22) and executes
 *    nothing.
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
        name: 'Mahnen',
        risk: { level: 'confirm', reasons: [{ kind: 'side_effect', stepType: 'send_email' }] },
        params: [{ key: 'rechnung', label: 'Rechnung', type: 'text', required: true }],
        paramsUsed: ['rechnung'],
      },
    ],
    nurUeberDieSeite: [],
  })),
}));

type Module = {
  transfer: typeof import('../services/app-transfer.js');
  pool: typeof import('../db/pool.js');
  engine: typeof import('../services/actions/engine.js');
  context: typeof import('../services/context.js');
  vorlagen: typeof import('../services/vorlagen.js');
};
const offen: pg.Pool[] = [];

async function lade(rollen: boolean): Promise<Module> {
  process.env['DATABASE_URL'] = URL;
  process.env['READ_DATABASE_URL'] = alsRolle('app_reader');
  process.env['DDL_DATABASE_URL'] = alsRolle('app_owner');
  if (rollen) process.env['APP_DB_ROLE_SECRET'] = 'wegwerf-geheimnis-fuer-vorschau-0123456789';
  else delete process.env['APP_DB_ROLE_SECRET'];
  vi.resetModules();
  await import('../services/actions/steps.js');
  await import('../services/actions/steps-records.js');
  await import('../services/actions/steps-io.js');
  const m: Module = {
    transfer: await import('../services/app-transfer.js'),
    pool: await import('../db/pool.js'),
    engine: await import('../services/actions/engine.js'),
    context: await import('../services/context.js'),
    vorlagen: await import('../services/vorlagen.js'),
  };
  for (const p of [m.pool.pool, m.pool.readPool, m.pool.ddlPool])
    if (!offen.includes(p)) offen.push(p);
  return m;
}

function buendel(schema: string): AppBundle {
  return {
    morfiraExport: 1,
    application: { slug: schema.replace(/_/g, '-'), name: 'Vorschau', dbSchema: schema },
    recordSchemas: [
      {
        collection: 'rechnungen',
        fields: [
          { name: 'kunde', type: 'text' },
          { name: 'status', type: 'text' },
          { name: 'bemerkung', type: 'text' },
        ],
      },
    ],
    actions: [
      {
        name: 'Mahnen',
        config: {
          params: [{ key: 'rechnung', label: 'Rechnung', type: 'text', required: true }],
          nodes: [
            { id: 'start', type: 'start', position: { x: 0, y: 0 } },
            {
              id: 'w',
              type: 'write',
              query: `UPDATE ${schema}.rechnungen SET bemerkung = 'gemahnt' WHERE record_key = \${params.rechnung}`,
              position: { x: 0, y: 100 },
            },
            {
              id: 'u',
              type: 'upsert_record',
              collection: 'rechnungen',
              data: { kunde: 'Mahnstelle', status: 'Entwurf' },
              position: { x: 0, y: 200 },
            },
            {
              id: 'm',
              type: 'send_email',
              to: 'buchhaltung@example.test',
              subject: 'Mahnung ${params.rechnung}',
              body: 'Bitte zahlen Sie die Rechnung ${params.rechnung}.',
              position: { x: 0, y: 300 },
            },
          ],
          edges: [
            { id: 'e0', source: 'start', target: 'w', sourceHandle: 'out' },
            { id: 'e1', source: 'w', target: 'u', sourceHandle: 'out' },
            { id: 'e2', source: 'u', target: 'm', sourceHandle: 'out' },
          ],
        },
      },
    ],
    pages: [],
  } as unknown as AppBundle;
}

describe.skipIf(!URL)('Probelauf mit Wirkung gegen Postgres (ADR 0566)', () => {
  let db: pg.Pool;
  const sql = (text: string, values: unknown[] = []) => db.query(text, values);

  beforeAll(() => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL, max: 2 });
  });

  afterAll(async () => {
    await Promise.all(offen.map((p) => p.end().catch(() => undefined)));
    for (const s of ['h_vs_rollen', 'h_vs_ohne']) {
      await sql(`DROP SCHEMA IF EXISTS ${s} CASCADE`).catch(() => undefined);
    }
    for (const r of ['h_vs_rollen__lesen', 'h_vs_rollen__schreiben']) {
      await sql(`DROP OWNED BY ${r}`).catch(() => undefined);
      await sql(`DROP ROLE IF EXISTS ${r}`).catch(() => undefined);
    }
    await db?.end();
  });

  async function aufbau(m: Module, schema: string) {
    const app = await m.transfer.importApp(buendel(schema), { username: 'admin' });
    await sql(
      `INSERT INTO ${schema}.rechnungen (record_key, kunde, status) VALUES ('r1', 'Lindner', 'Offen')`
    );
    const aktion = (
      await sql("SELECT id FROM app.application_action WHERE app_id = $1 AND name = 'Mahnen'", [
        app.appId,
      ])
    ).rows[0] as { id: number };
    return { appId: app.appId, aktionId: aktion.id };
  }

  async function lauf(m: Module, appId: number, aktionId: number, vorschau: boolean) {
    const context = m.context.buildSystemContextTree({ appId, username: 'admin', isAdmin: true });
    Object.assign(context.params, { rechnung: 'r1' });
    return m.engine.runAction(appId, aktionId, {
      context,
      isAdmin: true,
      username: 'admin',
      input: { params: { rechnung: 'r1' } },
      dryRun: true,
      vorschau,
    });
  }

  for (const [rollen, schema] of [
    [false, 'h_vs_ohne'],
    [true, 'h_vs_rollen'],
  ] as const) {
    it(`zeigt die Wirkung und schreibt nichts (${rollen ? 'mit' : 'ohne'} Rollen je App)`, async () => {
      const m = await lade(rollen);
      const { appId, aktionId } = await aufbau(m, schema);
      const r = await lauf(m, appId, aktionId, true);
      expect(r.status).toBe('success');
      const geaendert = r.wirkung!.find((w) => w.art === 'geaendert')!;
      expect(geaendert).toMatchObject({ collection: 'rechnungen', recordKey: 'r1' });
      expect(geaendert.vorher?.['bemerkung'] ?? null).toBeNull();
      expect(geaendert.nachher?.['bemerkung']).toBe('gemahnt');
      expect(r.wirkung!.filter((w) => w.art === 'neu')).toHaveLength(1);
      // Je Datensatz einmal (Spike V8, P9).
      expect(r.wirkung!.filter((w) => w.recordKey === 'r1')).toHaveLength(1);
      // And none of it remained.
      const zeilen = (await sql(`SELECT record_key, bemerkung FROM ${schema}.rechnungen`)).rows;
      expect(zeilen).toEqual([{ record_key: 'r1', bemerkung: null }]);

      const ohne = await lauf(m, appId, aktionId, false);
      expect(ohne.status).toBe('success');
      expect(ohne.wirkung).toBeUndefined();
    }, 60_000);
  }

  it('die Vorschau einer Vorlage — und eine Freigabe gegen eine veraltete Lage', async () => {
    const m = await lade(false);
    const { appId, aktionId } = await (async () => {
      const app = (await sql("SELECT id FROM app.application WHERE db_schema = 'h_vs_ohne'"))
        .rows[0] as {
        id: number;
      };
      const a = (
        await sql("SELECT id FROM app.application_action WHERE app_id = $1 AND name = 'Mahnen'", [
          app.id,
        ])
      ).rows[0] as { id: number };
      return { appId: app.id, aktionId: a.id };
    })();
    halter.aktionId = aktionId;
    const v = await m.vorlagen.vorlageAnlegen({
      appId,
      appSlug: 'h-vs-ohne',
      actionId: aktionId,
      aktion: 'Mahnen',
      params: { rechnung: 'r1' },
      begruendung: null,
      zugangId: null,
      vorgelegtVon: 'mcp:agent#1',
      zugangVerantwortlich: null,
    });
    const auth = { username: 'admin', isAdmin: true };
    const vorschau = await m.vorlagen.vorlageVorschau(appId, v.id, auth);
    expect(vorschau.stand).toBe('ok');
    expect(vorschau.datensaetze).toContainEqual({
      collection: 'rechnungen',
      recordKey: 'r1',
      art: 'geaendert',
      felder: [{ feld: 'bemerkung', vorher: null, nachher: 'gemahnt' }],
    });
    expect(vorschau.nachAussen).toContainEqual({
      art: 'mail',
      schritt: 'send_email',
      an: 'buchhaltung@example.test',
      betreff: 'Mahnung r1',
      text: 'Bitte zahlen Sie die Rechnung r1.',
    });
    // Same situation ⇒ same fingerprint — despite new keys and timestamps.
    expect((await m.vorlagen.vorlageVorschau(appId, v.id, auth)).abdruck).toBe(vorschau.abdruck);

    // The situation changes: the invoice has meanwhile been reminded.
    await sql("UPDATE h_vs_ohne.rechnungen SET bemerkung = 'telefoniert' WHERE record_key = 'r1'");
    await expect(
      m.vorlagen.vorlageEntscheiden(appId, v.id, auth, 'freigeben', null, vorschau.abdruck)
    ).rejects.toMatchObject({ statusCode: 409, details: { vorschau: { stand: 'ok' } } });
    const stand = (await sql('SELECT stand FROM app.aktion_vorlage WHERE id = $1', [v.id])).rows[0];
    expect(stand).toEqual({ stand: 'wartet' });
  }, 60_000);
});

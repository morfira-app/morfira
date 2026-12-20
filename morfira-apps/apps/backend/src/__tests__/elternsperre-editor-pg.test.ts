import pg from 'pg';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * **“Mit dem Elternsatz festschreiben” (lock with the parent record) in the editor works** (ADR 0502, I1) — against a real, fully
 * migrated Postgres, via the route the editor (tab “Struktur”, structure) calls.
 *
 * While maintaining the GaLaBau app 557, `PUT …/records/schemas/rechnungspositionen` with
 * `parentLock` wrote the schema **without** it (200, no error): the route did not pass the field
 * through, the trigger `morfira_eltern_schutz` (ADR 0501) was never created, and a line item could
 * still be appended to an issued invoice. So what is checked is what the database enforces
 * afterwards — not just `meta` —, that the editor sees it again after reloading, and that
 * deselecting it removes it.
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
  return {
    ...echt,
    pool: p,
    ddlPool: p,
    readPool: p,
    checkDbConnection: vi.fn().mockResolvedValue(true),
  };
});

const { createApp } = await import('../app.js');
const { signToken } = await import('../middleware/auth.js');
const { importApp } = await import('../services/app-transfer.js');
const { applyCollectionSchema } = await import('../services/records/ddl.js');

const admin = signToken({
  userId: 1,
  username: 'admin',
  displayName: 'Admin',
  domain: 'morfira',
  roles: [],
  isAdmin: true,
  isSuperAdmin: true,
});

const POSITIONEN = [
  {
    name: 'rechnung',
    type: 'reference',
    reference: { collection: 'rechnungen', display: 'kunde' },
  },
  { name: 'bezeichnung', type: 'text' },
  { name: 'menge', type: 'number' },
];

/** Invoices with lock (“Festschreiben”), line items **without** parent lock — how 557 stood before maintenance. */
function buendel(slug: string): AppBundle {
  return {
    morfiraExport: 1,
    application: { slug, name: 'Elternsperre im Editor', dbSchema: slug.replace(/-/g, '_') },
    recordSchemas: [
      {
        collection: 'rechnungen',
        fields: [
          { name: 'kunde', type: 'text' },
          { name: 'status', type: 'select', options: ['Entwurf', 'Gestellt'] },
        ],
        lock: { field: 'status', values: ['Gestellt'] },
      },
      { collection: 'rechnungspositionen', fields: POSITIONEN },
    ],
    pages: [],
  } as unknown as AppBundle;
}

describe.skipIf(!URL)('Elternsperre über die Schema-Route des Editors (Postgres)', () => {
  const sql = (text: string, params: unknown[] = []) => halter.db!.query(text, params);
  const app = createApp();
  let appId = 0;
  const s = 'i_eltern';

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL, max: 6 });
    appId = (await importApp(buendel('i-eltern'), { username: 'admin' })).appId;
    await sql(
      `INSERT INTO ${s}.rechnungen (record_key, kunde, status) VALUES ('r1', 'Lindner', 'Gestellt'), ('r2', 'Kowalski', 'Entwurf')`
    );
  }, 60_000);

  afterAll(async () => {
    await halter.db?.end();
  });

  /** Append a line item to the issued invoice — `null` if the database accepted it. */
  async function anhaengen(key: string): Promise<{ code?: string; detail?: string } | null> {
    return sql(
      `INSERT INTO ${s}.rechnungspositionen (record_key, rechnung, bezeichnung, menge) VALUES ($1, 'r1', 'Nachtrag', 1)`,
      [key]
    )
      .then(() => null)
      .catch((e: { code?: string; detail?: string }) => e);
  }

  const speichern = (body: Record<string, unknown>) =>
    request(app)
      .put(`/api/admin/apps/${appId}/records/schemas/rechnungspositionen`)
      .set('Authorization', `Bearer ${admin}`)
      .send(body);

  it('ohne Elternsperre nimmt die Datenbank die Position an die gestellte Rechnung an (Ausgangslage)', async () => {
    expect(await anhaengen('p0')).toBeNull();
  });

  it('PUT mit parentLock: meta trägt sie, der Trigger lehnt die Position ab, der Editor sieht sie wieder', async () => {
    const vorschau = await request(app)
      .post(`/api/admin/apps/${appId}/records/schemas/rechnungspositionen/impact`)
      .set('Authorization', `Bearer ${admin}`)
      .send({ fields: POSITIONEN, parentLock: { via: 'rechnung' } });
    expect(vorschau.status).toBe(200);
    // Not “keine Änderung” (no change) — the dialog names the change to the protection.
    expect(vorschau.body.data.changes).toEqual([
      expect.objectContaining({ kind: 'protection_changed' }),
    ]);

    const res = await speichern({ fields: POSITIONEN, parentLock: { via: 'rechnung' } });
    expect(res.status).toBe(200);

    const meta = (
      await sql(
        `SELECT meta FROM app.application_record_schema WHERE app_id = $1 AND collection = 'rechnungspositionen'`,
        [appId]
      )
    ).rows[0]?.meta as Record<string, unknown>;
    expect(meta['parentLock']).toEqual({ via: 'rechnung' });

    const fehler = await anhaengen('p1');
    expect(fehler?.code).toBe('AK001');
    expect(JSON.parse(fehler!.detail!)).toMatchObject({
      parent: 'rechnungen',
      parentKey: 'r1',
      field: 'rechnung',
    });
    // Appending to the draft still works.
    await sql(
      `INSERT INTO ${s}.rechnungspositionen (record_key, rechnung, bezeichnung, menge) VALUES ('p2', 'r2', 'Pflaster', 3)`
    );

    // After reloading (list of schemas, from which the editor builds its draft) it is there.
    const liste = await request(app)
      .get(`/api/admin/apps/${appId}/records/schemas`)
      .set('Authorization', `Bearer ${admin}`);
    expect(liste.status).toBe(200);
    const pos = (liste.body.data as Array<{ collection: string; parentLock?: unknown }>).find(
      (x) => x.collection === 'rechnungspositionen'
    );
    expect(pos?.parentLock).toEqual({ via: 'rechnung' });
  }, 60_000);

  it('ein zweites Speichern mit dem ganzen Stand behält sie — Abwählen im Editor nimmt sie weg', async () => {
    const wieder = await speichern({ fields: POSITIONEN, parentLock: { via: 'rechnung' } });
    expect(wieder.status).toBe(200);
    expect((await anhaengen('p3'))?.code).toBe('AK001');

    // The editor sends the whole state (`protection: 'replace'`): without the checkbox no parentLock.
    const weg = await speichern({ fields: POSITIONEN });
    expect(weg.status).toBe(200);
    expect(await anhaengen('p4')).toBeNull();
  }, 60_000);

  it('über define_collection gesetzt: Speichern im Editor (ganzer Stand) nimmt sie nicht mehr weg', async () => {
    // The agent's path (`define_collection` → DDL service, protection “behalten”, keep).
    await applyCollectionSchema(
      appId,
      'rechnungspositionen',
      { fields: POSITIONEN, parentLock: { via: 'rechnung' } } as never,
      { actor: { username: 'agent', via: 'agent' } }
    );
    expect((await anhaengen('p5'))?.code).toBe('AK001');
    // The editor loads the state (with the checkbox) and saves it — before, `parentLock` was dropped in the process.
    const res = await speichern({ fields: POSITIONEN, parentLock: { via: 'rechnung' } });
    expect(res.status).toBe(200);
    expect((await anhaengen('p6'))?.code).toBe('AK001');
  }, 60_000);
});

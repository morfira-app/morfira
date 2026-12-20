import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * Findings of the GaLaBau demo run against a real, fully migrated Postgres (ADR 0501). Built like
 * the live app “Grünwerk Albrecht” (557), only as small as necessary.
 *
 * - **GL5** “Create invoice” (“Rechnung stellen”): composed SQL (`write`) and afterwards `upsert_record`
 *   on the **same row**. With roles per app (ADR 0216/0218, the way live runs) two connections of the same run
 *   hold the row — the run waited until the timeout (30 s, “Action timed out”). Now it aborts after the
 *   wait limit with an explanation. Without roles (test stack) both share the run's connection: it
 *   runs through — which is why it never showed up on the test stack.
 * - **GL6** Line items of an issued invoice: with `parentLock` the database rejects create, update
 *   and delete as long as the invoice is locked — a lock of the line items' own never stopped
 *   a **new** row.
 * - **GL7** A rejected double booking consumed the order number — now it goes back if
 *   nobody has moved on since.
 *
 * Runs only with `TEST_PG_URL` (superuser of a throwaway DB, name with `test`/`wegwerf`).
 */

const URL = process.env['TEST_PG_URL'];

function alsRolle(rolle: string): string {
  const u = new globalThis.URL(URL ?? 'postgres://x@127.0.0.1/x');
  u.searchParams.set('options', `-c role=${rolle}`);
  return u.toString();
}

type Module = {
  transfer: typeof import('../services/app-transfer.js');
  pool: typeof import('../db/pool.js');
  engine: typeof import('../services/actions/engine.js');
  context: typeof import('../services/context.js');
  store: typeof import('../services/records/record-store.js');
  authored: typeof import('../services/actions/authored-session.js');
};
const offen: pg.Pool[] = [];

/** Services with a DDL pool as `app_owner`; `rollen` switches on the roles per app (like live). */
async function lade(rollen: boolean): Promise<Module> {
  process.env['DATABASE_URL'] = URL;
  process.env['READ_DATABASE_URL'] = alsRolle('app_reader');
  process.env['DDL_DATABASE_URL'] = alsRolle('app_owner');
  if (rollen) process.env['APP_DB_ROLE_SECRET'] = 'wegwerf-geheimnis-fuer-gl5-0123456789';
  else delete process.env['APP_DB_ROLE_SECRET'];
  vi.resetModules();
  // The action steps register themselves when their modules load.
  await import('../services/actions/steps.js');
  await import('../services/actions/steps-records.js');
  const m: Module = {
    transfer: await import('../services/app-transfer.js'),
    pool: await import('../db/pool.js'),
    engine: await import('../services/actions/engine.js'),
    context: await import('../services/context.js'),
    store: await import('../services/records/record-store.js'),
    authored: await import('../services/actions/authored-session.js'),
  };
  for (const p of [m.pool.pool, m.pool.readPool, m.pool.ddlPool])
    if (!offen.includes(p)) offen.push(p);
  return m;
}

/** Invoice with line items, orders with a double-booking rule and number, the action from 557 (shortened). */
function buendel(schema: string): AppBundle {
  return {
    morfiraExport: 1,
    application: { slug: schema.replace(/_/g, '-'), name: 'GaLaBau-Nachlauf', dbSchema: schema },
    recordSchemas: [
      {
        collection: 'rechnungen',
        fields: [
          { name: 'kunde', type: 'text' },
          { name: 'status', type: 'select', options: ['Entwurf', 'Gestellt', 'Bezahlt'] },
          { name: 'bemerkung', type: 'text' },
        ],
        lock: { field: 'status', values: ['Gestellt', 'Bezahlt'] },
      },
      {
        collection: 'rechnungspositionen',
        fields: [
          {
            name: 'rechnung',
            type: 'reference',
            reference: { collection: 'rechnungen', display: 'kunde' },
          },
          { name: 'bezeichnung', type: 'text' },
          { name: 'menge', type: 'number' },
        ],
        parentLock: { via: 'rechnung' },
      },
      {
        collection: 'auftraege',
        fields: [
          {
            name: 'nummer',
            type: 'text',
            auto: { kind: 'sequence', format: 'AU-{0000}' },
          },
          { name: 'kolonne', type: 'text' },
          { name: 'beginn', type: 'date' },
          { name: 'ende', type: 'date' },
        ],
        groupRules: [
          {
            name: 'kolonne_frei',
            kind: 'no_overlap',
            groupBy: ['kolonne'],
            start: 'beginn',
            end: 'ende',
            message: 'Diese Kolonne ist an mindestens einem dieser Tage schon eingeplant.',
          },
        ],
      },
    ],
    actions: [
      abhilfe(schema),
      {
        name: 'Rechnung stellen',
        config: {
          nodes: [
            { id: 'start', type: 'start', position: { x: 0, y: 0 } },
            {
              id: 'n5',
              type: 'write',
              query: `UPDATE ${schema}.rechnungen SET bemerkung = 'gerechnet' WHERE record_key = \${params.rechnung}`,
              position: { x: 0, y: 100 },
            },
            {
              id: 'n6',
              type: 'upsert_record',
              collection: 'rechnungen',
              recordKey: '${params.rechnung}',
              data: { status: 'Gestellt' },
              position: { x: 0, y: 200 },
            },
          ],
          edges: [
            { id: 'e0', source: 'start', target: 'n5', sourceHandle: 'out' },
            { id: 'e1', source: 'n5', target: 'n6', sourceHandle: 'out' },
          ],
        },
      },
    ],
    pages: [],
  } as unknown as AppBundle;
}

/** The remedy for app 557 (care suggestion GL5): status included in the composed SQL, no second step. */
function abhilfe(schema: string) {
  return {
    name: 'Rechnung stellen (Abhilfe)',
    config: {
      nodes: [
        { id: 'start', type: 'start', position: { x: 0, y: 0 } },
        {
          id: 'n5',
          type: 'write',
          query: `UPDATE ${schema}.rechnungen SET bemerkung = 'gerechnet', status = 'Gestellt' WHERE record_key = \${params.rechnung}`,
          position: { x: 0, y: 100 },
        },
      ],
      edges: [{ id: 'e0', source: 'start', target: 'n5', sourceHandle: 'out' }],
    },
  };
}

describe.skipIf(!URL)('GaLaBau-Nachlauf gegen Postgres (ADR 0501)', () => {
  let db: pg.Pool;
  const sql = (text: string, values: unknown[] = []) => db.query(text, values);

  beforeAll(() => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    db = new pg.Pool({ connectionString: URL, max: 2 });
  });

  afterAll(async () => {
    await Promise.all(offen.map((p) => p.end().catch(() => undefined)));
    for (const s of ['h_gl_rollen', 'h_gl_ohne']) {
      await sql(`DROP SCHEMA IF EXISTS ${s} CASCADE`).catch(() => undefined);
    }
    for (const r of ['h_gl_rollen__lesen', 'h_gl_rollen__schreiben']) {
      await sql(`DROP OWNED BY ${r}`).catch(() => undefined);
      await sql(`DROP ROLE IF EXISTS ${r}`).catch(() => undefined);
    }
    await db?.end();
  });

  /** Create an app, an invoice in draft, run the action “Rechnung stellen” on it. */
  async function stellen(m: Module, schema: string, name = 'Rechnung stellen', rechnung = 'r1') {
    const vorhanden = (await sql('SELECT id FROM app.application WHERE db_schema = $1', [schema]))
      .rows[0] as { id: number } | undefined;
    const app = vorhanden
      ? { appId: vorhanden.id }
      : await m.transfer.importApp(buendel(schema), { username: 'admin' });
    await sql(
      `INSERT INTO ${schema}.rechnungen (record_key, kunde, status) VALUES ($1, 'Lindner', 'Entwurf')`,
      [rechnung]
    );
    const aktion = (
      await sql('SELECT id FROM app.application_action WHERE app_id = $1 AND name = $2', [
        app.appId,
        name,
      ])
    ).rows[0] as { id: number };
    const context = m.context.buildSystemContextTree({
      appId: app.appId,
      username: 'admin',
      isAdmin: true,
    });
    Object.assign(context.params, { rechnung });
    const t0 = Date.now();
    const ergebnis = await m.engine.runAction(app.appId, aktion.id, {
      context,
      isAdmin: true,
      username: 'admin',
      input: { params: { rechnung } },
    });
    const dauer = Date.now() - t0;
    const status = (
      await sql(`SELECT status, bemerkung FROM ${schema}.rechnungen WHERE record_key = $1`, [
        rechnung,
      ])
    ).rows[0] as { status: string; bemerkung: string | null };
    return { app, ergebnis, dauer, status };
  }

  it('GL5 mit Rollen je App: write + upsert_record auf dieselbe Zeile bricht mit Erklärung ab statt 30 s zu hängen', async () => {
    const m = await lade(true);
    const { ergebnis, dauer, status } = await stellen(m, 'h_gl_rollen');
    // Before: “Action timed out” after 30 s (the run's timeout), the invoice stayed a draft.
    expect(ergebnis.status).toBe('error');
    expect(ergebnis.error).toContain('verfasster SQL-Schritt (write) desselben Laufs');
    expect(dauer).toBeLessThan(15_000);
    // Everything rolled back — including the composed SQL (both transactions fall).
    expect(status).toEqual({ status: 'Entwurf', bemerkung: null });
  }, 60_000);

  it('GL5 Abhilfe für App 557: Status im verfassten SQL, kein zweiter Schritt — läuft auch mit Rollen', async () => {
    const m = await lade(true);
    const { ergebnis, status } = await stellen(
      m,
      'h_gl_rollen',
      'Rechnung stellen (Abhilfe)',
      'r9'
    );
    expect(ergebnis.error ?? null).toBeNull();
    expect(status).toEqual({ status: 'Gestellt', bemerkung: 'gerechnet' });
  }, 60_000);

  it('GL5 ohne Rollen je App: beide Schritte teilen die Lauf-Verbindung — die Aktion läuft durch', async () => {
    const m = await lade(false);
    const { ergebnis, status } = await stellen(m, 'h_gl_ohne');
    expect(ergebnis.error ?? null).toBeNull();
    expect(ergebnis.status).toBe('success');
    expect(status).toEqual({ status: 'Gestellt', bemerkung: 'gerechnet' });
  }, 60_000);

  it('GL5 Probelauf: die statische Prüfung meldet write + Datensatz-Schritt auf derselben Tabelle', async () => {
    const { collectSelfLockingWrites } = await import('@morfira/builder-shared');
    const cfg = (
      buendel('h_gl_ohne').actions![1] as unknown as {
        config: Parameters<typeof collectSelfLockingWrites>[0];
      }
    ).config;
    expect(collectSelfLockingWrites(cfg).map((p) => p.messageParams)).toEqual([
      { write: 'write', step: 'upsert_record', table: 'rechnungen' },
    ]);
  });

  it('GL6: Positionen einer gestellten Rechnung lassen sich weder anlegen noch ändern noch löschen', async () => {
    // App from the previous case (without roles): r1 is issued. r2 stays a draft.
    const s = 'h_gl_ohne';
    await sql(
      `INSERT INTO ${s}.rechnungen (record_key, kunde, status) VALUES ('r2', 'Kowalski', 'Entwurf')`
    );
    // As runtime role like the application — the trigger applies to every path.
    const c = await db.connect();
    try {
      await c.query('SET ROLE app_rt');
      // With the draft everything works.
      await c.query(
        `INSERT INTO ${s}.rechnungspositionen (record_key, rechnung, bezeichnung, menge) VALUES ('p2', 'r2', 'Pflaster', 3)`
      );
      await c.query(`UPDATE ${s}.rechnungspositionen SET menge = 4 WHERE record_key = 'p2'`);
      // Onto the issued one: rejected, with the parent record in the detail.
      const fehler = await c
        .query(
          `INSERT INTO ${s}.rechnungspositionen (record_key, rechnung, bezeichnung, menge) VALUES ('p1', 'r1', 'Nachtrag', 1)`
        )
        .then(() => null)
        .catch((e: { code: string; detail: string }) => e);
      expect(fehler?.code).toBe('AK001');
      expect(JSON.parse(fehler!.detail)).toMatchObject({
        parent: 'rechnungen',
        parentKey: 'r1',
        field: 'rechnung',
      });
      // Moving a draft line item to the issued invoice is no more possible either.
      await expect(
        c.query(`UPDATE ${s}.rechnungspositionen SET rechnung = 'r1' WHERE record_key = 'p2'`)
      ).rejects.toMatchObject({ code: 'AK001' });
      // Once r2 is issued, its line items are fixed: no updating, no deleting.
      await c.query(`UPDATE ${s}.rechnungen SET status = 'Gestellt' WHERE record_key = 'r2'`);
      await expect(
        c.query(`UPDATE ${s}.rechnungspositionen SET menge = 5 WHERE record_key = 'p2'`)
      ).rejects.toMatchObject({ code: 'AK001' });
      await expect(
        c.query(`DELETE FROM ${s}.rechnungspositionen WHERE record_key = 'p2'`)
      ).rejects.toMatchObject({ code: 'AK001' });
    } finally {
      await c.query('RESET ROLE').catch(() => undefined);
      c.release();
    }
    // The record store translates the error into a finding on the reference field.
    const m = await lade(false);
    const app = (await sql(`SELECT id FROM app.application WHERE db_schema = $1`, [s])).rows[0] as {
      id: number;
    };
    const err = await m.store
      .writeRecord(
        app.id,
        'rechnungspositionen',
        undefined,
        { rechnung: 'r1', bezeichnung: 'x', menge: 1 },
        'admin'
      )
      .then(() => null)
      .catch((e: { issues?: unknown }) => e);
    expect(err?.issues).toEqual([
      expect.objectContaining({ field: 'rechnung', code: 'parent_locked', bound: 'r1' }),
    ]);
  }, 60_000);

  it('GL7: eine abgewiesene Doppelbelegung gibt ihre Nummer zurück — der nächste Auftrag bekommt sie', async () => {
    const m = await lade(false);
    const app = (await sql(`SELECT id FROM app.application WHERE db_schema = 'h_gl_ohne'`))
      .rows[0] as { id: number };
    const anlegen = (kolonne: string, beginn: string, ende: string) =>
      m.store.writeRecord(app.id, 'auftraege', undefined, { kolonne, beginn, ende }, 'admin');
    const a = await anlegen('Eiche', '2026-11-19', '2026-11-24');
    const nummer = async (key: string) =>
      (
        (await sql(`SELECT nummer FROM h_gl_ohne.auftraege WHERE record_key = $1`, [key]))
          .rows[0] as { nummer: string }
      ).nummer;
    expect(await nummer(a.recordKey)).toBe('AU-0001');
    // Double booking: rejected, with the admin's text.
    const abgewiesen = await anlegen('Eiche', '2026-11-23', '2026-11-23')
      .then(() => null)
      .catch((e: { issues?: Array<{ code: string; message: string; bound?: string }> }) => e);
    expect(abgewiesen?.issues?.[0]).toMatchObject({
      code: 'group_rule',
      bound: 'kolonne_frei',
      message: 'Diese Kolonne ist an mindestens einem dieser Tage schon eingeplant.',
    });
    // Before: AU-0003 — the rejected attempt had consumed 0002.
    const b = await anlegen('Buche', '2026-11-24', '2026-11-25');
    expect(await nummer(b.recordKey)).toBe('AU-0002');
    // If someone has moved on in the meantime, the gap stays (no waiting, no double assignment).
    const gezogen = (
      await sql(`SELECT app.collection_counter_take($1, 'auftraege', 'nummer', 1) AS w`, [app.id])
    ).rows[0] as { w: string };
    expect(gezogen.w).toBe('AU-0003');
    const zurueck = (
      await sql(
        `SELECT app.collection_counter_return($1, 'auftraege', 'nummer', 'AU-0002') AS ok`,
        [app.id]
      )
    ).rows[0] as { ok: boolean };
    expect(zurueck.ok).toBe(false);
  }, 60_000);
});

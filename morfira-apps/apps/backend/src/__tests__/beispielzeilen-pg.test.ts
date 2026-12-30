import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import type { AppBundle } from '@morfira/zod-schemas';

/**
 * Sample rows of a template against a **real** Postgres (ADR 0635):
 * - a row that breaks a rule of its table is left out and reported, the app is created with the
 *   other rows (before, the whole creation failed with 500 — seen with the cooling log of a demo app);
 * - an auto-numbered key field without a value is drawn by the table's trigger, which also sets
 *   `record_key` — the demo mark goes to that key, and the counter stands behind the samples.
 *
 * Runs only with `TEST_PG_URL` (`scripts/pg-tests.mjs`: a throwaway database built like operation,
 * roles with the password `wegwerf`).
 */

const URL_ADMIN = process.env['TEST_PG_URL'];
const PASSWORD = process.env['TEST_PG_ROLE_PASSWORD'] ?? 'wegwerf';

function urlAs(user: string): string {
  const u = new URL(URL_ADMIN!);
  u.username = user;
  u.password = PASSWORD;
  return u.toString();
}

if (URL_ADMIN) {
  process.env['DATABASE_URL'] = urlAs('app_rt');
  process.env['READ_DATABASE_URL'] = urlAs('app_reader');
  process.env['DDL_DATABASE_URL'] = urlAs('app_owner');
  process.env['BACKUP_DATABASE_URL'] = urlAs('morfira_backup');
  process.env['APP_DB_ROLE_SECRET'] = 'sample-rows-test-secret-0123456789abcdef';
}

const buendel = (slug: string): AppBundle =>
  ({
    morfiraExport: 1,
    application: { slug, name: 'Beispielzeilen' },
    pages: [{ slug: 'start', meta: { title: 'Start' }, elements: [] }],
    recordSchemas: [
      {
        collection: 'kunden',
        keyField: 'kunden_nr',
        fields: [
          {
            name: 'kunden_nr',
            type: 'text',
            auto: { kind: 'sequence', format: 'K-{0000}', start: 1001 },
          },
          { name: 'name', type: 'text' },
        ],
      },
      {
        collection: 'messungen',
        fields: [
          { name: 'temperatur', type: 'number' },
          { name: 'grenzwert', type: 'number' },
          { name: 'massnahme', type: 'text' },
        ],
        rules: [
          {
            name: 'massnahme_bei_ueberschreitung',
            when: 'temperatur > grenzwert',
            check: 'NOT(ISBLANK(massnahme))',
            fields: ['massnahme'],
            message: 'Über dem Grenzwert braucht es eine Maßnahme.',
          },
        ],
      },
    ],
    sampleRecords: [
      {
        collection: 'kunden',
        keyField: 'kunden_nr',
        rows: [{ name: 'Bäckerei Hofmann' }, { name: 'Metzgerei Brandner' }],
      },
      {
        collection: 'messungen',
        rows: [
          { temperatur: 4.5, grenzwert: 7 },
          { temperatur: 6.8, grenzwert: 6 },
          { temperatur: 7.2, grenzwert: 6, massnahme: 'Tür geschlossen, Ware geprüft' },
        ],
      },
    ],
  }) as unknown as AppBundle;

describe.skipIf(!URL_ADMIN)('Beispielzeilen einer Vorlage (ADR 0635)', () => {
  let su: pg.Pool;
  let pools: typeof import('../db/pool.js');
  let transfer: typeof import('../services/app-transfer.js');

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL_ADMIN ?? ''))
      throw new Error('TEST_PG_URL must point at a throwaway database');
    su = new pg.Pool({ connectionString: URL_ADMIN, max: 2 });
    pools = await import('../db/pool.js');
    transfer = await import('../services/app-transfer.js');
  });

  afterAll(async () => {
    await su?.end().catch(() => undefined);
    await pools?.pool.end().catch(() => undefined);
    if (pools && pools.readPool !== pools.pool) await pools.readPool.end().catch(() => undefined);
    if (pools && pools.ddlPool !== pools.pool) await pools.ddlPool.end().catch(() => undefined);
  });

  it('lässt die Zeile mit Regelverstoß aus, legt die übrigen an und markiert den gezogenen Schlüssel', async () => {
    const app = await transfer.importApp(buendel(`bz-${Date.now()}`), { username: 'admin' });

    expect(app.deactivated).toEqual([
      expect.objectContaining({
        kind: 'sample_row',
        name: 'messungen #2',
        reasons: ['breaks_rule'],
      }),
    ]);

    const schema = (
      await su.query<{ db_schema: string }>('SELECT db_schema FROM app.application WHERE id = $1', [
        app.appId,
      ])
    ).rows[0]!.db_schema;
    const messungen = (
      await su.query<{ temperatur: string }>(
        `SELECT temperatur FROM "${schema}".messungen ORDER BY temperatur`
      )
    ).rows.map((r) => Number(r.temperatur));
    expect(messungen).toEqual([4.5, 7.2]);

    const kunden = (
      await su.query<{ record_key: string; kunden_nr: string }>(
        `SELECT record_key, kunden_nr FROM "${schema}".kunden ORDER BY kunden_nr`
      )
    ).rows;
    expect(kunden).toEqual([
      { record_key: 'K-1001', kunden_nr: 'K-1001' },
      { record_key: 'K-1002', kunden_nr: 'K-1002' },
    ]);

    const demo = (
      await su.query<{ collection: string; record_key: string }>(
        `SELECT collection, record_key FROM app.demo_record WHERE app_id = $1 ORDER BY 1, 2`,
        [app.appId]
      )
    ).rows;
    expect(demo.filter((d) => d.collection === 'kunden').map((d) => d.record_key)).toEqual([
      'K-1001',
      'K-1002',
    ]);
    expect(demo.filter((d) => d.collection === 'messungen')).toHaveLength(2);
  });

  // Until ADR 0638 these three went missing without a word.
  it('meldet, was nicht passt: doppelter Schlüssel, unbekanntes Feld, unpassender Wert', async () => {
    const b = buendel(`bw-${Date.now()}`);
    b.sampleRecords = [
      {
        collection: 'kunden',
        keyField: 'kunden_nr',
        rows: [
          { kunden_nr: 'K-7', name: 'Bäckerei Hofmann' },
          { kunden_nr: 'K-7', name: 'Metzgerei Brandner' },
        ],
      },
      { collection: 'messungen', rows: [{ temperatur: 'warm', grenzwert: 7, raum: 'Kühlhaus' }] },
    ];
    const app = await transfer.importApp(b, { username: 'admin' });
    expect(app.deactivated).toEqual([
      { kind: 'sample_row', name: 'kunden #2', reasons: ['duplicate_key'], detail: 'K-7' },
      expect.objectContaining({
        kind: 'sample_value',
        name: 'messungen.temperatur',
        reasons: ['invalid_value'],
        count: 1,
        example: 'warm',
      }),
      expect.objectContaining({
        kind: 'sample_value',
        name: 'messungen.raum',
        reasons: ['unknown_field'],
        count: 1,
        example: 'Kühlhaus',
      }),
    ]);

    // The rows are there: the first one of a key, and the reading without the values that do not fit.
    const { rows } = await su.query<{ db_schema: string }>(
      'SELECT db_schema FROM app.application WHERE id = $1',
      [app.appId]
    );
    const schema = rows[0]!.db_schema;
    expect((await su.query(`SELECT name FROM "${schema}".kunden`)).rows).toEqual([
      { name: 'Bäckerei Hofmann' },
    ]);
    const messung = await su.query<{ temperatur: string | null; grenzwert: string }>(
      `SELECT temperatur, grenzwert FROM "${schema}".messungen`
    );
    expect(messung.rows.map((m) => [m.temperatur, Number(m.grenzwert)])).toEqual([[null, 7]]);
  });
});

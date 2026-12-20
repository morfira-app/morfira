import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

/**
 * Auto values against a **real** Postgres (ADR 0259, spikes V1–V3): migration 191 verbatim, plus the
 * record store. A mock would see neither locks nor rollbacks nor triggers — and exactly there lies the
 * difference between “unique” and “gapless”.
 *
 * Runs only with `TEST_PG_URL` (e.g. a throwaway container) and only against a database whose name
 * contains `test` or `wegwerf`: it creates the schemas `app` and `buero` anew.
 */

const URL = process.env['TEST_PG_URL'];
const MIGRATIONS = resolve(import.meta.dirname, '../../../../db/migrations');

// The record store draws “unique” numbers through the shared pool — here the test database.
const testPool = vi.hoisted(() => ({ current: null as pg.Pool | null }));
vi.mock('../db/pool.js', () => ({
  pool: {
    query: (...args: unknown[]) =>
      (testPool.current!.query as (...a: unknown[]) => Promise<unknown>)(...args),
  },
}));
vi.mock('../services/records/collection-table.js', async (importOriginal) => {
  const original = await importOriginal<typeof import('../services/records/collection-table.js')>();
  const table = async (_db: unknown, appId: number, collection: string) => {
    const res = await testPool.current!.query<{ fields: unknown; key_field: string | null }>(
      'SELECT fields, key_field FROM app.application_record_schema WHERE app_id = $1 AND collection = $2',
      [appId, collection]
    );
    const row = res.rows[0]!;
    return {
      appId,
      collection,
      dbSchema: 'buero',
      ident: `"buero"."${collection}"`,
      schema: { fields: row.fields, ...(row.key_field ? { keyField: row.key_field } : {}) },
    };
  };
  return { ...original, requireCollectionTable: table, resolveCollectionTable: table };
});

const { upsertRecord, upsertRecordsBatched } = await import('../services/records/record-store.js');

interface Faelle {
  format: Array<{ auto: unknown; n: number; ts: string; erwartet: string }>;
  lesen: Array<{ auto: unknown; wert: string; zeitraum: string; n: number | null }>;
}
const faelle = JSON.parse(
  readFileSync(
    resolve(
      import.meta.dirname,
      '../../../../packages/zod-schemas/src/__tests__/auto-value-faelle.json'
    ),
    'utf8'
  )
) as Faelle;

/** `app.collection_column_type` from migration 170 — the backfill function needs it, the rest does not. */
function columnTypeFunction(): string {
  const mig170 = readFileSync(resolve(MIGRATIONS, '170_collection_tabellen.sql'), 'utf8');
  const start = mig170.indexOf('CREATE OR REPLACE FUNCTION app.collection_column_type');
  const end = mig170.indexOf('$$;', start) + 3;
  return mig170.slice(start, end);
}

describe.skipIf(!URL)('Auto-Werte gegen Postgres', () => {
  let db: pg.Pool;

  const schema = (fields: unknown[], keyField: string | null = 'nummer') =>
    db.query(
      `INSERT INTO app.application_record_schema (app_id, collection, fields, key_field)
       VALUES (1, 'rechnungen', $1::jsonb, $2)
       ON CONFLICT (app_id, collection) DO UPDATE SET fields = EXCLUDED.fields, key_field = EXCLUDED.key_field`,
      [JSON.stringify(fields), keyField]
    );
  const nummer = (auto: Record<string, unknown>) => ({
    name: 'nummer',
    type: 'text',
    required: true,
    auto: { kind: 'sequence', ...auto },
  });
  const sync = () => db.query(`SELECT app.collection_sync_auto(1, 'buero', 'rechnungen')`);
  const zeilen = async () =>
    (
      await db.query(
        'SELECT record_key, nummer, titel FROM buero.rechnungen ORDER BY _erstellt, titel'
      )
    ).rows;
  const jahr = () =>
    new Intl.DateTimeFormat('en-CA', { timeZone: 'Europe/Berlin', year: 'numeric' }).format(
      new Date()
    );

  beforeAll(async () => {
    db = new pg.Pool({ connectionString: URL });
    testPool.current = db;
    const name = (await db.query<{ n: string }>('SELECT current_database() AS n')).rows[0]!.n;
    if (!/test|wegwerf/i.test(name)) {
      throw new Error(`TEST_PG_URL zeigt auf '${name}' — nur Test-/Wegwerf-Datenbanken.`);
    }
    await db.query(`
      DROP SCHEMA IF EXISTS app CASCADE; DROP SCHEMA IF EXISTS buero CASCADE;
      CREATE SCHEMA app;
      CREATE TABLE app.application (id int PRIMARY KEY);
      INSERT INTO app.application VALUES (1);
      CREATE TABLE app.application_record_schema (app_id int, collection text, fields jsonb,
        key_field text, PRIMARY KEY (app_id, collection));`);
    await db.query(columnTypeFunction());
    await db.query(readFileSync(resolve(MIGRATIONS, '191_auto_werte.sql'), 'utf8'));
    await db.query('CREATE SCHEMA buero');
  });

  beforeEach(async () => {
    await db.query(`
      DROP TABLE IF EXISTS buero.rechnungen;
      DELETE FROM app.application_record_counter;
      DELETE FROM app.application_record_schema;
      CREATE TABLE buero.rechnungen (record_key text PRIMARY KEY DEFAULT gen_random_uuid()::text,
        nummer text UNIQUE, titel text, _erstellt timestamptz NOT NULL DEFAULT clock_timestamp());`);
  });

  afterAll(async () => {
    await db?.end();
  });

  describe('gemeinsame Fälle: dieselben Werte wie die Vorschau im Editor', () => {
    for (const f of faelle.format) {
      it(`formatiert ${JSON.stringify(f.auto)} · ${f.n} · ${f.ts}`, async () => {
        const res = await db.query<{ v: string }>(
          'SELECT app.collection_auto_format($1::jsonb, $2, $3::timestamptz) AS v',
          [JSON.stringify(f.auto), f.n, f.ts]
        );
        expect(res.rows[0]!.v).toBe(f.erwartet);
      });
    }
    for (const f of faelle.lesen) {
      it(`liest „${f.wert}" mit ${JSON.stringify(f.auto)}`, async () => {
        const res = await db.query<{ period: string; n: string | null }>(
          'SELECT period, n FROM app.collection_auto_parse($1::jsonb, $2)',
          [JSON.stringify(f.auto), f.wert]
        );
        expect(res.rows[0]!.n === null ? null : Number(res.rows[0]!.n)).toBe(f.n);
        if (f.n !== null) expect(res.rows[0]!.period).toBe(f.zeitraum);
      });
    }
  });

  it('vergibt auf jedem Schreibweg — auch am Record-Store vorbei — und der Schlüssel folgt (V2)', async () => {
    await schema([
      nummer({ format: 'R-{YYYY}-{0000}', reset: 'yearly' }),
      { name: 'titel', type: 'text' },
    ]);
    await sync();
    await db.query(`INSERT INTO buero.rechnungen (titel) VALUES ('konsole')`);
    const [z] = await zeilen();
    expect(z).toEqual({
      record_key: `R-${jahr()}-0001`,
      nummer: `R-${jahr()}-0001`,
      titel: 'konsole',
    });
  });

  it('zieht den Zähler nach eingegebenen Werten nach und lässt Unpassendes stehen', async () => {
    await schema([
      nummer({ format: 'R-{YYYY}-{0000}', reset: 'yearly' }),
      { name: 'titel', type: 'text' },
    ]);
    await sync();
    await db.query(`INSERT INTO buero.rechnungen (record_key, nummer, titel) VALUES
      ('alt', 'R-${jahr()}-0050', 'alt'), ('frei', 'frei-7', 'frei')`);
    await db.query(`INSERT INTO buero.rechnungen (titel) VALUES ('neu')`);
    const nummern = (await zeilen()).map((r) => r['nummer']);
    expect(nummern).toEqual([`R-${jahr()}-0050`, 'frei-7', `R-${jahr()}-0051`]);
  });

  it('lückenlos: ein abgebrochenes Anlegen gibt seine Nummer zurück, das gleichzeitige wartet (V1)', async () => {
    await schema([nummer({ gapless: true }), { name: 'titel', type: 'text' }]);
    await sync();
    const t1 = await db.connect();
    const t2 = await db.connect();
    try {
      await t1.query('BEGIN');
      await t1.query(`INSERT INTO buero.rechnungen (titel) VALUES ('t1')`);
      await t2.query(`SET lock_timeout = '300ms'`);
      // As long as T1 is open, T2 waits for the counter — visible here as a timeout.
      await expect(t2.query(`INSERT INTO buero.rechnungen (titel) VALUES ('t2')`)).rejects.toThrow(
        /lock timeout/
      );
      await t1.query('ROLLBACK');
      await t2.query(`INSERT INTO buero.rechnungen (titel) VALUES ('t2')`);
    } finally {
      t1.release();
      t2.release();
    }
    expect((await zeilen()).map((r) => r['nummer'])).toEqual(['1']);
  });

  it('eindeutig: der Record-Store zieht vorab — nichts wartet, ein Abbruch hinterlässt eine Lücke (V1)', async () => {
    await schema([nummer({}), { name: 'titel', type: 'text' }]);
    await sync();
    const t1 = await db.connect();
    try {
      await t1.query('BEGIN');
      const erst = await upsertRecord(t1, 1, 'rechnungen', undefined, { titel: 't1' });
      expect(erst.recordKey).toBe('1');
      // T1 keeps its transaction open; a second create immediately gets the next number.
      const t2 = await db.connect();
      try {
        await t2.query(`SET lock_timeout = '300ms'`);
        await t2.query('BEGIN');
        const zweit = await upsertRecord(t2, 1, 'rechnungen', undefined, { titel: 't2' });
        await t2.query('COMMIT');
        expect(zweit.recordKey).toBe('2');
      } finally {
        t2.release();
      }
      await t1.query('ROLLBACK');
    } finally {
      t1.release();
    }
    expect((await zeilen()).map((r) => r['nummer'])).toEqual(['2']);
  });

  it('lückenlos über den Record-Store: Der Schlüssel kommt aus dem Trigger zurück', async () => {
    await schema([nummer({ format: 'B{0000}', gapless: true }), { name: 'titel', type: 'text' }]);
    await sync();
    const c = await db.connect();
    try {
      const res = await upsertRecord(c, 1, 'rechnungen', undefined, { titel: 'x', nummer: '' });
      expect(res.recordKey).toBe('B0001');
    } finally {
      c.release();
    }
  });

  it('nummeriert im Stapel nur neue Zeilen und lässt vorhandene unangetastet', async () => {
    await schema([nummer({}), { name: 'titel', type: 'text' }]);
    await sync();
    const c = await db.connect();
    try {
      await upsertRecordsBatched(c, 1, 'rechnungen', [
        { recordKey: 'tmp-a', data: { titel: 'a' } },
        { recordKey: 'tmp-b', data: { titel: 'b' } },
      ]);
      // A patch to an existing record uses up no number.
      await upsertRecordsBatched(c, 1, 'rechnungen', [{ recordKey: '1', data: { titel: 'a2' } }]);
    } finally {
      c.release();
    }
    expect(await zeilen()).toEqual([
      { record_key: '1', nummer: '1', titel: 'a2' },
      { record_key: '2', nummer: '2', titel: 'b' },
    ]);
    const zaehler = await db.query('SELECT value FROM app.application_record_counter');
    expect(Number(zaehler.rows[0]!['value'])).toBe(2);
  });

  it('Umstellen mit Bestand: zählt ab dem höchsten Wert weiter, Leere bekommen Nummern (V3)', async () => {
    await schema(
      [
        { name: 'nummer', type: 'text' },
        { name: 'titel', type: 'text' },
      ],
      null
    );
    await db.query(`INSERT INTO buero.rechnungen (record_key, nummer, titel) VALUES
      ('a', 'R-${jahr()}-0007', 'a'), ('b', NULL, 'b'), ('c', 'Altbestand', 'c')`);
    await schema(
      [nummer({ format: 'R-{YYYY}-{0000}', reset: 'yearly' }), { name: 'titel', type: 'text' }],
      null
    );
    await sync();
    await db.query(`SELECT app.collection_auto_backfill(1, 'buero', 'rechnungen', 'nummer')`);
    expect((await zeilen()).map((r) => [r['record_key'], r['nummer']])).toEqual([
      ['a', `R-${jahr()}-0007`],
      ['b', `R-${jahr()}-0008`],
      ['c', 'Altbestand'],
    ]);
  });

  it('Ausschalten entfernt Trigger und Zähler', async () => {
    await schema([nummer({}), { name: 'titel', type: 'text' }]);
    await sync();
    await db.query(`INSERT INTO buero.rechnungen (titel) VALUES ('x')`);
    await schema([
      { name: 'nummer', type: 'text' },
      { name: 'titel', type: 'text' },
    ]);
    await sync();
    const trigger = await db.query(
      `SELECT 1 FROM pg_trigger WHERE tgname = 'morfira_auto' AND tgrelid = 'buero.rechnungen'::regclass`
    );
    expect(trigger.rowCount).toBe(0);
    expect((await db.query('SELECT 1 FROM app.application_record_counter')).rowCount).toBe(0);
  });
});

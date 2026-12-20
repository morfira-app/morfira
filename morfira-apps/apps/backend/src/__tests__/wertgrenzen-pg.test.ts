import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Value limits against a **real**, fully migrated Postgres (ADR 0300). The dummy tests check the
 * expression; what counts here is what only the database shows: the condition is created on
 * creating, on tightening and after renaming, it holds a write path **past the write check** (like
 * the console), and existing data outside a new limit aborts the change with the count — without
 * poisoning the transaction beforehand.
 *
 * Runs only with `TEST_PG_URL` (owner role of a throwaway DB, name with `test`/`wegwerf`).
 */
// pg-tests: rolle=app_owner — `scripts/pg-tests.mjs` verbindet als Eigentümer, wie die DDL im Betrieb.

const URL = process.env['TEST_PG_URL'];

const halter: { db?: pg.Pool } = {};
vi.mock('../db/pool.js', () => {
  const p = {
    query: (sql: string, params?: unknown[]) => halter.db!.query(sql, params),
    connect: () => halter.db!.connect(),
    on: () => undefined,
  };
  return { pool: p, ddlPool: p, queryReadOnly: vi.fn() };
});

const { applyCollectionSchema } = await import('../services/records/ddl.js');
const { RecordValidationError } = await import('../services/records/record-schema.js');
const { resolveCollectionTable, toRecordError } =
  await import('../services/records/collection-table.js');
const { measureSchemaImpact } = await import('../services/records/schema-impact.js');
const { diffCollectionSchema } = await import('@morfira/zod-schemas');

const actor = { username: 'admin', via: 'admin' as const };

describe.skipIf(!URL)('Wertgrenzen gegen Postgres', () => {
  let appId = 0;
  let dbSchema = '';

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    const da = await halter.db.query("SELECT to_regclass('app.application') AS t");
    if (!da.rows[0].t) {
      execFileSync('pnpm', ['-s', 'db:migrate'], {
        cwd: resolve(import.meta.dirname, '../../../..'),
        env: { ...process.env, DATABASE_URL: URL },
        stdio: 'ignore',
      });
    }
    const slug = `grenzen-${Date.now()}`;
    dbSchema = slug.replace('-', '_');
    appId = (
      await halter.db.query(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Grenzen', '{}', $2) RETURNING id",
        [slug, dbSchema]
      )
    ).rows[0].id;
  });

  afterAll(async () => {
    if (halter.db && appId) {
      await halter.db.query(`DROP SCHEMA IF EXISTS ${dbSchema} CASCADE`);
      await halter.db.query('DELETE FROM app.application_record_schema WHERE app_id = $1', [appId]);
      await halter.db.query('DELETE FROM app.application WHERE id = $1', [appId]);
    }
    await halter.db?.end();
  });

  const roh = (sql: string, params: unknown[] = []) => halter.db!.query(sql, params);

  /** A write path past the write check — like the console or an action query. */
  async function direkt(spalte: string, wert: unknown): Promise<unknown> {
    try {
      await roh(
        `INSERT INTO ${dbSchema}.berichte (record_key, ${spalte}) VALUES (gen_random_uuid()::text, $1)`,
        [wert]
      );
      return null;
    } catch (err) {
      return err;
    }
  }

  it('Anlegen mit Grenzen: die Datenbank hält sie auf jedem Weg', async () => {
    await applyCollectionSchema(
      appId,
      'berichte',
      {
        fields: [
          { name: 'fortschritt', type: 'number', min: 0, max: 100 },
          { name: 'kuerzel', type: 'text', maxLength: 3 },
          { name: 'tag', type: 'date', min: '2020-01-01' },
        ],
      },
      { actor }
    );
    expect(await direkt('fortschritt', 55)).toBeNull();
    expect(await direkt('fortschritt', null)).toBeNull();
    const zuViel = (await direkt('fortschritt', 140)) as { code?: string };
    expect(zuViel?.code).toBe('23514');
    expect(((await direkt('kuerzel', 'ABCD')) as { code?: string })?.code).toBe('23514');
    expect(await direkt('kuerzel', 'äöü')).toBeNull();
    expect(((await direkt('tag', '2019-12-31')) as { code?: string })?.code).toBe('23514');

    // The message names the field — even when the error comes from the database.
    const t = (await resolveCollectionTable(halter.db!, appId, 'berichte'))!;
    const befund = toRecordError(zuViel, t) as InstanceType<typeof RecordValidationError>;
    expect(befund.issues[0]).toMatchObject({ field: 'fortschritt', code: 'out_of_range' });
  });

  it('Verschärfen gegen Bestand: Vorschau zählt, DDL lehnt mit Zahl ab, nichts geändert', async () => {
    const vorher = {
      fields: [
        { name: 'fortschritt', type: 'number' as const, min: 0, max: 100 },
        { name: 'kuerzel', type: 'text' as const, maxLength: 3 },
        { name: 'tag', type: 'date' as const, min: '2020-01-01' },
      ],
    };
    const enger = {
      fields: [{ ...vorher.fields[0]!, max: 50 }, vorher.fields[1]!, vorher.fields[2]!],
    };
    // Existing data: 55 from the first case, plus 80.
    await direkt('fortschritt', 80);

    const impact = await measureSchemaImpact(
      appId,
      'berichte',
      diffCollectionSchema(vorher, enger)
    );
    expect(impact.impacts).toEqual([
      expect.objectContaining({
        change: expect.objectContaining({ kind: 'limits_changed' }),
        affected: 2,
      }),
    ]);

    const err = await applyCollectionSchema(appId, 'berichte', enger, { actor }).catch((e) => e);
    expect(err).toBeInstanceOf(RecordValidationError);
    expect((err as InstanceType<typeof RecordValidationError>).issues).toEqual([
      expect.objectContaining({ field: 'fortschritt', code: 'limit_violations' }),
    ]);
    expect((err as Error).message).toContain('2 records');
    // Rolled back: the old limit still applies, 80 stays allowed.
    expect(await direkt('fortschritt', 90)).toBeNull();
  });

  it('Umbenennen zieht die Bedingung mit; eine wegfallende Grenze gibt den Wert frei', async () => {
    const felder = [
      { name: 'stand', type: 'number' as const, min: 0, max: 100 },
      { name: 'kuerzel', type: 'text' as const, maxLength: 3 },
      { name: 'tag', type: 'date' as const, min: '2020-01-01' },
    ];
    await applyCollectionSchema(
      appId,
      'berichte',
      { fields: felder },
      { actor, renames: [{ from: 'fortschritt', to: 'stand' }] }
    );
    expect(((await direkt('stand', 101)) as { code?: string })?.code).toBe('23514');

    await applyCollectionSchema(
      appId,
      'berichte',
      { fields: [{ name: 'stand', type: 'number' }, felder[1]!, felder[2]!] },
      { actor }
    );
    expect(await direkt('stand', 101)).toBeNull();
    const reste = await roh(
      `SELECT count(*)::int AS n FROM pg_constraint
        WHERE conrelid = $1::regclass AND contype = 'c' AND pg_get_constraintdef(oid) LIKE '%stand%'`,
      [`${dbSchema}.berichte`]
    );
    expect(reste.rows[0].n).toBe(0);
  });

  it('ein neues Feld mit Grenze bekommt die Bedingung gleich mit', async () => {
    await applyCollectionSchema(
      appId,
      'berichte',
      {
        fields: [
          { name: 'stand', type: 'number' },
          { name: 'kuerzel', type: 'text', maxLength: 3 },
          { name: 'tag', type: 'date', min: '2020-01-01' },
          { name: 'stunden', type: 'number', min: 0, max: 24 },
        ],
      },
      { actor }
    );
    expect(((await direkt('stunden', 25)) as { code?: string })?.code).toBe('23514');
    expect(await direkt('stunden', 8)).toBeNull();
  });
});

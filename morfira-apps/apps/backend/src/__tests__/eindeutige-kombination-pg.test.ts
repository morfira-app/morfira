import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * Unique field combinations against a **real**, fully migrated Postgres (ADR 0302). What only the
 * database shows: empty counts as equal (`NULLS NOT DISTINCT` — a time entry without an order
 * twice on the same day is a double booking), duplicates in the existing data abort creation with
 * their count and roll back, the preview counts the same, renaming carries the constraint along,
 * the DDL translator accepts it both ways — and an `ALTER TABLE` from the “SQL” tab leaves it in place.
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
const { loadCollectionSchema } = await import('../services/records/record-store.js');
const { measureSchemaImpact } = await import('../services/records/schema-impact.js');
const { tableDdl } = await import('../services/records/ddl-script.js');
const { diffCollectionSchema } = await import('@morfira/zod-schemas');

const actor = { username: 'admin', via: 'admin' as const };

const FELDER = [
  { name: 'mitarbeiter', type: 'text' as const, required: true },
  { name: 'datum', type: 'date' as const, required: true },
  { name: 'auftrag', type: 'text' as const },
  { name: 'stunden', type: 'number' as const, min: 0, max: 24 },
];

describe.skipIf(!URL)('Eindeutige Kombinationen gegen Postgres', () => {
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
    const slug = `gruppe-${Date.now()}`;
    dbSchema = slug.replace('-', '_');
    appId = (
      await halter.db.query(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Gruppe', '{}', $2) RETURNING id",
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

  /** A write path that bypasses the check — like the console or an action query. */
  async function buche(m: string, d: string, a: string | null, h = 8): Promise<unknown> {
    try {
      await halter.db!.query(
        `INSERT INTO ${dbSchema}.zeiten (record_key, mitarbeiter, datum, auftrag, stunden)
         VALUES (gen_random_uuid()::text, $1, $2, $3, $4)`,
        [m, d, a, h]
      );
      return null;
    } catch (err) {
      return err;
    }
  }
  const code = (e: unknown) => (e as { code?: string } | null)?.code;

  it('Anlegen: die Kombination hält, leer zählt als gleich, die Meldung nennt alle Felder', async () => {
    await applyCollectionSchema(
      appId,
      'zeiten',
      { fields: FELDER, uniqueGroups: [{ fields: ['mitarbeiter', 'datum', 'auftrag'] }] },
      { actor }
    );
    expect(await buche('M01', '2026-10-19', 'A-1')).toBeNull();
    expect(await buche('M01', '2026-10-19', 'A-2')).toBeNull();
    const doppelt = await buche('M01', '2026-10-19', 'A-1');
    expect(code(doppelt)).toBe('23505');
    // Twice on the same day without an order: with the default “empty is distinct” that would pass.
    expect(await buche('M01', '2026-10-20', null)).toBeNull();
    expect(code(await buche('M01', '2026-10-20', null))).toBe('23505');

    const t = (await resolveCollectionTable(halter.db!, appId, 'zeiten'))!;
    const befund = toRecordError(doppelt, t) as InstanceType<typeof RecordValidationError>;
    expect(befund.issues).toEqual([
      expect.objectContaining({
        code: 'unique_combination',
        fields: ['mitarbeiter', 'datum', 'auftrag'],
        bound: 'mitarbeiter, datum, auftrag',
      }),
    ]);
    // The schema that form and preview load knows the combination.
    expect((await loadCollectionSchema(halter.db!, appId, 'zeiten'))?.uniqueGroups).toEqual([
      { fields: ['mitarbeiter', 'datum', 'auftrag'] },
    ]);
  });

  it('eine neue Kombination gegen Dubletten: Vorschau zählt, DDL lehnt mit Zahl ab, nichts geändert', async () => {
    const vorher = await loadCollectionSchema(halter.db!, appId, 'zeiten');
    // Two bookings of the same employee on the same day (different orders) — allowed so far.
    const enger = {
      fields: FELDER,
      uniqueGroups: [
        { fields: ['mitarbeiter', 'datum', 'auftrag'] },
        { fields: ['mitarbeiter', 'datum'] },
      ],
    };
    const impact = await measureSchemaImpact(appId, 'zeiten', diffCollectionSchema(vorher, enger));
    expect(impact.impacts).toEqual([
      expect.objectContaining({
        change: expect.objectContaining({ kind: 'unique_group_added' }),
        affected: 2,
      }),
    ]);
    const err = await applyCollectionSchema(appId, 'zeiten', enger, { actor }).catch((e) => e);
    expect(err).toBeInstanceOf(RecordValidationError);
    expect((err as InstanceType<typeof RecordValidationError>).issues[0]).toMatchObject({
      code: 'unique_group_duplicates',
      fields: ['mitarbeiter', 'datum'],
    });
    expect((err as Error).message).toContain('2 records');
    // Rolled back: the old combination still applies, the new one does not.
    expect(await buche('M01', '2026-10-19', 'A-3')).toBeNull();
    expect((await loadCollectionSchema(halter.db!, appId, 'zeiten'))?.uniqueGroups).toHaveLength(1);
  });

  it('Umbenennen zieht die Kombination mit; entfernt wird sie mit ihrem Eintrag', async () => {
    await applyCollectionSchema(
      appId,
      'zeiten',
      {
        fields: FELDER.map((f) => (f.name === 'auftrag' ? { ...f, name: 'job' } : f)),
        uniqueGroups: [{ fields: ['mitarbeiter', 'datum', 'job'] }],
      },
      { actor, renames: [{ from: 'auftrag', to: 'job' }] }
    );
    const dup = await halter
      .db!.query(
        `INSERT INTO ${dbSchema}.zeiten (record_key, mitarbeiter, datum, job) VALUES ('x1', 'M01', '2026-10-19', 'A-1')`
      )
      .catch((e: unknown) => e);
    expect(code(dup)).toBe('23505');

    await applyCollectionSchema(
      appId,
      'zeiten',
      { fields: FELDER.map((f) => (f.name === 'auftrag' ? { ...f, name: 'job' } : f)) },
      { actor }
    );
    const frei = await halter.db!.query(
      `INSERT INTO ${dbSchema}.zeiten (record_key, mitarbeiter, datum, job) VALUES ('x2', 'M01', '2026-10-19', 'A-1')`
    );
    expect(frei.rowCount).toBe(1);
    const reste = await halter.db!.query(
      `SELECT count(*)::int AS n FROM pg_constraint WHERE conrelid = $1::regclass AND contype = 'u'`,
      [`${dbSchema}.zeiten`]
    );
    expect(reste.rows[0].n).toBe(0);
  });

  it('der Reiter „SQL" zeigt sie als UNIQUE (…) und die Grenzen als Kommentar', async () => {
    await halter.db!.query(`DELETE FROM ${dbSchema}.zeiten WHERE record_key = 'x2'`);
    await applyCollectionSchema(
      appId,
      'zeiten',
      {
        fields: FELDER.map((f) => (f.name === 'auftrag' ? { ...f, name: 'job' } : f)),
        uniqueGroups: [{ fields: ['mitarbeiter', 'datum', 'job'] }],
      },
      { actor }
    );
    const ddl = await tableDdl(appId, 'zeiten');
    expect(ddl).toContain('UNIQUE (mitarbeiter, datum, job)');
    expect(ddl).toContain('stunden numeric /* ab 0, bis 24 */');
  });
});

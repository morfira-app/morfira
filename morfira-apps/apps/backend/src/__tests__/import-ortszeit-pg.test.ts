import { execFileSync } from 'node:child_process';
import { resolve } from 'node:path';
import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

/**
 * File import against a **real**, fully migrated Postgres.
 * A SharePoint export writes times in local time and yes/no as `TRUE`/`FALSE`. Both went wrong,
 * and both only show up at the database:
 *
 * - V2-B2: `21.10.2026 14:30` arrived without an offset, the database (time zone UTC) read 14:30
 *   UTC — 16:30 in Berlin.
 * - V2-B1: the write path rejected `TRUE`/`FALSE` unless the UI sent `de-boolean` along.
 *
 * Runs only with `TEST_PG_URL` (owner role of a throwaway DB, name containing `test`/`wegwerf`).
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
const { importRecordsFromFile } = await import('../services/file-parsers/service.js');
const { writeRecord } = await import('../services/records/record-store.js');
const { ORTSZEIT_SETZEN_SQL } = await import('../services/records/locale-coerce.js');

const actor = { username: 'admin', via: 'admin' as const };

const CSV =
  '﻿Titel,Erledigt am,Abgerechnet\r\n' +
  'Sommer,21.10.2026 14:30,TRUE\r\n' +
  'Winter,21.12.2026 14:30,FALSE\r\n';

describe.skipIf(!URL)('Import deutscher Uhrzeiten und TRUE/FALSE gegen Postgres', () => {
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
    const slug = `ortszeit-${Date.now()}`;
    dbSchema = slug.replace('-', '_');
    appId = (
      await halter.db.query(
        "INSERT INTO app.application (slug, name, meta, db_schema) VALUES ($1, 'Ortszeit', '{}', $2) RETURNING id",
        [slug, dbSchema]
      )
    ).rows[0].id;
    await applyCollectionSchema(
      appId,
      'auftraege',
      {
        fields: [
          { name: 'titel', type: 'text' },
          { name: 'erledigt_am', type: 'datetime' },
          { name: 'abgerechnet', type: 'boolean' },
        ],
      },
      { actor }
    );
  });

  afterAll(async () => {
    if (halter.db && appId) {
      await halter.db.query(`DROP SCHEMA IF EXISTS ${dbSchema} CASCADE`);
      await halter.db.query('DELETE FROM app.application_record_schema WHERE app_id = $1', [appId]);
      await halter.db.query('DELETE FROM app.application WHERE id = $1', [appId]);
    }
    await halter.db?.end();
  });

  const mapping = { Titel: 'titel', 'Erledigt am': 'erledigt_am', Abgerechnet: 'abgerechnet' };

  async function zeilen() {
    const r = await halter.db!.query<{ titel: string; utc: string; abgerechnet: boolean }>(
      `SELECT titel, to_char(erledigt_am AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI') AS utc, abgerechnet
         FROM ${dbSchema}.auftraege ORDER BY titel`
    );
    return r.rows;
  }

  it('legt die Uhrzeit als Berliner Ortszeit ab (V2-B2) und nimmt TRUE/FALSE an (V2-B1)', async () => {
    const out = await importRecordsFromFile(appId, 'auftraege', 'csv', CSV, {
      columnMapping: mapping,
      // Only the time is reshaped — the write path itself must know `TRUE`/`FALSE`, as API,
      // `import_file` and assistant use it without the hints of the UI.
      sourceFormats: { erledigt_am: 'de-datetime' },
      mode: 'replace',
    });
    expect(out.created).toBe(2);
    expect(await zeilen()).toEqual([
      { titel: 'Sommer', utc: '2026-10-21T12:30', abgerechnet: true },
      { titel: 'Winter', utc: '2026-12-21T13:30', abgerechnet: false },
    ]);
  });

  // ADR 0408 (Physio demo PH4): `datetime-local` sends `2026-11-06T10:00` without an offset.
  it('legt die Uhrzeit eines Formulars als Ortszeit ab, nicht als UTC', async () => {
    await writeRecord(appId, 'auftraege', undefined, {
      titel: 'Formular',
      erledigt_am: '2026-11-06T10:00',
    });
    const zeile = (await zeilen()).find((z) => z.titel === 'Formular');
    expect(zeile?.utc).toBe('2026-11-06T09:00');
  });

  it('liest in einer Transaktion mit Ortszeit eine Uhrzeit ohne Versatz als Uhr hier (Aktionen)', async () => {
    const c = await halter.db!.connect();
    try {
      const vorher = (await c.query<{ TimeZone: string }>('SHOW TIME ZONE')).rows[0]?.TimeZone;
      await c.query('BEGIN');
      await c.query(ORTSZEIT_SETZEN_SQL);
      const r = await c.query<{ utc: string; tag: string }>(
        `SELECT to_char('2026-11-06T10:00'::timestamptz AT TIME ZONE 'UTC', 'HH24:MI') AS utc,
                ('2026-11-06T23:30:00Z'::timestamptz)::date::text AS tag`
      );
      await c.query('COMMIT');
      // 23:30 UTC is 00:30 on the next day here — `::date` means the day here.
      expect(r.rows[0]).toEqual({ utc: '09:00', tag: '2026-11-07' });
      // Only the transaction: afterwards the connection reads as before.
      const nachher = await c.query<{ TimeZone: string }>('SHOW TIME ZONE');
      expect(nachher.rows[0]?.TimeZone).toBe(vorher);
    } finally {
      c.release();
    }
  });
});

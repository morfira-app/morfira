import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { wrapSqlInRange } from '../services/data-sources/visible-range.js';
import { buildRangeCondition } from '../services/records/record-query.js';

/**
 * ADR 0307 against a **real** Postgres: what the stand-in does not see — whether `CAST(… AS text)`
 * yields the same calendar day for `date`, `timestamptz` and text, whether an empty or missing end
 * falls back to the start, and whether the wrapper copes with a query that has `ORDER BY` and a
 * comment at the end.
 *
 * Runs only with `TEST_PG_URL` against a database whose name contains `test` or `wegwerf`. Creates
 * only the schema `kalender_zeitraum_test` and cleans it up again.
 */

const URL = process.env['TEST_PG_URL'];
const halter: { db?: pg.Pool } = {};
const SICHT = { from: '2026-10-12', to: '2026-11-01' };

// Expected: b (started earlier, runs into it), c (no end, in the middle), d (starts on the last day),
// g (ends on the first day). Not: a (before), e (after), f (no start).
const ERWARTET = ['b', 'c', 'd', 'g'];

describe.skipIf(!URL)('Laden nach Zeitraum gegen Postgres', () => {
  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    halter.db = new pg.Pool({ connectionString: URL });
    await halter.db.query(`
      DROP SCHEMA IF EXISTS kalender_zeitraum_test CASCADE; CREATE SCHEMA kalender_zeitraum_test;
      CREATE TABLE kalender_zeitraum_test.auftraege (
        id TEXT, beginn DATE, ende DATE, beginn_ts TIMESTAMPTZ, ende_ts TIMESTAMPTZ,
        beginn_txt TEXT, ende_txt TEXT);
      INSERT INTO kalender_zeitraum_test.auftraege VALUES
        ('a', '2026-10-05', '2026-10-09', '2026-10-05T06:00Z', '2026-10-09T15:00Z', '2026-10-05', '2026-10-09'),
        ('b', '2026-10-01', '2026-10-20', '2026-10-01T06:00Z', '2026-10-20T15:00Z', '2026-10-01', '2026-10-20'),
        ('c', '2026-10-14', NULL,         '2026-10-14T06:00Z', NULL,                '2026-10-14', ''),
        ('d', '2026-11-01', '2026-11-03', '2026-11-01T08:00Z', '2026-11-03T15:00Z', '2026-11-01T08:00:00Z', '2026-11-03'),
        ('e', '2026-11-02', '2026-11-05', '2026-11-02T06:00Z', '2026-11-05T15:00Z', '2026-11-02', '2026-11-05'),
        ('f', NULL,         '2026-10-20', NULL,                '2026-10-20T15:00Z', NULL,         '2026-10-20'),
        ('g', '2026-10-10', '2026-10-12', '2026-10-10T06:00Z', '2026-10-12T15:00Z', '2026-10-10', '2026-10-12T15:00:00Z');`);
  });
  afterAll(async () => {
    await halter.db?.query('DROP SCHEMA IF EXISTS kalender_zeitraum_test CASCADE');
    await halter.db?.end();
  });

  const ids = async (text: string, values: unknown[]) =>
    (await halter.db!.query<{ id: string }>(text, values)).rows.map((r) => r.id).sort();

  it.each([
    ['date', 'beginn', 'ende'],
    ['timestamptz', 'beginn_ts', 'ende_ts'],
    ['Text (ISO, leeres Ende)', 'beginn_txt', 'ende_txt'],
  ])('SQL-Hülle über %s-Spalten', async (_art, start, end) => {
    const r = wrapSqlInRange(
      `SELECT id, ${start}, ${end} FROM kalender_zeitraum_test.auftraege WHERE id <> $1 ORDER BY id -- alle\n;`,
      ['zz'],
      { start, end, ...SICHT }
    );
    expect(await ids(r.text, r.values)).toEqual(ERWARTET);
  });

  it('SQL-Hülle mit umbenannten Spalten der Quelle', async () => {
    const r = wrapSqlInRange(
      'SELECT id, beginn AS datum, ende AS bis FROM kalender_zeitraum_test.auftraege',
      [],
      { start: 'datum', end: 'bis', ...SICHT }
    );
    expect(await ids(r.text, r.values)).toEqual(ERWARTET);
  });

  it('ohne Endspalte zählt nur der Beginn', async () => {
    const r = wrapSqlInRange('SELECT id, beginn FROM kalender_zeitraum_test.auftraege', [], {
      start: 'beginn',
      end: null,
      ...SICHT,
    });
    expect(await ids(r.text, r.values)).toEqual(['c', 'd']);
  });

  it('record-Bedingung über JSON wie aus der Projektion der Tabelle', async () => {
    const werte: unknown[] = [];
    const bedingung = buildRangeCondition({ start: 'beginn', end: 'ende', ...SICHT }, werte);
    const text = `SELECT id FROM (
        SELECT id, jsonb_strip_nulls(jsonb_build_object('beginn', beginn_txt, 'ende', ende_txt)) AS data
          FROM kalender_zeitraum_test.auftraege) r WHERE ${bedingung}`;
    expect(await ids(text, werte)).toEqual(ERWARTET);
  });
});

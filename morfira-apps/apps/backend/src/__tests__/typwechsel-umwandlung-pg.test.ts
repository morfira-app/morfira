import pg from 'pg';
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest';
import {
  analyseConversion,
  applyTypeConversion,
  chosenOutcome,
  readDistinctValues,
  type ColumnKind,
} from '../services/records/type-conversion.js';
import type { TypeConversionReading } from '@morfira/zod-schemas';

/**
 * Type change against a real Postgres (ADR 0267). A mock would not see whether `ALTER COLUMN … USING`
 * accepts a function in `pg_temp`, whether `to_char` reads independently of `DateStyle`/`TimeZone`, and
 * whether local time including daylight saving time correctly becomes a point in time.
 *
 * Runs only with `TEST_PG_URL` and only against a database whose name contains `test` or `wegwerf`.
 */

const URL = process.env['TEST_PG_URL'];

describe.skipIf(!URL)('Typwechsel an der echten Spalte', () => {
  let db: pg.Pool;

  beforeAll(async () => {
    db = new pg.Pool({ connectionString: URL, max: 1 });
    const name = (await db.query<{ n: string }>('SELECT current_database() AS n')).rows[0]!.n;
    if (!/test|wegwerf/i.test(name)) {
      throw new Error(`TEST_PG_URL zeigt auf '${name}' — nur Test-/Wegwerf-Datenbanken.`);
    }
    // Deliberately unusual session: the conversion must not depend on either.
    await db.query(`SET DateStyle = 'SQL, MDY'; SET TimeZone = 'America/New_York'`);
    await db.query('DROP SCHEMA IF EXISTS buero CASCADE; CREATE SCHEMA buero');
  });

  beforeEach(async () => {
    await db.query('DROP TABLE IF EXISTS buero.filme');
  });

  afterAll(async () => {
    await db?.query('DROP SCHEMA IF EXISTS buero CASCADE');
    await db?.end();
  });

  async function umstellen(
    from: ColumnKind,
    to: ColumnKind,
    reading?: TypeConversionReading
  ): Promise<{ lost: number }> {
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      const a = analyseConversion(
        await readDistinctValues(client, 'buero.filme', 'wert', from),
        from,
        to
      );
      const o = chosenOutcome(a, reading);
      if ('invalid' in o) throw new Error('ungültige Lesart');
      await applyTypeConversion(client, 'buero.filme', 'wert', from, to, o.mapping);
      await client.query('COMMIT');
      return { lost: o.lost };
    } catch (err) {
      await client.query('ROLLBACK');
      throw err;
    } finally {
      client.release();
    }
  }

  async function werte(expr = 'wert::text'): Promise<Array<string | null>> {
    const res = await db.query<{ v: string | null }>(
      `SELECT ${expr} AS v FROM buero.filme ORDER BY nr`
    );
    return res.rows.map((r) => r.v);
  }

  async function anlegen(typ: string, values: Array<string | null>): Promise<void> {
    await db.query(`CREATE TABLE buero.filme (nr int PRIMARY KEY, wert ${typ})`);
    for (const [i, v] of values.entries()) {
      await db.query('INSERT INTO buero.filme VALUES ($1, $2)', [i, v]);
    }
  }

  it('Text → Datum: deutsche Schreibweise, Unpassendes und Leeres werden NULL', async () => {
    await anlegen('text', ['03.08.2014', '2014-08-03', 'gestern', '', null, '3. März 2019']);
    const { lost } = await umstellen('text', 'date');
    expect(lost).toBe(1);
    expect(await werte(`to_char(wert, 'YYYY-MM-DD')`)).toEqual([
      '2014-08-03',
      '2014-08-03',
      null,
      null,
      null,
      '2019-03-03',
    ]);
    const typ = await db.query<{ t: string }>(
      `SELECT data_type AS t FROM information_schema.columns
        WHERE table_schema = 'buero' AND table_name = 'filme' AND column_name = 'wert'`
    );
    expect(typ.rows[0]!.t).toBe('date');
  });

  it('Text → Zeitpunkt: Ortszeit mit Sommer- und Winterzeit, Versatz bleibt', async () => {
    await anlegen('text', ['03.08.2014 14:30', '03.01.2014 14:30', '2014-08-03T12:30:00Z']);
    await umstellen('text', 'timestamptz');
    expect(await werte(`to_char(wert AT TIME ZONE 'UTC', 'YYYY-MM-DD HH24:MI')`)).toEqual([
      '2014-08-03 12:30',
      '2014-01-03 13:30',
      '2014-08-03 12:30',
    ]);
  });

  it('Text → Zahl mit gewählter Lesart', async () => {
    await anlegen('text', ['1.234,56', '12', '(5,00)']);
    const { lost } = await umstellen('text', 'numeric', 'de');
    expect(lost).toBe(0);
    expect(await werte()).toEqual(['1234.56', '12', '-5.00']);
  });

  it('Zeitpunkt → Datum nimmt den Tag der Ortszeit, nicht der Sitzung', async () => {
    await anlegen('timestamptz', ['2014-08-03 23:30:00+00']);
    await umstellen('timestamptz', 'date');
    expect(await werte(`to_char(wert, 'YYYY-MM-DD')`)).toEqual(['2014-08-04']);
  });

  it('Datum → Text deutsch, Ja/Nein → Zahl', async () => {
    await anlegen('date', ['2014-08-03']);
    await umstellen('date', 'text', 'de');
    expect(await werte()).toEqual(['03.08.2014']);
    await db.query('DROP TABLE buero.filme');
    await anlegen('boolean', ['true', 'false', null]);
    await umstellen('boolean', 'numeric');
    expect(await werte()).toEqual(['1', '0', null]);
  });

  it('ein Pflichtfeld, das leer würde, lehnt die Datenbank ab (23502) — und nichts ist geändert', async () => {
    await anlegen('text NOT NULL', ['03.08.2014', 'gestern']);
    await expect(umstellen('text', 'date')).rejects.toMatchObject({ code: '23502' });
    expect(await werte()).toEqual(['03.08.2014', 'gestern']);
  });

  it('zwei Typwechsel in einer Transaktion teilen sich die temporäre Zuordnung nicht', async () => {
    await db.query(
      `CREATE TABLE buero.filme (nr int PRIMARY KEY, wert text, preis text);
       INSERT INTO buero.filme VALUES (1, '03.08.2014', '12,50')`
    );
    const client = await db.connect();
    try {
      await client.query('BEGIN');
      for (const [col, to, reading] of [
        ['wert', 'date', 'dmy'],
        ['preis', 'numeric', 'de'],
      ] as const) {
        const a = analyseConversion(
          await readDistinctValues(client, 'buero.filme', col, 'text'),
          'text',
          to
        );
        const o = chosenOutcome(a, reading);
        if ('invalid' in o) throw new Error('ungültig');
        await applyTypeConversion(client, 'buero.filme', col, 'text', to, o.mapping);
      }
      await client.query('COMMIT');
    } finally {
      client.release();
    }
    const res = await db.query<{ w: string; p: string }>(
      `SELECT to_char(wert, 'YYYY-MM-DD') AS w, preis::text AS p FROM buero.filme`
    );
    expect(res.rows[0]).toEqual({ w: '2014-08-03', p: '12.50' });
  });
});

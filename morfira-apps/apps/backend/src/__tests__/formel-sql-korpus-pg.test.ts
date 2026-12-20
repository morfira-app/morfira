import pg from 'pg';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import {
  formelAlsSql,
  isFormulaError,
  pruefeFormel,
  rechneFormel,
  type FormelFeld,
  type FormulaValue,
} from '@morfira/builder-shared';

/**
 * Same in the browser and in the database (ADR 0405, spike S1): every
 * formula of the corpus is computed twice over every value row — with `rechneFormel` (the way the
 * browser computes) and as translated SQL in a **real** Postgres. A rule on the record is a
 * `CHECK` made of exactly this SQL; if it computed differently from the form, the form would say “OK”
 * and the database would reject — or the other way round.
 *
 * Needs no migrations: a temporary table with one column per field type is enough.
 */

const URL = process.env['TEST_PG_URL'];

const FELDER: FormelFeld[] = [
  { name: 'temperatur', typ: 'zahl' },
  { name: 'grenze', typ: 'zahl' },
  { name: 'stunden', typ: 'zahl' },
  { name: 'massnahme', typ: 'text' },
  { name: 'status', typ: 'text' },
  { name: 'bezahlt', typ: 'wahrheit' },
  { name: 'beginn', typ: 'datum' },
  { name: 'ende', typ: 'datum' },
  { name: 'angerufen', typ: 'zeitpunkt' },
  { name: 'erledigt_um', typ: 'zeitpunkt' },
];

const SPALTEN: Record<FormelFeld['typ'], string> = {
  zahl: 'numeric',
  text: 'text',
  wahrheit: 'boolean',
  datum: 'date',
  zeitpunkt: 'timestamptz',
};

type Zeile = Record<string, FormulaValue>;

const ZEILEN: Zeile[] = [
  {
    temperatur: 9,
    grenze: 7,
    stunden: 1.25,
    massnahme: null,
    status: 'Erledigt',
    bezahlt: true,
    beginn: '2026-01-10',
    ende: '2026-01-05',
    angerufen: '2026-11-05T07:45:00.000Z',
    erledigt_um: '2026-11-05T09:30:00.000Z',
  },
  {
    temperatur: 5,
    grenze: 7,
    stunden: 1.3,
    massnahme: 'Kühlung geprüft',
    status: 'offen',
    bezahlt: false,
    beginn: '2026-02-01',
    ende: '2026-02-01',
    angerufen: '2026-11-05T07:45:00.000Z',
    erledigt_um: '2026-11-04T23:00:00.000Z',
  },
  Object.fromEntries(FELDER.map((f) => [f.name, null])),
  {
    temperatur: -2.5,
    grenze: 0,
    stunden: 0,
    massnahme: '',
    status: 'OFFEN',
    bezahlt: null,
    beginn: '2024-02-29',
    ende: '2024-03-01',
    angerufen: null,
    erledigt_um: '2026-01-01T00:00:00.000Z',
  },
  {
    temperatur: 7,
    grenze: 7,
    stunden: 10.75,
    massnahme: 'Tür "zu"',
    status: 'Ärger',
    bezahlt: true,
    beginn: null,
    ende: '2026-12-31',
    angerufen: '2026-11-05T07:45:00.000Z',
    erledigt_um: null,
  },
  {
    temperatur: 0.5,
    grenze: -1,
    stunden: 12,
    massnahme: 'x',
    status: 'zebra',
    bezahlt: false,
    beginn: '2026-01-01',
    ende: null,
    angerufen: '2026-11-05T07:45:00.000Z',
    erledigt_um: '2026-11-05T07:45:00.000Z',
  },
  {
    temperatur: -7.5,
    grenze: 2,
    stunden: 0.25,
    massnahme: 'Ärger',
    status: 'ärger',
    bezahlt: true,
    beginn: '2025-12-31',
    ende: '2026-01-01',
    angerufen: '2026-11-05T07:45:00.000Z',
    erledigt_um: '2026-11-05T07:45:00.000Z',
  },
];

const KORPUS: string[] = [
  // Conditional required and cross-field checks — the rules this exists for (U13)
  'WENN(temperatur > grenze; NICHT(ISTLEER(massnahme)); WAHR)',
  'ODER(NICHT(temperatur > grenze); NICHT(ISTLEER(massnahme)))',
  'ende >= beginn',
  'erledigt_um >= angerufen',
  'REST(stunden * 4; 1) = 0',
  'UND(stunden > 0; stunden <= 10)',
  'WENN(status = "erledigt"; NICHT(ISTLEER(ende)); WAHR)',
  'WENN(bezahlt; NICHT(ISTLEER(beginn)); WAHR)',
  // Empty stays empty
  'temperatur + grenze',
  'temperatur * 2 - grenze',
  '-temperatur',
  'temperatur > 0',
  'ISTLEER(massnahme)',
  'ISTLEER(temperatur)',
  'ISTLEER(bezahlt)',
  'ISTLEER(beginn)',
  'NICHT(ISTLEER(status))',
  'massnahme = ""',
  'ISTLEER("")',
  // Three values of the logic
  'UND(bezahlt; temperatur > 0)',
  'ODER(bezahlt; temperatur > 0)',
  'NICHT(bezahlt)',
  'UND(WAHR; FALSCH)',
  'ODER(FALSCH; bezahlt)',
  'bezahlt = WAHR',
  'bezahlt <> FALSCH',
  // Division by 0, remainder, rounding
  'temperatur / grenze',
  'temperatur / grenze > 1',
  'REST(temperatur; grenze)',
  'REST(-1; 4)',
  'REST(temperatur; 2)',
  'RUNDEN(temperatur; 0)',
  'RUNDEN(stunden * 1,5; 1)',
  'RUNDEN(-2,5; 0)',
  'RUNDEN(2,5; 0)',
  'RUNDEN(temperatur; -1)',
  'ABS(temperatur)',
  'ABS(temperatur) <= 8',
  'grenze ^ 2',
  '2 ^ 3 ^ 2',
  // Text: case-insensitive, also in the ordering
  'status = "OFFEN"',
  'status <> "offen"',
  'status < "m"',
  'status >= "Ärger"',
  'status > massnahme',
  'massnahme = status',
  'massnahme & "!"',
  'massnahme & status = "xzebra"',
  'VERKETTEN(status; "-"; massnahme)',
  'VERKETTEN(massnahme; massnahme)',
  // Date and point in time
  'beginn >= "2026-01-01"',
  'beginn = ende',
  'beginn < ende',
  'erledigt_um > angerufen',
  'erledigt_um = angerufen',
  // Date arithmetic in whole days (ADR 0411)
  'beginn + 28',
  'beginn - 1',
  '14 + beginn',
  'beginn + stunden',
  'ende - beginn',
  'ende <= beginn + 28',
  'ODER(ISTLEER(ende); ende <= beginn + 28)',
  'WENN(ende - beginn > 3; "lang"; "kurz")',
  'beginn + temperatur',
  // IF with an empty condition, missing else
  'WENN(bezahlt; 1; 2)',
  'WENN(temperatur > 0; "warm")',
  'WENN(temperatur > grenze; temperatur - grenze; 0)',
  'WENN(ISTLEER(status); "ohne"; status)',
];

/** Same means: the same number, the same text, the same truth value — `""` and empty count as equal. */
function normal(v: unknown): FormulaValue {
  if (v === undefined || v === null || v === '') return null;
  // pg reads a `date` as midnight in the process's time zone — back to the calendar day.
  if (v instanceof Date) {
    const zwei = (n: number) => String(n).padStart(2, '0');
    return `${v.getFullYear()}-${zwei(v.getMonth() + 1)}-${zwei(v.getDate())}`;
  }
  if (typeof v === 'number' || typeof v === 'boolean') return v;
  if (typeof v === 'string' && /^-?\d+(\.\d+)?$/.test(v)) return Number(v);
  return String(v);
}

describe.skipIf(!URL)('Formel-Korpus: Browser und Postgres rechnen gleich', () => {
  let client: pg.Client;

  beforeAll(async () => {
    if (!/test|wegwerf/.test(URL ?? ''))
      throw new Error('TEST_PG_URL muss auf eine Wegwerf-DB zeigen');
    client = new pg.Client({ connectionString: URL });
    await client.connect();
    // Columns like the collection tables (`columnType` in the DDL service).
    await client.query(
      `CREATE TEMP TABLE korpus (${FELDER.map((f) => `"${f.name}" ${SPALTEN[f.typ]}`).join(', ')})`
    );
  });
  afterAll(async () => {
    await client?.end();
  });

  it('jede Formel ist prüfbar und übersetzbar', () => {
    for (const f of KORPUS) {
      expect(pruefeFormel(f, FELDER), f).toMatchObject({ ok: true });
    }
  });

  it('jede Formel ergibt über jede Zeile dasselbe', async () => {
    const b = {
      spalte: (n: string) => pg.escapeIdentifier(n),
      text: (v: string) => pg.escapeLiteral(v),
    };
    const abweichungen: string[] = [];
    let verglichen = 0;
    for (const [i, zeile] of ZEILEN.entries()) {
      await client.query('TRUNCATE korpus');
      await client.query(
        `INSERT INTO korpus (${FELDER.map((f) => `"${f.name}"`).join(', ')})
         VALUES (${FELDER.map((_, j) => `$${j + 1}`).join(', ')})`,
        FELDER.map((f) => zeile[f.name])
      );
      for (const f of KORPUS) {
        const browser = rechneFormel(f, zeile);
        if (!browser.ok) throw new Error(`${f}: ${browser.meldung}`);
        // An error value (`#VALUE!`) has no counterpart — the database then aborts.
        if (isFormulaError(browser.wert)) continue;
        const res = await client.query<{ w: unknown }>(
          `SELECT ${formelAlsSql(f, FELDER, b)} AS w FROM korpus`
        );
        const db = normal(res.rows[0]?.w);
        const js = normal(browser.wert);
        verglichen++;
        const gleich =
          typeof js === 'number' && typeof db === 'number' ? Math.abs(js - db) < 1e-9 : js === db;
        if (!gleich) {
          abweichungen.push(
            `Zeile ${i + 1}: ${f} → Browser ${JSON.stringify(js)}, Postgres ${JSON.stringify(db)}`
          );
        }
      }
    }
    expect(abweichungen).toEqual([]);
    // The corpus should really compute — not “pass” over nothing but error values.
    expect(verglichen).toBeGreaterThan(KORPUS.length * ZEILEN.length * 0.9);
  });
});

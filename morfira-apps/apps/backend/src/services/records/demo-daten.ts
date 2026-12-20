/**
 * Move demo data to today (demo finding L12, ADR 0390).
 *
 * An AI-built demo app is tied to its build day: best-before dates, pickups, deadlines, time bookings. After a
 * few days every batch has expired and the start page is empty. Instead of creating the data anew,
 * this step shifts **all** date and time fields of an app by the same number of days — the
 * distances between them (overdue, in three days, two weeks ago) stay as they were built.
 *
 * Locked rows (ADR 0320) stay untouched: an issued document does not change its date,
 * not even in a demo — and the database's protection would refuse it anyway.
 *
 * Writing happens as on every write path with author and run (`morfira.user`/`morfira.run`): the
 * history via trigger records every shifted row, and from an AI run the
 * shift can be undone with “Änderungen verwerfen” (discard changes).
 */
import type { PoolClient } from 'pg';
import { columnIdent, requireCollectionTable, type CollectionTable } from './collection-table.js';
import { nachweisSetzen } from './daten-lauf.js';
import { AppError } from '../../middleware/error-handler.js';
import { kalendertag } from './datums-ausdruecke.js';
import { getInstanceSetting } from '../instance-settings.js';
import { AI_USAGE_TIMEZONE_KEY, validTimezone } from '../ai/ai-usage.js';

/** “Today” as a calendar day in the instance's time zone (`ai.usage.timezone`, default Europe/Berlin). */
export async function instanzHeute(jetzt: Date = new Date()): Promise<string> {
  return kalendertag(jetzt, validTimezone(await getInstanceSetting(AI_USAGE_TIMEZONE_KEY)));
}

export interface VerschiebeAnweisung {
  /** The whole table in one statement. */
  sql: string;
  /** The same statement for exactly one row — `record_key` is the last parameter. */
  sqlZeile: string;
  /** The rows to shift, in an order that rarely collides. */
  sqlSchluessel: string;
  params: unknown[];
  paramsSchluessel: unknown[];
}

/** The UPDATE statement for a table — `null` if it has no date or time field. */
export function verschiebeAnweisung(
  table: CollectionTable,
  tage: number
): VerschiebeAnweisung | null {
  const felder = table.schema.fields.filter((f) => f.type === 'date' || f.type === 'datetime');
  if (felder.length === 0) return null;
  const sets = felder.map((f) => {
    const spalte = columnIdent(f.name);
    return f.type === 'date'
      ? `${spalte} = ${spalte} + $1::int`
      : `${spalte} = ${spalte} + make_interval(days => $1::int)`;
  });
  const lock = table.schema.lock;
  const feld = lock ? columnIdent(lock.field) : null;
  const offenAb = (n: number) =>
    feld ? `(${feld} IS NULL OR NOT (${feld}::text = ANY($${n}::text[])))` : null;
  const offen = offenAb(2);
  const offenSchluessel = offenAb(1);
  const params: unknown[] = lock ? [tage, lock.values] : [tage];
  const k = `$${params.length + 1}`;
  // Whoever shifts forward starts at the latest date: its target is free, and it frees the place
  // for the next one. Backward the other way round.
  const richtung = tage > 0 ? 'DESC NULLS LAST' : 'ASC NULLS LAST';
  const ordnung = felder.map((f) => `${columnIdent(f.name)} ${richtung}`).join(', ');
  return {
    sql: `UPDATE ${table.ident} SET ${sets.join(', ')}${offen ? ` WHERE ${offen}` : ''}`,
    sqlZeile:
      `UPDATE ${table.ident} SET ${sets.join(', ')} WHERE record_key = ${k}` +
      (offen ? ` AND ${offen}` : ''),
    sqlSchluessel:
      `SELECT record_key FROM ${table.ident}` +
      `${offenSchluessel ? ` WHERE ${offenSchluessel}` : ''} ORDER BY ${ordnung}`,
    params,
    paramsSchluessel: lock ? [lock.values] : [],
  };
}

const EINDEUTIG_VERLETZT = '23505';
/** Rule across several rows (ADR 0412) — “never overlapping” applies when shifting like UNIQUE. */
const ZAEHLREGEL_VERLETZT = 'AK004';
const KONFLIKT = new Set([EINDEUTIG_VERLETZT, ZAEHLREGEL_VERLETZT]);

/**
 * Shift one table. First in **one** statement; if that fails on a uniqueness
 * constraint with a date column, row by row.
 *
 * Postgres checks a non-deferrable UNIQUE **per row**, not at the end of the statement: if
 * the time booking moves from July 9 to July 30, the booking that is itself only about to be
 * shifted still sits there (live finding on app 447, `(mitarbeiter, datum, auftrag)`). Row by row with
 * a savepoint, every row whose target is still occupied goes into the next round. With a
 * uniform shift there is no cycle — if A waits for B, B lies the same number of days
 * further —, so it ends. If **nothing** moves any more in a round, a row occupies the target
 * that does not move along (locked): a real conflict, reported with the location.
 */
async function verschiebeTabelle(
  client: Pick<PoolClient, 'query'>,
  anweisung: VerschiebeAnweisung,
  collection: string
): Promise<number> {
  await client.query('SAVEPOINT demo_tabelle');
  try {
    const r = await client.query(anweisung.sql, anweisung.params);
    await client.query('RELEASE SAVEPOINT demo_tabelle');
    return r.rowCount ?? 0;
  } catch (err) {
    if (!KONFLIKT.has((err as { code?: string }).code ?? '')) throw err;
    await client.query('ROLLBACK TO SAVEPOINT demo_tabelle');
  }

  let offen = (
    await client.query<{ record_key: string }>(anweisung.sqlSchluessel, anweisung.paramsSchluessel)
  ).rows.map((r) => r.record_key);
  let verschoben = 0;
  while (offen.length > 0) {
    const naechste: string[] = [];
    let letzterFehler: { detail?: string; message?: string } | undefined;
    for (const key of offen) {
      await client.query('SAVEPOINT demo_zeile');
      try {
        verschoben +=
          (await client.query(anweisung.sqlZeile, [...anweisung.params, key])).rowCount ?? 0;
        await client.query('RELEASE SAVEPOINT demo_zeile');
      } catch (err) {
        if (!KONFLIKT.has((err as { code?: string }).code ?? '')) throw err;
        await client.query('ROLLBACK TO SAVEPOINT demo_zeile');
        naechste.push(key);
        letzterFehler = err as { detail?: string; message?: string };
      }
    }
    if (naechste.length === offen.length) {
      throw new AppError(
        409,
        'CONFLICT',
        `${collection}: ${naechste.length} row(s) cannot move — their target date is taken by a row ` +
          `that does not move (locked). ${letzterFehler?.detail ?? letzterFehler?.message ?? ''}`.trim()
      );
    }
    offen = naechste;
  }
  return verschoben;
}

export interface VerschiebeErgebnis {
  tage: number;
  /** Per table the number of shifted rows (only tables with date fields). */
  tabellen: Record<string, number>;
}

/**
 * Shifts all date and time fields of the app by `tage` — in **one** transaction: either
 * all distances are right again afterwards, or everything stays as it was.
 */
export async function verschiebeDemoDaten(
  client: PoolClient,
  appId: number,
  tage: number,
  username: string
): Promise<VerschiebeErgebnis> {
  const res = await client.query<{ collection: string }>(
    'SELECT collection FROM app.application_record_schema WHERE app_id = $1 ORDER BY collection',
    [appId]
  );
  const tabellen: Record<string, number> = {};
  await client.query('BEGIN');
  try {
    await nachweisSetzen(client, { username, mitLauf: true });
    for (const { collection } of res.rows) {
      const table = await requireCollectionTable(client, appId, collection);
      if (table.appId !== appId) continue; // released foreign table — not our demo
      const anweisung = verschiebeAnweisung(table, tage);
      if (!anweisung) continue;
      tabellen[collection] = await verschiebeTabelle(client, anweisung, collection);
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  }
  return { tage, tabellen };
}

const MAX_TAGE = 3650;

/**
 * The number of days from the order: explicit (`days`) or as the distance from the build day to today
 * (`builtOn`, `YYYY-MM-DD`) — “the demo was built on the 4th, today is the 11th” gives 7. Exactly one
 * of the two; 0 days is no order.
 */
export function verschiebeTage(
  eingabe: { days?: unknown; builtOn?: unknown },
  heute: string
): number {
  const { days, builtOn } = eingabe;
  if ((days === undefined) === (builtOn === undefined)) {
    throw new RangeError('give exactly one of days or builtOn');
  }
  let tage: number;
  if (days !== undefined) {
    if (typeof days !== 'number' || !Number.isInteger(days)) {
      throw new RangeError('days must be a whole number');
    }
    tage = days;
  } else {
    if (typeof builtOn !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(builtOn)) {
      throw new RangeError('builtOn must be a date YYYY-MM-DD');
    }
    const von = Date.parse(`${builtOn}T12:00:00Z`);
    if (Number.isNaN(von)) throw new RangeError('builtOn must be a date YYYY-MM-DD');
    tage = Math.round((Date.parse(`${heute}T12:00:00Z`) - von) / 86_400_000);
  }
  if (tage === 0) throw new RangeError('nothing to shift: 0 days');
  if (Math.abs(tage) > MAX_TAGE) throw new RangeError(`at most ${MAX_TAGE} days`);
  return tage;
}

/**
 * Demo records (demo finding A11, ADR 0394): sample data to which locking (“Festschreiben”) and retention
 * do not apply. Marking happens in the transaction that creates the row — `app.demo_markieren` rejects
 * every older row, so that no real invoice retroactively becomes a demo.
 */
export async function markiereDemo(
  client: Pick<PoolClient, 'query'>,
  appId: number,
  collection: string,
  recordKey: string
): Promise<void> {
  await client.query('SELECT app.demo_markieren($1, $2, $3)', [appId, collection, recordKey]);
}

/** How many demo records the app has per table. */
export async function zaehleDemo(
  client: Pick<PoolClient, 'query'>,
  appId: number
): Promise<Record<string, number>> {
  const res = await client.query<{ collection: string; n: string }>(
    'SELECT collection, count(*) AS n FROM app.demo_record WHERE app_id = $1 GROUP BY collection ORDER BY collection',
    [appId]
  );
  return Object.fromEntries(res.rows.map((r) => [r.collection, Number(r.n)]));
}

/**
 * Delete all demo records of the app — in **one** transaction, with author and run like every
 * write path (the history records every deleted row). If a real row points to a demo
 * row, the call fails entirely (409) and nothing is deleted.
 */
export async function entferneDemoDaten(
  client: PoolClient,
  appId: number,
  username: string
): Promise<{ tabellen: Record<string, number> }> {
  await client.query('BEGIN');
  try {
    await nachweisSetzen(client, { username, mitLauf: true });
    const res = await client.query<{ ergebnis: Record<string, number> }>(
      'SELECT app.demo_entfernen($1) AS ergebnis',
      [appId]
    );
    await client.query('COMMIT');
    const tabellen = Object.fromEntries(
      Object.entries(res.rows[0]?.ergebnis ?? {}).map(([k, v]) => [k, Number(v)])
    );
    return { tabellen };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    if ((err as { code?: string }).code === 'AK004') {
      throw new AppError(409, 'CONFLICT', (err as Error).message);
    }
    throw err;
  }
}

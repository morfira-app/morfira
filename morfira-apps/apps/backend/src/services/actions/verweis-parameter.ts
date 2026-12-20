import { guardRows } from '@morfira/builder-shared';
import type { ActionParam } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { recordSource, resolveCollectionTable } from '../records/collection-table.js';

/**
 * A parameter that means a record (ADR 0606).
 *
 * Spike V12, case A2b: the person asked for a new request “for the existing customer Familie Nowak”.
 * The action takes the customer **number**; the assistant searched four views for it, none showed
 * the key, and the run ended at the step limit. The contract said “record key” only in free text.
 *
 * With `reference: { collection, display }` at the parameter the server does the lookup instead of
 * the model ({@link verweiseAufloesen}): a value that is the key of a record stays; a value that is
 * the display value of **exactly one** record — equal apart from case and spacing, the rule of
 * ADR 0603 — becomes that record's key; anything else is a problem that names at most
 * {@link MAX_KANDIDATEN} records containing the text. Never a whole table: candidates need a search
 * text, and what they carry is data, cut and checked like every cell that reaches a model (ADR 0103).
 *
 * The caller decides where this applies. It is meant for proposing, where a human sees the resolved
 * value on the card before anything happens ({@link verweisAnzeigen} puts the display value next to
 * the key there).
 */

/** How many records a problem names at most. */
export const MAX_KANDIDATEN = 5;
/** How many matching records are read to decide — the exact ones sort first. */
const MAX_GELESEN = 50;
/** A display value is data, not a text for the model — longer ones are not named. */
const MAX_WERT_LAENGE = 80;
/** Below this length a text is no search: it would list the table. */
const MIN_SUCHTEXT = 2;
/** The card shows a display value up to this length. */
const MAX_ANZEIGE = 120;

/** A parameter value the server replaced by the key of the record it names. */
export interface AufgeloesterVerweis {
  /** The parameter. */
  param: string;
  /** The key that is proposed. */
  value: string;
  /** The value as the model wrote it. */
  statt: string;
}

export interface Verweisaufloesung {
  /** The input with every resolved value replaced by its key. */
  werte: Record<string, unknown>;
  aufgeloest: AufgeloesterVerweis[];
  /** Why a value names no record — worded for the model, like the problems of the contract check. */
  probleme: string[];
  /** A problem names records: the model has then read data of the collection. */
  nenntDaten: boolean;
}

interface Zeile {
  record_key: string;
  label: string | null;
}

/** Equal apart from case and spacing — the difference a model gets wrong (ADR 0603). */
const vergleichbar = (s: string): string =>
  s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-DE');

/** The text as a `LIKE` pattern: literal, runs of spaces match any spacing. */
function suchmuster(text: string): string {
  const literal = text
    .trim()
    .split(/\s+/)
    .map((teil) => teil.replace(/[\\%_]/g, '\\$&'))
    .join('%');
  return `%${literal}%`;
}

/** A display value the model may read: short and not flagged by the hardening (ADR 0103). */
function nennbar(label: string | null): label is string {
  if (!label || label.length > MAX_WERT_LAENGE) return false;
  return guardRows([{ v: label }]).flagged === 0;
}

const kandidatText = (z: Zeile): string =>
  nennbar(z.label) && z.label !== z.record_key
    ? `${z.record_key} ${JSON.stringify(z.label)}`
    : z.record_key;

function alsText(v: unknown): string {
  return v === null || v === undefined ? '' : typeof v === 'object' ? '' : String(v).trim();
}

/**
 * Resolves the reference parameters of a call. Parameters without `reference`, empty values and
 * references to a collection the app does not have pass unchanged — the contract check and the
 * action itself judge them as before.
 */
export async function verweiseAufloesen(
  appId: number,
  contract: ActionParam[] | undefined,
  roh: Record<string, unknown> | undefined
): Promise<Verweisaufloesung> {
  const werte: Record<string, unknown> = { ...(roh ?? {}) };
  const out: Verweisaufloesung = { werte, aufgeloest: [], probleme: [], nenntDaten: false };
  for (const p of contract ?? []) {
    if (!p.reference) continue;
    const text = alsText(werte[p.key]);
    if (text === '') continue;
    const table = await resolveCollectionTable(pool, appId, p.reference.collection, 'read');
    if (!table) continue;
    const quelle = recordSource(table);
    const display = p.reference.display;
    const tabelle = JSON.stringify(p.reference.collection);

    const exakt = await pool.query<Zeile>(
      `SELECT r.record_key FROM ${quelle} r WHERE r.record_key = $1 LIMIT 1`,
      [text]
    );
    if (exakt.rows.length > 0) {
      werte[p.key] = text;
      continue;
    }

    const keine =
      `parameter "${p.key}": ${JSON.stringify(text)} is not the key of a record of ${tabelle}` +
      (display ? ', and no record is named so' : '') +
      '. Use the key of an existing record — look it up with the read tools or ask the user.';
    if (text.length < MIN_SUCHTEXT) {
      out.probleme.push(keine);
      continue;
    }
    const { rows } = await pool.query<Zeile>(
      `SELECT r.record_key, ${display ? 'r.data->>$3' : 'NULL'} AS label
         FROM ${quelle} r
        WHERE r.record_key ILIKE $1${display ? ' OR r.data->>$3 ILIKE $1' : ''}
        ORDER BY length(coalesce(${display ? 'r.data->>$3' : 'NULL'}, r.record_key)), r.record_key
        LIMIT $2`,
      display ? [suchmuster(text), MAX_GELESEN, display] : [suchmuster(text), MAX_GELESEN]
    );
    const ziel = vergleichbar(text);
    const gleich = rows.filter(
      (z) => vergleichbar(z.record_key) === ziel || (z.label && vergleichbar(z.label) === ziel)
    );
    const einer = gleich.length === 1 ? gleich[0] : undefined;
    if (einer && (einer.label === null || nennbar(einer.label))) {
      werte[p.key] = einer.record_key;
      out.aufgeloest.push({ param: p.key, value: einer.record_key, statt: text });
      continue;
    }
    if (gleich.length > 1) {
      out.nenntDaten = true;
      out.probleme.push(
        `parameter "${p.key}": ${gleich.length} records of ${tabelle} are named ` +
          `${JSON.stringify(text)}: ${gleich
            .slice(0, MAX_KANDIDATEN)
            .map((z) => z.record_key)
            .join('; ')}${gleich.length > MAX_KANDIDATEN ? '; …' : ''}. ` +
          'Do not choose one yourself — ask the user which record is meant.'
      );
      continue;
    }
    if (rows.length === 0) {
      out.probleme.push(keine);
      continue;
    }
    out.nenntDaten = true;
    out.probleme.push(
      `parameter "${p.key}": ${JSON.stringify(text)} is not the key of a record of ${tabelle}` +
        (display ? ', and no record is named exactly so' : '') +
        `. Records that contain it: ${rows.slice(0, MAX_KANDIDATEN).map(kandidatText).join('; ')}` +
        `${rows.length > MAX_KANDIDATEN ? '; … (more — a longer text narrows it)' : ''}. ` +
        'Call again with the key of the record meant; if it is unclear which one, ask the user.'
    );
  }
  return out;
}

/**
 * The display values behind the reference parameters of proposals — for the card, where a human
 * decides: `K-1004` alone says little, “Familie Nowak” is what they asked for. Read when the card is
 * shown, so a corrected value (ADR 0597) shows the record it now means. One entry per input, keyed by
 * parameter; a parameter whose record is missing or has no display value is left out.
 */
export async function verweisAnzeigen(
  appId: number,
  eintraege: ReadonlyArray<{ contract: ActionParam[] | undefined; params: Record<string, string> }>
): Promise<Array<Record<string, string>>> {
  // One read per (collection, display) across all proposals.
  const gesucht = new Map<string, { collection: string; display: string; keys: Set<string> }>();
  for (const e of eintraege) {
    for (const p of e.contract ?? []) {
      const wert = e.params[p.key];
      if (!p.reference?.display || !wert) continue;
      const id = JSON.stringify([p.reference.collection, p.reference.display]);
      const g = gesucht.get(id) ?? {
        collection: p.reference.collection,
        display: p.reference.display,
        keys: new Set<string>(),
      };
      g.keys.add(wert);
      gesucht.set(id, g);
    }
  }
  const gefunden = new Map<string, Map<string, string>>();
  for (const [id, g] of gesucht) {
    const table = await resolveCollectionTable(pool, appId, g.collection, 'read');
    if (!table) continue;
    const { rows } = await pool.query<Zeile>(
      `SELECT r.record_key, r.data->>$2 AS label
         FROM ${recordSource(table)} r WHERE r.record_key = ANY($1::text[])`,
      [[...g.keys], g.display]
    );
    gefunden.set(
      id,
      new Map(
        rows
          .filter((z): z is Zeile & { label: string } => !!z.label && z.label !== z.record_key)
          .map((z) => [z.record_key, z.label.slice(0, MAX_ANZEIGE)])
      )
    );
  }
  return eintraege.map((e) => {
    const anzeige: Record<string, string> = {};
    for (const p of e.contract ?? []) {
      const wert = e.params[p.key];
      if (!p.reference?.display || !wert) continue;
      const label = gefunden
        .get(JSON.stringify([p.reference.collection, p.reference.display]))
        ?.get(wert);
      if (label) anzeige[p.key] = label;
    }
    return anzeige;
  });
}

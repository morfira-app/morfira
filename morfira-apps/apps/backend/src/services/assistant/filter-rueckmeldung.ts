import { guardRows } from '@morfira/builder-shared';
import type { ContextTree } from '@morfira/types';
import type { RecordFilter } from '@morfira/zod-schemas';
import { runDistinctValuesQuery, runPagedDataSourceQuery } from '../data-source-page.js';
import { runPagedRecordQuery, runRecordDistinctValues } from '../data-source-record-page.js';

/**
 * Feedback on a filter value that does not occur in the field (ADR 0602).
 *
 * Spike V11 (persönlicher Assistent, round 2): the model filtered `ueberfaellig = "true"`, the field
 * holds “ja”. The view answered 0 hits, and the model reported with certainty “no overdue invoices”.
 * A filter whose value never occurs returns 0 silently — the dangerous form of answer (ADR 0100,
 * requirement 1), because 0 looks like a result. This module tells the model, with the values that
 * do occur, so that it can correct itself instead of answering “none”.
 *
 * Only when the whole query found nothing; only for equality-like filters (`eq`, `in`, `contains`);
 * at most {@link MAX_GEPRUEFT} of them. A filter counts as “value unknown” only if it **alone** also
 * finds nothing — then the value does not occur in the view, whatever the other filters say. The
 * check runs through the same source, context and row boundary as the query itself, so it never
 * shows a value the person could not read in the view.
 *
 * Adjustment (ADR 0603, spike V11 F6): if exactly one existing value is the same apart from case and
 * spacing, it is the value meant — the entry names it in `gemeint`, and the caller queries again
 * with it ({@link angleichen}). The model read the feedback, named “Bezahlt” and still answered 0.
 */

/** How many filters are checked at most — each check costs one or two queries. */
const MAX_GEPRUEFT = 3;
/** How many existing values are named at most. */
const MAX_WERTE = 20;
/**
 * How many existing values are read to find the meant one (ADR 0603). Only a complete list may decide
 * that a value is unique — with more values than this, nothing is adjusted.
 */
const MAX_ABGLEICH = 500;
/** A value is data, not a text for the model — cut long ones. */
const MAX_WERT_LAENGE = 80;

export interface FehlenderWert {
  field: string;
  /** The value(s) of the filter, as the model wrote them. */
  value: string | string[];
  /** Values that do occur in the field; missing for a personal field (ADR 0103). */
  vorhanden?: string[];
  /** There are more values than `vorhanden` names. */
  weitere?: boolean;
  /**
   * The one existing value that differs from `value` only in case or spacing (ADR 0603) — the value the
   * model meant. Only for `eq` and `in`, never for a personal field.
   */
  gemeint?: string | string[];
}

/** A filter value the tool replaced by the existing value it meant (ADR 0603). */
export interface Angleichung {
  field: string;
  /** The value that was queried. */
  value: string | string[];
  /** The value as the model wrote it. */
  statt: string | string[];
}

/** The two reads the check needs — over the same source and boundary as the query itself. */
export interface Filterpruefung {
  /** All operator filters of the query that found nothing. */
  where: RecordFilter[];
  /** Fields whose values are not named (personal fields and their labels, ADR 0103/0601). */
  personal: Set<string>;
  /** Hits with only this one filter; `null` if the source cannot tell. */
  zaehle: (filter: RecordFilter) => Promise<number | null>;
  /** Up to `limit` distinct values of the field, sorted; `null` if the source cannot tell. */
  werte: (field: string, limit: number) => Promise<string[] | null>;
}

interface Pruefung {
  dataSource: Record<string, unknown>;
  type: string;
  context: ContextTree;
  appId: number;
  where: RecordFilter[];
  allowedFields: string[];
  personal: Set<string>;
}

function geprueft(f: RecordFilter): boolean {
  return f.op === 'eq' || f.op === 'in' || f.op === 'ilike';
}

/** The value as the model wrote it — without the `%…%` that `contains` adds. */
function anzeigeWert(f: RecordFilter): string | string[] {
  if (Array.isArray(f.value)) return f.value.map(String);
  const s = String(f.value ?? '');
  return f.op === 'ilike' ? s.replace(/^%/, '').replace(/%$/, '') : s;
}

async function zaehleInAnsicht(p: Pruefung, filter: RecordFilter): Promise<number | null> {
  const opts = {
    allowedFields: p.allowedFields,
    limit: 1,
    offset: 0,
    where: [filter],
    aggregates: [],
  };
  const r =
    p.type === 'record'
      ? await runPagedRecordQuery(p.dataSource, p.context, false, p.appId, opts)
      : await runPagedDataSourceQuery(p.dataSource, p.context, false, opts);
  return r ? r.total : null;
}

async function werteInAnsicht(p: Pruefung, field: string, limit: number): Promise<string[] | null> {
  const opts = { fields: [field], allowedFields: p.allowedFields, limit };
  const r =
    p.type === 'record'
      ? await runRecordDistinctValues(p.dataSource, p.context, false, p.appId, opts)
      : await runDistinctValuesQuery(p.dataSource, p.context, false, opts);
  return r?.[field] ?? null;
}

/** Equal apart from case and spacing — the difference a model gets wrong (spike V11, F6). */
const vergleichbar = (s: string): string =>
  s.normalize('NFC').trim().replace(/\s+/g, ' ').toLocaleLowerCase('de-DE');

/**
 * The existing value `wert` means: exactly one value of the complete list that is equal apart from
 * case and spacing, and that is plain data (short, not flagged by the hardening, ADR 0103). Two
 * such values (“Bezahlt”, “BEZAHLT”) — then nobody knows which one was meant.
 */
function gemeinterWert(wert: string, vorhanden: string[]): string | null {
  const ziel = vergleichbar(wert);
  if (ziel === '') return null;
  const treffer = [...new Set(vorhanden.filter((v) => vergleichbar(v) === ziel))];
  if (treffer.length !== 1) return null;
  const t = treffer[0] as string;
  if (t === wert || t.length > MAX_WERT_LAENGE) return null;
  return guardRows([{ v: t }]).flagged === 0 ? t : null;
}

/** For `eq` the meant value, for `in` the list with every meant value replaced — if there is one. */
function gemeintFuer(f: RecordFilter, vorhanden: string[]): string | string[] | undefined {
  if (f.op === 'eq' && !Array.isArray(f.value)) {
    return gemeinterWert(String(f.value ?? ''), vorhanden) ?? undefined;
  }
  if (f.op === 'in' && Array.isArray(f.value)) {
    const werte = f.value.map(String);
    const neu = werte.map((w) => gemeinterWert(w, vorhanden) ?? w);
    return neu.some((w, i) => w !== werte[i]) ? neu : undefined;
  }
  return undefined;
}

const gleicherWert = (a: string | string[], b: string | string[]): boolean =>
  JSON.stringify(a) === JSON.stringify(b);

/**
 * Replaces each filter whose value was meant differently (ADR 0603) by the existing value, in the
 * same order. `rest` are the missing values that stay missing — the caller queries again with
 * `where` and reports `angeglichen`.
 */
export function angleichen(
  where: RecordFilter[],
  fehlend: FehlenderWert[]
): { where: RecordFilter[]; angeglichen: Angleichung[]; rest: FehlenderWert[] } {
  const angeglichen: Angleichung[] = [];
  const neu = where.map((f) => {
    const m = fehlend.find(
      (x) => x.gemeint !== undefined && x.field === f.field && gleicherWert(x.value, anzeigeWert(f))
    );
    if (!m?.gemeint || (f.op !== 'eq' && f.op !== 'in')) return f;
    if (!angeglichen.some((a) => a.field === m.field && gleicherWert(a.statt, m.value))) {
      angeglichen.push({ field: m.field, value: m.gemeint, statt: m.value });
    }
    return { ...f, value: m.gemeint };
  });
  return { where: neu, angeglichen, rest: fehlend.filter((x) => x.gemeint === undefined) };
}

/** For a released view (`query_view`): `record` and local SQL sources, through their paged path. */
export async function fehlendeFilterwerte(p: Pruefung): Promise<FehlenderWert[]> {
  if (p.type !== 'record' && p.type !== 'sql') return [];
  return pruefeFilterwerte({
    where: p.where,
    personal: p.personal,
    zaehle: (f) => zaehleInAnsicht(p, f),
    werte: (field, limit) => werteInAnsicht(p, field, limit),
  });
}

/**
 * Finds the filters of a query with 0 hits whose value does not occur in the source. Never throws:
 * the feedback is an addition — if it fails, the answer stays as it was.
 */
export async function pruefeFilterwerte(p: Filterpruefung): Promise<FehlenderWert[]> {
  const kandidaten = p.where.filter(geprueft).slice(0, MAX_GEPRUEFT);
  const out: FehlenderWert[] = [];
  for (const f of kandidaten) {
    try {
      // With a single filter the whole query is this filter — it already found nothing.
      const allein = p.where.length === 1 ? 0 : await p.zaehle(f);
      if (allein !== 0) continue;
      const eintrag: FehlenderWert = { field: f.field, value: anzeigeWert(f) };
      if (!p.personal.has(f.field)) {
        const vorhanden = await p.werte(f.field, MAX_ABGLEICH + 1);
        if (vorhanden) {
          // The values are data from the view: the same hardening as rows (ADR 0103).
          const { rows } = guardRows(
            vorhanden.slice(0, MAX_WERTE).map((v) => ({ v: v.slice(0, MAX_WERT_LAENGE) }))
          );
          eintrag.vorhanden = rows.map((r) => String(r['v']));
          if (vorhanden.length > MAX_WERTE) eintrag.weitere = true;
          // Only a complete list can say that one value is the only one meant.
          const gemeint = vorhanden.length <= MAX_ABGLEICH ? gemeintFuer(f, vorhanden) : undefined;
          if (gemeint !== undefined) eintrag.gemeint = gemeint;
        }
      }
      out.push(eintrag);
    } catch {
      // Feedback is optional; the query itself has already succeeded.
    }
  }
  return out;
}

/** A value as the model reads it: quoted and escaped, so that it cannot leave its quotes. */
const zitat = (v: string): string => JSON.stringify(v);
const zitate = (v: string | string[]): string =>
  Array.isArray(v) ? v.map(zitat).join(', ') : zitat(v);

/**
 * The sentence for the model about an adjusted value (ADR 0603, English — ADR 0591): which value was
 * queried instead of which, so that the answer names the right one.
 */
export function angeglichenHinweis(angeglichen: Angleichung[]): string {
  const teile = angeglichen.map(
    (a) => `${a.field} = ${zitate(a.statt)} does not occur, queried with ${zitate(a.value)} instead`
  );
  return (
    `Filter value adjusted: ${teile.join('; ')} (the same apart from case or spacing). ` +
    'The result is for the existing value.'
  );
}

/**
 * The sentence for the model (English, like every server text — ADR 0591): what was not found,
 * what exists, and that 0 does not mean “none” here.
 */
export function fehlendeWerteHinweis(fehlend: FehlenderWert[]): string {
  const teile = fehlend.map((f) => {
    const wert = zitate(f.value);
    const vorhanden =
      f.vorhanden === undefined
        ? ''
        : f.vorhanden.length === 0
          ? ' (the field is empty everywhere)'
          : ` (existing values: ${f.vorhanden.map(zitat).join(', ')}${f.weitere ? ', and more' : ''})`;
    return `${f.field} = ${wert} does not occur${vorhanden}`;
  });
  return (
    `0 hits because a filter value does not occur: ${teile.join('; ')}. ` +
    '0 does not mean "none" here. Query again with an existing value, or say that the value ' +
    'does not occur.'
  );
}

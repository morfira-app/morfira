import type { RecordField } from '@morfira/zod-schemas';

/**
 * Sample records from a collection schema (data model assistant, phase 5) — **pure**.
 *
 * The difference between an empty table and one that looks like your own data
 * decides whether someone trusts their freshly built app. That is exactly what these rows are
 * for: to look at, not to keep.
 *
 * **Deterministic instead of via LLM.** A language model would invent nicer names, but it costs a
 * network call, is not reproducible and is not available at all in an air-gap installation —
 * a bad deal for filler. The values here instead follow the
 * **field name** (a field named `email` gets an address, `betrag` a number with decimals),
 * which in practice delivers most of the effect.
 *
 * Every generated record carries a key with `SAMPLE_KEY_PREFIX` — by that the
 * caller recognizes them again and can remove them in one go.
 */

/** Key prefix of the sample data — their only marking (no schema change needed). */
export const SAMPLE_KEY_PREFIX = 'sample-';

/** Word lists per detected field meaning. Deliberately neutral and obviously artificial. */
const WORDS: Array<{ match: RegExp; values: string[] }> = [
  { match: /(^|_)(email|mail)($|_)/, values: ['kontakt@beispiel.de', 'info@muster-ag.de'] },
  { match: /(^|_)(telefon|phone|tel)($|_)/, values: ['+49 30 1234567', '+49 89 7654321'] },
  {
    match: /(^|_)(firma|unternehmen|company|kunde|lieferant)($|_)/,
    values: ['Muster GmbH', 'Beispiel AG', 'Musterhandel KG'],
  },
  {
    match: /(^|_)(name|vorname|nachname|ansprechpartner)($|_)/,
    values: ['Alex Beispiel', 'Kim Muster', 'Chris Vorlage'],
  },
  { match: /(^|_)(stadt|ort|city)($|_)/, values: ['Berlin', 'Hamburg', 'Köln'] },
  { match: /(^|_)(strasse|street|adresse)($|_)/, values: ['Musterweg 1', 'Beispielallee 42'] },
  { match: /(^|_)(plz|zip)($|_)/, values: ['10115', '20095', '50667'] },
  { match: /(^|_)(land|country)($|_)/, values: ['Deutschland', 'Österreich'] },
  {
    match: /(^|_)(titel|bezeichnung|betreff|thema)($|_)/,
    values: ['Beispiel-Vorgang', 'Musterauftrag', 'Testeintrag'],
  },
  {
    match: /(^|_)(beschreibung|notiz|kommentar|bemerkung|text)($|_)/,
    values: ['Beispieldaten zum Ausprobieren — können gefahrlos gelöscht werden.'],
  },
  { match: /(^|_)(nummer|nr|kennung|code)($|_)/, values: ['A-1001', 'A-1002', 'A-1003'] },
];

/** Number pattern by field name: monetary amounts look different from piece counts. */
function numberFor(name: string, index: number): number {
  if (/(^|_)(betrag|preis|summe|umsatz|kosten|wert)($|_)/.test(name)) {
    return Number((49.9 + index * 137.45).toFixed(2));
  }
  if (/(^|_)(anzahl|menge|stueck|count)($|_)/.test(name)) return index + 1;
  if (/(^|_)(prozent|rabatt|quote)($|_)/.test(name)) return (index * 7) % 100;
  return index + 1;
}

function textFor(field: RecordField, index: number): string {
  const name = field.name.toLowerCase();
  for (const entry of WORDS) {
    if (entry.match.test(name)) return entry.values[index % entry.values.length]!;
  }
  const label = field.label ?? field.name;
  return `${label} ${index + 1}`;
}

/** ISO date relative to a passed reference date (the caller determines “today”). */
function dateFor(today: Date, index: number): string {
  const d = new Date(today.getTime());
  d.setDate(d.getDate() - index * 3);
  return d.toISOString().slice(0, 10);
}

export interface SampleOptions {
  /** Reference date for date values — as a parameter, so that generation stays testable. */
  today: Date;
  /**
   * Existing keys per target collection for reference fields. Without an entry the field stays empty:
   * An invented reference would point into nothing and be worse than an empty cell.
   */
  referenceKeys?: Record<string, string[]>;
}

/** A sample value for a field — `undefined` means “omit the field”. */
function valueFor(field: RecordField, index: number, opts: SampleOptions): unknown {
  switch (field.type) {
    case 'number':
      return numberFor(field.name.toLowerCase(), index);
    case 'boolean':
      return index % 2 === 0;
    case 'date':
      return dateFor(opts.today, index);
    case 'datetime':
      return `${dateFor(opts.today, index)}T09:${String((index * 7) % 60).padStart(2, '0')}:00Z`;
    case 'select': {
      const options = field.options ?? [];
      return options.length > 0 ? options[index % options.length] : undefined;
    }
    case 'reference': {
      const keys = opts.referenceKeys?.[field.reference?.collection ?? ''] ?? [];
      return keys.length > 0 ? keys[index % keys.length] : undefined;
    }
    default:
      return textFor(field, index);
  }
}

export interface SampleRecord {
  recordKey: string;
  data: Record<string, unknown>;
}

/**
 * Generates `count` sample records for the schema. Fields for which there is no sensible value
 * (selection without options, reference without an existing target) are left out — an invented value would be
 * worse than an empty field, because on the first save it would fail validation.
 */
export function buildSampleRecords(
  fields: RecordField[],
  count: number,
  opts: SampleOptions
): SampleRecord[] {
  return Array.from({ length: count }, (_, index) => {
    const data: Record<string, unknown> = {};
    for (const field of fields) {
      const value = valueFor(field, index, opts);
      if (value !== undefined) data[field.name] = value;
    }
    return { recordKey: `${SAMPLE_KEY_PREFIX}${index + 1}`, data };
  });
}

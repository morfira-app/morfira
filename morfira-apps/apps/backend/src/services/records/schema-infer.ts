import type { RecordFieldType } from '@morfira/zod-schemas';
import {
  coercionRate,
  COERCION_THRESHOLD,
  parseLocalDatetime,
  type SourceFormat,
} from './locale-coerce.js';

/**
 * Schema inference (data model assistant, phase 1): proposes a typed collection schema from sample rows — the uploaded
 * CSV/XLSX/JSON file via `parse-table` — or from the columns of a foreign table
 * (`introspectSchema`). **Pure and without DB access**: the
 * result is a suggestion, not a write; whoever accepts it calls `saveCollectionSchema`.
 *
 * The guideline is losslessness instead of ambition: when in doubt, `text`. A type that turns out too narrow rejects
 * real rows on the later import, one that is too wide only costs check strictness — and that can
 * be tightened once a human has seen the column. What stands out (localized numbers, a
 * date in German format, a few deviating values) therefore travels along as a `note` instead of
 * tightening the type.
 */

/** Share of the non-empty values that must fit a type for it to be suggested. */
const TYPE_THRESHOLD = 0.95;
/** From this many rows on, “all values distinct”/“never empty” are more than coincidence. */
const MIN_ROWS_FOR_STRUCTURE = 5;
/** Maximum number of rows evaluated — beyond that it is capped (and that is reported). */
const SAMPLE_LIMIT = 1000;
/** `select` only with few distinct values … */
const MAX_SELECT_OPTIONS = 20;
/** … which at the same time make up a small share of the rows (otherwise every column is a selection). */
const MAX_SELECT_RATIO = 0.3;

/** An inferred field — shape of `RecordField`, supplemented with the origin for display. */
export interface InferredField {
  name: string;
  label: string;
  type: RecordFieldType;
  required?: boolean;
  options?: string[];
  /** Target of a detected relationship (`type: 'reference'`) — from a foreign key of the source. */
  reference?: { collection: string; display?: string };
  /**
   * Source format of the origin (ADR 0079). If it is set here, `type` is reachable **only with** this
   * reshaping: the inferrer suggests `number` *because* the import translates “1.234,56 €”.
   * Schema and import thus come from one source — if the inferrer suggested `number`
   * and the import left the text as it is, every row would fail.
   */
  sourceFormat?: SourceFormat;
}

/** Anomaly for a field (or for the whole suggestion if `field` is missing). */
export interface InferenceNote {
  field?: string;
  /**
   * English plain text — the build agent reads it (`infer_collection_schema`), and its wording stays
   * stable (Mehrsprachigkeit AP9).
   */
  message: string;
  /**
   * The same note for the schema editor (ADR 0591): a key under `schemaEditor.inferNotes` in the
   * frontend's language files, with `messageParams` for its placeholders.
   */
  messageKey?: string;
  messageParams?: Record<string, string | number>;
}

/** A note with its English text and its key for the interface (ADR 0591). */
export function inferNote(
  key: string,
  message: string,
  params?: Record<string, string | number>,
  field?: string
): InferenceNote {
  return {
    ...(field !== undefined ? { field } : {}),
    message,
    messageKey: `schemaEditor.inferNotes.${key}`,
    ...(params ? { messageParams: params } : {}),
  };
}

export interface SchemaInference {
  fields: InferredField[];
  /** Column that offers itself as a natural key — a **suggestion**, not set. */
  keyFieldCandidate?: string;
  notes: InferenceNote[];
  /** Number of rows evaluated (after the cap). */
  sampledRows: number;
}

// ── Feldnamen ───────────────────────────────────────────────────────────────────

const UMLAUTS: Array<[RegExp, string]> = [
  [/ä/g, 'ae'],
  [/ö/g, 'oe'],
  [/ü/g, 'ue'],
  [/ß/g, 'ss'],
];

/**
 * Column heading → field identifier: lowercase, ASCII, `_` instead of separators. Field names
 * appear in tokens (`${row.kunden_nr}`) — a hyphen or space silently breaks the path
 * there. The original text is kept as `label`, so nothing is lost.
 */
export function normalizeFieldName(header: string, fallbackIndex = 0): string {
  let out = header.trim().toLowerCase();
  for (const [pattern, replacement] of UMLAUTS) out = out.replace(pattern, replacement);
  // Reduce remaining diacritics (é, ñ, å …) to the base letter.
  out = out.normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  out = out.replace(/[^a-z0-9]+/g, '_').replace(/^_+|_+$/g, '');
  if (out.length === 0) return `feld_${fallbackIndex + 1}`;
  // A leading character must be a letter, so that the name stays an identifier.
  if (/^[0-9]/.test(out)) out = `f_${out}`;
  return out.slice(0, 100);
}

/** Resolve name collisions after normalization (“Nr.” and “Nr” → `nr`, `nr_2`). */
function uniqueName(name: string, taken: Set<string>): string {
  if (!taken.has(name)) return name;
  for (let i = 2; ; i += 1) {
    const candidate = `${name}_${i}`.slice(0, 100);
    if (!taken.has(candidate)) return candidate;
  }
}

// ── Werte-Klassifikation ────────────────────────────────────────────────────────

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}$/;
const ISO_DATETIME_RE = /^\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}/;
/** German/European date: 3.7.2026, 03.07.2026, 3/7/2026. */
const LOCAL_DATE_RE = /^\d{1,2}[./]\d{1,2}[./]\d{2,4}$/;
const BOOL_TRUE = new Set(['true', 'ja', 'yes', 'wahr', 'x']);
const BOOL_FALSE = new Set(['false', 'nein', 'no', 'falsch']);
/** Number with thousands dot and/or decimal comma, optionally currency/percent: “1.234,56 €”. */
const LOCAL_NUMBER_RE = /^[-+]?(\d{1,3}(\.\d{3})+|\d+)(,\d+)?\s*(€|%|EUR|CHF)?$/i;

/** Empty = missing. `0` and `false` are values, not missing. */
function isBlank(value: unknown): boolean {
  return (
    value === null || value === undefined || (typeof value === 'string' && value.trim() === '')
  );
}

function asText(value: unknown): string {
  return typeof value === 'string' ? value.trim() : String(value);
}

function isBoolean(value: unknown): boolean {
  if (typeof value === 'boolean') return true;
  const s = asText(value).toLowerCase();
  // `1`/`0` deliberately NOT: a column “Anzahl” (count) with nothing but zeros and ones is a number.
  return BOOL_TRUE.has(s) || BOOL_FALSE.has(s);
}

function isPlainNumber(value: unknown): boolean {
  if (typeof value === 'number') return Number.isFinite(value);
  const s = asText(value);
  if (s === '') return false;
  return Number.isFinite(Number(s));
}

/** A number that only becomes one after reformatting (“1.234,56 €”) — detected, but not as `number`. */
function isLocalNumber(value: unknown): boolean {
  return typeof value === 'string' && LOCAL_NUMBER_RE.test(value.trim()) && !isPlainNumber(value);
}

/** “03.07.2026 14:30” — date and time in German format. */
function isLocalDatetime(value: unknown): boolean {
  return typeof value === 'string' && parseLocalDatetime(value) !== null;
}

function isIsoDate(value: unknown): boolean {
  const s = asText(value);
  return ISO_DATE_RE.test(s) && !Number.isNaN(Date.parse(s));
}

function isIsoDatetime(value: unknown): boolean {
  const s = asText(value);
  return ISO_DATETIME_RE.test(s) && !Number.isNaN(Date.parse(s));
}

function isLocalDate(value: unknown): boolean {
  return typeof value === 'string' && LOCAL_DATE_RE.test(value.trim());
}

/** Share of the values that satisfy a predicate (empty list ⇒ 0). */
function ratio(values: unknown[], predicate: (v: unknown) => boolean): number {
  if (values.length === 0) return 0;
  return values.filter(predicate).length / values.length;
}

// ── Inference from sample rows ──────────────────────────────────────────────────

interface ColumnVerdict {
  type: RecordFieldType;
  options?: string[];
  notes: Array<{ key: string; message: string }>;
  /** Set only if `type` presupposes the reshaping on import (ADR 0079). */
  sourceFormat?: SourceFormat;
}

/**
 * Type of a column from its non-empty values. The order is deliberate: the narrowest type first,
 * `text` as lossless fallback.
 */
function classifyColumn(values: unknown[]): ColumnVerdict {
  const notes: ColumnVerdict['notes'] = [];

  if (ratio(values, isBoolean) >= TYPE_THRESHOLD) {
    // The inferrer recognizes `ja`/`nein` (yes/no), the write path knows only `true`/`false`/`1`/`0`. Without the
    // source format passed along, the `boolean` suggestion would be a trap: the import would fail
    // on exactly the column it generated (noticed in the browser acceptance).
    const nativ = values.every(
      (v) => typeof v === 'boolean' || ['true', 'false', '1', '0'].includes(asText(v).toLowerCase())
    );
    if (nativ) return { type: 'boolean', notes };
    notes.push({
      key: 'deBoolean',
      message: 'Yes/no values in German spelling ("ja"/"nein") — converted on import.',
    });
    return { type: 'boolean', sourceFormat: 'de-boolean', notes };
  }
  if (ratio(values, isPlainNumber) >= TYPE_THRESHOLD) return { type: 'number', notes };
  if (ratio(values, isIsoDatetime) >= TYPE_THRESHOLD) return { type: 'datetime', notes };
  if (ratio(values, isIsoDate) >= TYPE_THRESHOLD) return { type: 'date', notes };

  // Localized numbers/dates stay `text` — declared as `number`/`date`, the
  // write validation (“1.234,56 €” is not a number, “03.07.2026” not YYYY-MM-DD) would reject every row.
  // The hint names the type that would be right after reformatting the values.
  // Localized formats: the type follows the reshaping, not the raw text (ADR 0079). Until then
  // these columns were taken over as `text` — and the user lost calculating, sorting and
  // date filters until they reformatted the file in Excel.
  if (ratio(values, (v) => isLocalNumber(v) || isPlainNumber(v)) >= TYPE_THRESHOLD) {
    if (coercionRate(values, 'de-number') >= COERCION_THRESHOLD) {
      notes.push({
        key: 'deNumber',
        message:
          'Values in German number format (e.g. "1.234,56 €"). Converted to plain numbers on ' +
          'import; parentheses count as negative ((1.250,00) = -1250).',
      });
      return { type: 'number', sourceFormat: 'de-number', notes };
    }
    notes.push({
      key: 'deNumberMixed',
      message:
        'Values look like numbers in German format, but too many do not fit — kept as text so ' +
        'that no row is lost.',
    });
    return { type: 'text', notes };
  }
  if (ratio(values, (v) => isLocalDatetime(v)) >= TYPE_THRESHOLD) {
    if (coercionRate(values, 'de-datetime') >= COERCION_THRESHOLD) {
      notes.push({
        key: 'deDatetime',
        message: 'Values in the format DD.MM.YYYY hh:mm — converted to ISO on import.',
      });
      return { type: 'datetime', sourceFormat: 'de-datetime', notes };
    }
  }
  if (ratio(values, (v) => isLocalDate(v) || isIsoDate(v)) >= TYPE_THRESHOLD) {
    if (coercionRate(values, 'de-date') >= COERCION_THRESHOLD) {
      notes.push({
        key: 'deDate',
        message: 'Values in the format DD.MM.YYYY — converted to YYYY-MM-DD on import.',
      });
      return { type: 'date', sourceFormat: 'de-date', notes };
    }
    notes.push({
      key: 'deDateMixed',
      message: 'Values look like dates, but too many do not fit — kept as text.',
    });
    return { type: 'text', notes };
  }

  const distinct = new Set(values.map((v) => asText(v)));
  if (
    values.length >= MIN_ROWS_FOR_STRUCTURE &&
    distinct.size > 1 &&
    distinct.size <= MAX_SELECT_OPTIONS &&
    distinct.size / values.length <= MAX_SELECT_RATIO
  ) {
    return { type: 'select', options: [...distinct].sort(), notes };
  }

  return { type: 'text', notes };
}

/**
 * Schema suggestion from sample rows (column set = union of all row keys, so that a
 * column does not disappear just because the first row leaves it empty).
 */
export function inferSchemaFromRows(rows: Array<Record<string, unknown>>): SchemaInference {
  const notes: InferenceNote[] = [];
  const sample = rows.slice(0, SAMPLE_LIMIT);
  if (rows.length > sample.length) {
    notes.push(
      inferNote(
        'sampleCapped',
        `Only the first ${sample.length} of ${rows.length} rows evaluated — rare outliers further down are not considered.`,
        { sample: sample.length, total: rows.length }
      )
    );
  }
  if (sample.length === 0) return { fields: [], notes, sampledRows: 0 };

  const headers: string[] = [];
  for (const row of sample) {
    for (const key of Object.keys(row)) if (!headers.includes(key)) headers.push(key);
  }

  const taken = new Set<string>();
  const fields: InferredField[] = [];
  let keyFieldCandidate: string | undefined;

  headers.forEach((header, index) => {
    const raw = sample.map((r) => r[header]);
    const present = raw.filter((v) => !isBlank(v));
    const name = uniqueName(normalizeFieldName(header, index), taken);
    taken.add(name);

    if (present.length === 0) {
      fields.push({ name, label: header, type: 'text' });
      notes.push(
        inferNote(
          'emptyColumn',
          'The column is empty throughout the sample — type guessed (text).',
          undefined,
          name
        )
      );
      return;
    }

    const verdict = classifyColumn(present);
    const required = present.length === sample.length && sample.length >= MIN_ROWS_FOR_STRUCTURE;

    fields.push({
      name,
      label: header,
      type: verdict.type,
      ...(required ? { required: true } : {}),
      ...(verdict.options ? { options: verdict.options } : {}),
      ...(verdict.sourceFormat ? { sourceFormat: verdict.sourceFormat } : {}),
    });
    for (const n of verdict.notes) notes.push(inferNote(n.key, n.message, undefined, name));

    // Name the outliers: 3 of 200 values do not fit — that is the row the import would otherwise
    // throw first. Only report if the type checks at all (with `text` everything fits).
    if (verdict.type !== 'text' && verdict.type !== 'select') {
      const fits = fitPredicate(verdict.type);
      const off = present.filter((v) => !fits(v)).length;
      if (off > 0) {
        notes.push(
          inferNote(
            'valuesOff',
            `${off} of ${present.length} values do not fit the type "${verdict.type}" — validation rejects these rows on write.`,
            { off, total: present.length, type: verdict.type },
            name
          )
        );
      }
    }

    const distinct = new Set(present.map((v) => asText(v)));
    const allDistinct = distinct.size === present.length && present.length === sample.length;
    if (
      keyFieldCandidate === undefined &&
      allDistinct &&
      sample.length >= MIN_ROWS_FOR_STRUCTURE &&
      (verdict.type === 'text' || verdict.type === 'number')
    ) {
      keyFieldCandidate = name;
      notes.push(
        inferNote(
          'keyCandidate',
          'All values in the sample are distinct — the column suits as a natural key (keyField). Not set automatically.',
          undefined,
          name
        )
      );
    }
  });

  return {
    fields,
    ...(keyFieldCandidate !== undefined ? { keyFieldCandidate } : {}),
    notes,
    sampledRows: sample.length,
  };
}

/** Check predicate per inferred type — the same strictness that `validateAndCoerce` applies later. */
function fitPredicate(type: RecordFieldType): (value: unknown) => boolean {
  switch (type) {
    case 'boolean':
      return isBoolean;
    case 'number':
      return isPlainNumber;
    case 'date':
      return isIsoDate;
    case 'datetime':
      return isIsoDatetime;
    default:
      return () => true;
  }
}

// ── Inference from SQL columns (foreign table) ───────────────────────────────────

/**
 * `information_schema.data_type` → record field type. Deliberately via prefixes/substrings instead of a
 * complete dialect table: Postgres, MySQL and MSSQL name the same types slightly
 * differently (`character varying`, `varchar`, `nvarchar`), and everything unknown ends up
 * losslessly on `text`.
 */
export function sqlTypeToFieldType(dataType: string): RecordFieldType {
  const t = dataType.toLowerCase();
  if (t.includes('bool') || t === 'bit') return 'boolean';
  if (
    t.includes('int') ||
    t.includes('numeric') ||
    t.includes('decimal') ||
    t.includes('real') ||
    t.includes('double') ||
    t.includes('float') ||
    t.includes('money')
  ) {
    return 'number';
  }
  if (t.includes('timestamp') || t.includes('datetime')) return 'datetime';
  if (t === 'date') return 'date';
  return 'text';
}

/** Schema suggestion from the columns of a foreign table (`introspectSchema`). */
export function inferSchemaFromColumns(
  columns: Array<{ name: string; dataType: string }>
): SchemaInference {
  const taken = new Set<string>();
  const fields = columns.map((col, index) => {
    const name = uniqueName(normalizeFieldName(col.name, index), taken);
    taken.add(name);
    return { name, label: col.name, type: sqlTypeToFieldType(col.dataType) };
  });

  const notes: InferenceNote[] = [];
  if (fields.length > 0) {
    notes.push(
      inferNote(
        'fromColumnTypes',
        'Derived from the column types. Required fields, uniqueness and select values are not part of the type information — they stay open and are to be set by hand where needed.'
      )
    );
  }
  return { fields, notes, sampledRows: 0 };
}

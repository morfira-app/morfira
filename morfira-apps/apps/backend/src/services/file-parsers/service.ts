import type { PoolClient } from 'pg';
import type { ImportMode, OnInvalid, RecordField } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { resolveCollectionTable } from '../records/collection-table.js';
import {
  loadCollectionSchema,
  writeCollection,
  type ImportOutcome,
  type SeedRecord,
} from '../records/record-store.js';
import {
  coerceLocalValue,
  suggestSourceFormat,
  type SourceFormat,
  type SourceFormats,
} from '../records/locale-coerce.js';
import {
  applyColumnMapping,
  checkColumnMapping,
  suggestColumnMapping,
  type ColumnMapping,
} from '../records/column-mapping.js';
import { getFileParser } from './registry.js';
import { FileParseError, type FileParserOptions } from './types.js';
import './parsers/csv.js'; // self-registers the csv parser
import './parsers/json.js'; // self-registers the json parser
import './parsers/xlsx.js'; // self-registers the xlsx parser (ADR 0051)

/**
 * File import service: translates structured file text into seed records via the parser registry
 * and writes them transactionally into the app record store (ADR 0030) — adding or replacing, depending
 * on the mode (ADR 0077). The
 * upload mechanism (`application_resource`, R5) delivers the bytes; this service is
 * format-agnostic — new formats come in via `registerFileParser`, never through this code.
 */
export interface ImportOptions {
  /** Optional data field whose value serves as the natural `record_key` (instead of a UUID). */
  keyField?: string;
  /** Format settings (separator, header row …) — declared by the parser, passed through here. */
  formatOptions?: FileParserOptions;
  /** File column → field of the data model (empty value = omit the column). */
  columnMapping?: ColumnMapping;
  /**
   * How the import meets existing data (ADR 0077). **Without a value, `replace`** — the behavior
   * that has always applied. The default `upsert` sits at the request schema of the admin endpoint, not
   * here: the `import_file` action step calls without a mode, and a default at this point would
   * silently change the behavior of existing customer apps.
   */
  mode?: ImportMode;
  /** `skip` takes over the valid rows and names the rest in the report. Without a value `abort`. */
  onInvalid?: OnInvalid;
  /** Source formatting per field: "1.234,56 €" becomes a number on import (ADR 0079). */
  sourceFormats?: SourceFormats;
  /** Originator for the history (trigger, ADR 0211). */
  changedBy?: string;
  /**
   * Snapshot before replacing (ADR 0232) — set only by the import in Administration, never by the
   * `import_file` step: a nightly reconciliation would otherwise store the whole table every night.
   */
  snapshotBy?: string;
}

/**
 * An upsert without a key field cannot reconcile: every row would get a fresh UUID, and the
 * "reconciliation" would create the existing data a second time — the silent duplication that
 * this mode sets out to prevent.
 *
 * **It is forbidden anyway only on a filled collection.** Adding to an empty table
 * is the same as filling it, and that is the most common case of all: the first
 * Excel file into a new table. A mandatory key field would block exactly the
 * entry point this whole path is built for.
 */
export class ImportKeyFieldRequiredError extends Error {
  constructor() {
    super('upsert into a non-empty collection requires a key field');
    this.name = 'ImportKeyFieldRequiredError';
  }
}

/** Parses file text into seed records (without DB access) — purely testable; async because of binary parsers (xlsx). */
export async function parseFile(
  format: string,
  text: string,
  options?: FileParserOptions
): Promise<SeedRecord[]> {
  const parser = getFileParser(format);
  if (!parser) {
    throw new FileParseError('bad_structure', `unknown file format: ${format}`, {
      actual: format,
    });
  }
  return parser.parse(text, options);
}

/**
 * What the file yields — **without** writing it.
 *
 * Until now the import was a leap into the dark: you chose a file, pressed "Importieren" (Import),
 * and afterwards there was either a number or an error message. With a wrong separator
 * **neither** came — the import succeeded, and the table had a single column. This
 * preview is the answer: field names and the first rows, as the parser sees them.
 */
export interface ImportPreview {
  /** Columns **of the file** — the list that mapping is done against. */
  sourceFields: string[];
  /** Field names **after** mapping — what would actually be written. */
  fields: string[];
  /** Rows in total (after subtracting the header row). */
  rowCount: number;
  /** The first rows, already mapped — for a glance, not for going through. */
  rows: Array<Record<string, unknown>>;
  /** Complaints that do not prevent the import but are almost always a misunderstanding. */
  warnings: Array<{
    code: 'single_field' | 'unnamed_fields' | 'no_rows' | 'unmapped_columns' | 'missing_required';
    detail?: string;
  }>;
  /**
   * The data model of the target table and the mapping suggestion — only present if a
   * target table was named and a schema is stored for it.
   */
  target?: {
    collection: string;
    fields: Array<{ name: string; label?: string; type: string; required?: boolean }>;
    suggestion: ColumnMapping;
  };
  /**
   * What the import would do — **before** it does it (ADR 0077). Only present if the target table is
   * known; with `upsert` additionally only with a key field, because without a key there is no
   * "known" and no "new".
   */
  balance?: {
    mode: ImportMode;
    created: number;
    updated: number;
    /** Records that a `replace` would remove — the number that belongs in the confirmation. */
    removed: number;
    /** Rows of the file without a value in the key field: they would get a new UUID on every run. */
    keyless: number;
  };
  /**
   * What a transformation would make of the columns (ADR 0079) — per field the suggestion, how many
   * values it hits, and a sample pair raw value → result. Only with that is the decision
   * "transform or take over as text" a visible one, not a guessed one.
   */
  sourceFormatHints?: Array<{
    field: string;
    suggestion: SourceFormat;
    /** Share of the non-empty values that can be transformed (0…1). */
    rate: number;
    sample?: { raw: string; converted: string };
  }>;
}

const PREVIEW_ROWS = 10;

export interface PreviewOptions {
  formatOptions?: FileParserOptions;
  /** Target table — without it the preview cannot check against a data model. */
  collection?: string;
  appId?: number;
  /** Mapping already made; without a value the suggestion applies. */
  columnMapping?: ColumnMapping;
  /** Mode and key field — together they yield the balance (ADR 0077). */
  mode?: ImportMode;
  keyField?: string;
  /** Source formatting already chosen; without a value the preview shows the suggestion. */
  sourceFormats?: SourceFormats;
}

/**
 * Computes the balance of the preview without writing: how many of the rows would hit an existing
 * record, how many would be new — and how many would disappear on "alles ersetzen" (replace all).
 *
 * The number of records to be removed is **always** determined, also in `upsert` mode: it is
 * what the user has to know *before* switching to "alles ersetzen" (replace all).
 */
async function previewBalance(
  records: SeedRecord[],
  options: PreviewOptions
): Promise<ImportPreview['balance']> {
  const { appId, collection } = options;
  if (appId === undefined || !collection) return undefined;

  // ADR 0211: the collection is a table — if it does not exist yet, there is nothing to replace.
  const table = await resolveCollectionTable(pool, appId, collection);
  const existing = table
    ? await pool.query<{ count: string }>(`SELECT COUNT(*)::text AS count FROM ${table.ident}`)
    : { rows: [{ count: '0' }] };
  const removed = Number(existing.rows[0]?.count ?? 0);
  const mode = options.mode ?? 'upsert';

  // Without a key field every row is new — and the mode `upsert` is not allowed anyway. The
  // balance then only says what a `replace` would cost.
  if (!options.keyField) {
    return { mode, created: records.length, updated: 0, removed, keyless: 0 };
  }

  const keys: string[] = [];
  let keyless = 0;
  for (const rec of records) {
    const raw = rec.data[options.keyField];
    if (raw === undefined || raw === null || String(raw).length === 0) keyless += 1;
    else keys.push(String(raw));
  }

  const hit =
    keys.length > 0 && table
      ? await pool.query<{ record_key: string }>(
          `SELECT record_key FROM ${table.ident} WHERE record_key = ANY($1::text[])`,
          [keys]
        )
      : { rows: [] as Array<{ record_key: string }> };

  const known = new Set(hit.rows.map((r) => r.record_key));
  // Same counting as when writing: if a second row hits the same key, it is
  // an update — otherwise the preview would promise a growth that the import does not deliver.
  const seen = new Set<string>();
  let created = 0;
  let updated = 0;
  for (const key of keys) {
    if (known.has(key) || seen.has(key)) updated += 1;
    else {
      created += 1;
      seen.add(key);
    }
  }

  return { mode, created: created + keyless, updated, removed, keyless };
}

/**
 * For each column: is a transformation worthwhile, and what would it look like? The suggestion comes from the same
 * threshold as in the derivation; a choice already made wins over the suggestion.
 */
function buildSourceFormatHints(
  records: SeedRecord[],
  chosen: SourceFormats | undefined
): NonNullable<ImportPreview['sourceFormatHints']> {
  const fields: string[] = [];
  for (const rec of records) {
    for (const key of Object.keys(rec.data)) if (!fields.includes(key)) fields.push(key);
  }

  const hints: NonNullable<ImportPreview['sourceFormatHints']> = [];
  for (const field of fields) {
    const values = records.map((r) => r.data[field]);
    const suggestion = chosen?.[field] ?? suggestSourceFormat(values);
    if (suggestion === 'none') continue;

    // The sample pair is the actual evidence: "1.234,56 € → 1234.56" answers the question
    // a percentage leaves open — namely whether the result is what was wanted.
    const rawSample = values.find(
      (v) => typeof v === 'string' && v.trim() !== '' && coerceLocalValue(v, suggestion).ok
    );
    const converted = rawSample === undefined ? undefined : coerceLocalValue(rawSample, suggestion);
    hints.push({
      field,
      suggestion,
      rate: coercionRateOf(values, suggestion),
      ...(rawSample !== undefined && converted?.ok
        ? { sample: { raw: String(rawSample), converted: String(converted.value) } }
        : {}),
    });
  }
  return hints;
}

/** Share of transformable values — like `coercionRate`, but without tying the import to the threshold. */
function coercionRateOf(values: readonly unknown[], format: SourceFormat): number {
  const present = values.filter(
    (v) => !(v === null || v === undefined || (typeof v === 'string' && v.trim() === ''))
  );
  if (present.length === 0) return 0;
  return present.filter((v) => coerceLocalValue(v, format).ok).length / present.length;
}

export async function previewFile(
  format: string,
  text: string,
  options: PreviewOptions = {}
): Promise<ImportPreview> {
  const parsed = await parseFile(format, text, options.formatOptions);
  const sourceFields: string[] = [];
  for (const rec of parsed) {
    for (const key of Object.keys(rec.data))
      if (!sourceFields.includes(key)) sourceFields.push(key);
  }

  // The data model of the target table — the reference against which anything can "match" at all.
  let schemaFields: RecordField[] = [];
  if (options.appId !== undefined && options.collection) {
    const schema = await loadCollectionSchema(pool, options.appId, options.collection);
    schemaFields = schema?.fields ?? [];
  }

  const suggestion =
    schemaFields.length > 0 ? suggestColumnMapping(sourceFields, schemaFields) : {};
  const mapping = options.columnMapping ?? suggestion;
  const records = Object.keys(mapping).length > 0 ? applyColumnMapping(parsed, mapping) : parsed;

  const fields: string[] = [];
  for (const rec of records) {
    for (const key of Object.keys(rec.data)) if (!fields.includes(key)) fields.push(key);
  }

  const warnings: ImportPreview['warnings'] = [];
  // A single column with several rows is the telltale sign of the wrong separator.
  if (sourceFields.length === 1 && parsed.length > 0 && format !== 'json') {
    warnings.push({ code: 'single_field', detail: sourceFields[0] ?? '' });
  }
  if (parsed.length === 0) warnings.push({ code: 'no_rows' });
  const unnamed = sourceFields.filter((f) => /^feld_\d+$/.test(f));
  if (unnamed.length > 0 && unnamed.length === sourceFields.length) {
    warnings.push({ code: 'unnamed_fields', detail: String(sourceFields.length) });
  }

  // The comparison with the data model — exactly the view that was missing so far: a required field without a
  // source means that EVERY record is rejected, and only after pressing
  // "Importieren" (Import).
  if (schemaFields.length > 0) {
    const check = checkColumnMapping(sourceFields, mapping, schemaFields);
    if (check.unmapped.length > 0) {
      warnings.push({ code: 'unmapped_columns', detail: check.unmapped.join(', ') });
    }
    if (check.missingRequired.length > 0) {
      warnings.push({ code: 'missing_required', detail: check.missingRequired.join(', ') });
    }
  }

  const balance = await previewBalance(records, options);
  const sourceFormatHints = buildSourceFormatHints(records, options.sourceFormats);

  return {
    sourceFields,
    fields,
    rowCount: records.length,
    rows: records.slice(0, PREVIEW_ROWS).map((r) => r.data),
    warnings,
    ...(balance ? { balance } : {}),
    ...(sourceFormatHints.length > 0 ? { sourceFormatHints } : {}),
    ...(schemaFields.length > 0 && options.collection
      ? {
          target: {
            collection: options.collection,
            fields: schemaFields.map((f) => ({
              name: f.name,
              type: f.type,
              ...(f.label ? { label: f.label } : {}),
              ...(f.required ? { required: true } : {}),
            })),
            suggestion,
          },
        }
      : {}),
  };
}

/** Applies an optional `keyField`: lifts the data field into `recordKey`. */
function applyKeyField(records: SeedRecord[], keyField?: string): SeedRecord[] {
  if (!keyField) return records;
  return records.map((rec) => {
    const raw = rec.data[keyField];
    if (raw === undefined || raw === null || String(raw).length === 0) return rec;
    return { recordKey: String(raw), data: rec.data };
  });
}

/**
 * Imports file text as a complete collection on an **already open** transaction client
 * (no own BEGIN/COMMIT) — used by the `import_file` action step, which writes on the run transaction
 * client (commits only with the action). Returns the number of imported records.
 */
export async function importRecordsOnClient(
  client: PoolClient,
  appId: number,
  collection: string,
  format: string,
  text: string,
  opts: ImportOptions = {}
): Promise<ImportOutcome> {
  const mode = opts.mode ?? 'replace';
  if (mode === 'upsert' && !opts.keyField) {
    const table = await resolveCollectionTable(client, appId, collection);
    const filled = table
      ? await client.query(`SELECT 1 FROM ${table.ident} LIMIT 1`)
      : { rowCount: 0 };
    if ((filled.rowCount ?? 0) > 0) throw new ImportKeyFieldRequiredError();
  }

  // Order: read → map → lift key field. The key field names a field of the
  // **data model**, not a column of the file — after mapping it is what the user
  // saw in the selection.
  const parsed = await parseFile(format, text, opts.formatOptions);
  const mapped = opts.columnMapping ? applyColumnMapping(parsed, opts.columnMapping) : parsed;
  const records = applyKeyField(mapped, opts.keyField);
  return writeCollection(client, appId, collection, records, {
    mode,
    ...(opts.onInvalid ? { onInvalid: opts.onInvalid } : {}),
    ...(opts.sourceFormats ? { sourceFormats: opts.sourceFormats } : {}),
    ...(opts.changedBy ? { changedBy: opts.changedBy } : {}),
    ...(opts.snapshotBy ? { snapshotBy: opts.snapshotBy } : {}),
  });
}

/**
 * Imports file text into a collection and returns the **balance** (ADR 0077). Without `mode`
 * `replace` applies — the previous behavior.
 *
 * Partial import and abort both run in **one** transaction; `onInvalid` only decides whether
 * a violation rolls everything back or skips the row.
 */
export async function importRecordsFromFile(
  appId: number,
  collection: string,
  format: string,
  text: string,
  opts: ImportOptions = {}
): Promise<ImportOutcome> {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    const outcome = await importRecordsOnClient(client, appId, collection, format, text, opts);
    await client.query('COMMIT');
    return outcome;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

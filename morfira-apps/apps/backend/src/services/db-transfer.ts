import type {
  CollectionSchemaInput,
  DbTransferInput,
  DbTransferSource,
  RecordField,
  RecordFieldType,
} from '@morfira/zod-schemas';
import { collectionSchemaIssues } from '@morfira/zod-schemas';

import { pool } from '../db/pool.js';
import { AppError, nameVergeben } from '../middleware/error-handler.js';
import { queryConnector } from './connectors/index.js';
import { introspectSchema } from './schema-introspect.js';
import { audit } from './audit-service.js';
import { resolveCollectionTable } from './records/collection-table.js';
import { applyCollectionSchema } from './records/ddl.js';
import { writeCollection, type ImportOutcome } from './records/record-store.js';
import { RecordValidationError, validateAndCoerce } from './records/record-schema.js';

/**
 * Takeover from an external database (ADR 0233): a
 * table or reading query of a connected source into a table of the app. Reading goes through
 * the connector (`queryConnector` — read check, grant of global connectors), writing through the
 * record store (`writeCollection`, with a snapshot on "Ersetzen" (replace)). Only the parts in
 * between live here: mapping types, forming names, reshaping values.
 */

/** A takeover accepts no more rows — the drivers load a response entirely into memory. */
export const MAX_TRANSFER_ROWS = 100_000;

/** Rows in the preview. */
export const TRANSFER_SAMPLE_ROWS = 20;

type Dialect = 'postgres' | 'mysql' | 'mssql';

/**
 * Field type from the `data_type` of the standard catalog (spike V5, measured on MariaDB 11 and Postgres 16;
 * MSSQL per documentation). What is missing here becomes text — lossless, and the admin can change it.
 * `tinyint` stays a number: MySQL also reports `tinyint` for `BOOLEAN` (`tinyint(1)`), without the length.
 */
const TYPE_MAP: Record<string, RecordFieldType> = {
  int: 'number',
  integer: 'number',
  smallint: 'number',
  tinyint: 'number',
  mediumint: 'number',
  bigint: 'number',
  decimal: 'number',
  numeric: 'number',
  double: 'number',
  'double precision': 'number',
  float: 'number',
  real: 'number',
  money: 'number',
  smallmoney: 'number',
  boolean: 'boolean',
  bool: 'boolean',
  bit: 'boolean',
  date: 'date',
  datetime: 'datetime',
  datetime2: 'datetime',
  smalldatetime: 'datetime',
  datetimeoffset: 'datetime',
  timestamp: 'datetime',
  'timestamp without time zone': 'datetime',
  'timestamp with time zone': 'datetime',
};

export function fieldTypeOf(dataType: string | null | undefined): RecordFieldType {
  return TYPE_MAP[(dataType ?? '').toLowerCase()] ?? 'text';
}

/** Field type from a value — for queries whose column types no catalog names. */
export function fieldTypeFromValues(values: unknown[]): RecordFieldType {
  const present = values.filter((v) => v !== null && v !== undefined);
  if (present.length === 0) return 'text';
  if (present.every((v) => typeof v === 'boolean')) return 'boolean';
  if (present.every((v) => typeof v === 'number' || typeof v === 'bigint')) return 'number';
  if (present.every((v) => v instanceof Date)) {
    return present.every((v) => {
      const d = v as Date;
      return d.getHours() === 0 && d.getMinutes() === 0 && d.getSeconds() === 0;
    })
      ? 'date'
      : 'datetime';
  }
  return 'text';
}

const UMLAUTE: Record<string, string> = { ä: 'ae', ö: 'oe', ü: 'ue', ß: 'ss' };

/**
 * A field name from a source column name — by the field rule (ADR 0211: lowercase letters,
 * digits, `_`, letter first): `Firmen Name` → `firmen_name`, `KundenNr` → `kundennr`, `2019` →
 * `f_2019`. Duplicates are numbered.
 */
export function fieldNameOf(column: string, taken: Set<string>): string {
  let name = column
    .toLowerCase()
    .replace(/[äöüß]/g, (c) => UMLAUTE[c] ?? c)
    .normalize('NFKD')
    .replace(/[̀-ͯ]/g, '')
    .replace(/[^a-z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  if (!name) name = 'feld';
  if (!/^[a-z]/.test(name)) name = `f_${name}`;
  name = name.slice(0, 60);
  let candidate = name;
  for (let i = 2; taken.has(candidate) || ['record_key'].includes(candidate); i++) {
    candidate = `${name}_${i}`;
  }
  taken.add(candidate);
  return candidate;
}

/**
 * A value from the source, as the field check accepts it. A `DATE` comes from the drivers as a `Date`
 * at **local** midnight — via `toISOString()` that would be the previous day in Berlin (spike V5); hence
 * the local components. JSON objects become text, `Buffer` Base64.
 */
export function transferValue(value: unknown, type: RecordFieldType): unknown {
  if (value === null || value === undefined) return null;
  if (value instanceof Date) {
    if (Number.isNaN(value.getTime())) return null;
    if (type === 'date') {
      const p = (n: number) => String(n).padStart(2, '0');
      return `${value.getFullYear()}-${p(value.getMonth() + 1)}-${p(value.getDate())}`;
    }
    return value.toISOString();
  }
  if (Buffer.isBuffer(value)) return value.toString('base64');
  if (typeof value === 'bigint') return value.toString();
  if (typeof value === 'object') return JSON.stringify(value);
  if (type === 'text' && typeof value !== 'string') return String(value);
  return value;
}

interface ConnectorInfo {
  id: number;
  name: string;
  dialect: Dialect;
}

/** Name and dialect of the connector — visible to the app (own or global; the grant checks the reading). */
export async function connectorInfo(appId: number, connectorId: number): Promise<ConnectorInfo> {
  const res = await pool.query<{ id: number; name: string; type: string; dialect: string | null }>(
    `SELECT id, name, type, config->>'dialect' AS dialect FROM app.application_connector
      WHERE id = $1 AND (app_id = $2 OR app_id IS NULL) AND is_active = true`,
    [connectorId, appId]
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'CONNECTOR_NOT_FOUND', `Connector ${connectorId} not found`);
  const t = row.type === 'remote' ? (row.dialect ?? 'postgres') : row.type;
  const dialect: Dialect =
    t === 'mysql' || t === 'mariadb' ? 'mysql' : t === 'mssql' ? 'mssql' : 'postgres';
  return { id: row.id, name: row.name, dialect };
}

function quote(dialect: Dialect, ident: string): string {
  if (dialect === 'mysql') return `\`${ident.replace(/`/g, '``')}\``;
  if (dialect === 'mssql') return `[${ident.replace(/]/g, ']]')}]`;
  return `"${ident.replace(/"/g, '""')}"`;
}

function sourceSql(dialect: Dialect, source: DbTransferSource): string {
  if (source.kind === 'query') return source.sql;
  const name = source.schema
    ? `${quote(dialect, source.schema)}.${quote(dialect, source.name)}`
    : quote(dialect, source.name);
  return `SELECT * FROM ${name}`;
}

export interface SourceColumn {
  column: string;
  /** `data_type` of the source — `null` for queries (then from the values). */
  sourceType: string | null;
  fieldType: RecordFieldType;
}

export interface LoadedSource {
  connector: ConnectorInfo;
  columns: SourceColumn[];
  rows: Record<string, unknown>[];
}

/**
 * Reads the source entirely — after a count that aborts before loading if there are too many
 * rows. If the count fails (a query with `ORDER BY` is not a subquery in MSSQL), it
 * loads and checks afterwards.
 */
export async function loadSource(
  appId: number,
  connectorId: number,
  source: DbTransferSource
): Promise<LoadedSource> {
  const connector = await connectorInfo(appId, connectorId);
  const sql = sourceSql(connector.dialect, source);
  const tooMany = (n: number) =>
    new AppError(
      400,
      'TOO_LARGE',
      `${n} rows are too many for one transfer (max ${MAX_TRANSFER_ROWS}) — narrow the source with a query`
    );
  let counted: number | null = null;
  try {
    const n = (await queryConnector(
      appId,
      connectorId,
      `SELECT count(*) AS n FROM (${sql}) AS morfira_quelle`,
      []
    )) as Array<Record<string, unknown>>;
    const first = n[0] ?? {};
    counted = Number(first['n'] ?? first['N'] ?? Object.values(first)[0] ?? 0);
  } catch (err) {
    if (err instanceof AppError) throw err;
  }
  if (counted !== null && counted > MAX_TRANSFER_ROWS) throw tooMany(counted);
  const rows = (await queryConnector(appId, connectorId, sql, [])) as Record<string, unknown>[];
  if (rows.length > MAX_TRANSFER_ROWS) throw tooMany(rows.length);

  // Columns: for a table from the source's catalog (with type), otherwise from the rows.
  let columns: SourceColumn[] = [];
  if (source.kind === 'table') {
    const intro = await introspectSchema(appId, connectorId);
    const table = intro.tables.find(
      (t) => t.name === source.name && (!source.schema || t.schema === source.schema)
    );
    columns = (table?.columns ?? []).map((c) => ({
      column: c.name,
      sourceType: c.dataType,
      fieldType: fieldTypeOf(c.dataType),
    }));
  }
  if (columns.length === 0) {
    const names = rows.length > 0 ? Object.keys(rows[0]!) : [];
    columns = names.map((name) => ({
      column: name,
      sourceType: null,
      fieldType: fieldTypeFromValues(rows.slice(0, 200).map((r) => r[name])),
    }));
  }
  return { connector, columns, rows };
}

/**
 * A column qualifies as a key if it has a value in **all** rows and none is duplicated.
 * Otherwise a row without a key is created anew on every repetition — found in the
 * test environment: `id` (uuid) with an empty row doubled on the second run.
 */
export function isKeyCandidate(rows: Record<string, unknown>[], column: string): boolean {
  if (rows.length === 0) return true;
  const seen = new Set<string>();
  for (const row of rows) {
    const v = row[column];
    if (v === null || v === undefined || v === '') return false;
    const k = String(transferValue(v, 'text'));
    if (seen.has(k)) return false;
    seen.add(k);
  }
  return true;
}

/** The obvious key: `id`, then `…nr`/`…id`/`…key`/`…nummer` — only what qualifies as a key. */
export function suggestKeyColumn(
  columns: SourceColumn[],
  rows: Record<string, unknown>[]
): string | null {
  const ordered = [
    ...columns.filter((c) => c.column.toLowerCase() === 'id'),
    ...columns.filter(
      (c) => /(nr|id|key|nummer)$/i.test(c.column) && c.column.toLowerCase() !== 'id'
    ),
  ];
  return ordered.find((c) => isKeyCandidate(rows, c.column))?.column ?? null;
}

/** The proposed data model of a new table — one field per column. */
export function proposeSchema(
  columns: SourceColumn[],
  rows: Record<string, unknown>[] = []
): {
  schema: CollectionSchemaInput;
  mapping: Array<{ column: string; field: string }>;
  keyColumn: string | null;
} {
  const taken = new Set<string>();
  const fields: RecordField[] = [];
  const mapping: Array<{ column: string; field: string }> = [];
  for (const c of columns) {
    const name = fieldNameOf(c.column, taken);
    fields.push({ name, type: c.fieldType, ...(name !== c.column ? { label: c.column } : {}) });
    mapping.push({ column: c.column, field: name });
  }
  return { schema: { fields }, mapping, keyColumn: suggestKeyColumn(columns, rows) };
}

/** Mapping to an existing table: same name (by the field rule) or same label. */
export function suggestMapping(
  columns: SourceColumn[],
  fields: RecordField[]
): Array<{ column: string; field: string }> {
  const out: Array<{ column: string; field: string }> = [];
  for (const c of columns) {
    const norm = fieldNameOf(c.column, new Set());
    const hit =
      fields.find((f) => f.name === c.column || f.name === norm) ??
      fields.find((f) => (f.label ?? '').toLowerCase() === c.column.toLowerCase());
    if (hit) out.push({ column: c.column, field: hit.name });
  }
  return out;
}

export interface MappedRecords {
  records: Array<{ recordKey?: string; data: Record<string, unknown> }>;
  /** Rows without a key value — they are created anew on every repetition. */
  withoutKey: number;
  /** Rows whose key an earlier row already carried — the later one overwrites it. */
  duplicateKeys: number;
  /** Per field: how many values the field check rejects, and an example. */
  issues: Array<{
    field: string;
    column: string;
    /** `invalid` = the field check rejects; `precision` = digits would be lost as a number. */
    kind: 'invalid' | 'precision';
    count: number;
    example: string;
  }>;
}

/**
 * Reshapes the rows by the mapping and counts what the field check would reject — the same
 * check that applies on writing (`validateAndCoerce`), so that the preview promises nothing
 * that writing does not keep.
 */
export function mapRows(
  rows: Record<string, unknown>[],
  mapping: Array<{ column: string; field: string }>,
  schema: CollectionSchemaInput,
  keyColumn: string | undefined
): MappedRecords {
  const types = new Map(schema.fields.map((f) => [f.name, f.type]));
  const counts = new Map<
    string,
    { field: string; column: string; kind: 'invalid' | 'precision'; count: number; example: string }
  >();
  const note = (field: string, column: string, kind: 'invalid' | 'precision', v: unknown) => {
    const key = `${field}:${kind}`;
    const c = counts.get(key) ?? { field, column, kind, count: 0, example: String(v) };
    c.count += 1;
    counts.set(key, c);
  };
  const keys = new Set<string>();
  let withoutKey = 0;
  let duplicateKeys = 0;
  const records = rows.map((row) => {
    const data: Record<string, unknown> = {};
    for (const m of mapping) {
      const type = types.get(m.field);
      if (!type) continue;
      const v = transferValue(row[m.column], type);
      if (v === null) continue;
      try {
        validateAndCoerce(schema, { [m.field]: v }, { isInsert: false });
        // A number field is a JS number: more than 15 significant digits (int8/numeric arrive as
        // text) would be lost silently — the preview says so (test environment: …993 became …992).
        if (type === 'number' && typeof v === 'string' && significantDigits(v) > 15) {
          note(m.field, m.column, 'precision', v);
        }
      } catch (err) {
        if (!(err instanceof RecordValidationError)) throw err;
        note(m.field, m.column, 'invalid', v);
      }
      data[m.field] = v;
    }
    const key = keyColumn ? row[keyColumn] : undefined;
    if (key === null || key === undefined || key === '') {
      if (keyColumn) withoutKey += 1;
      return { data };
    }
    const recordKey = String(transferValue(key, 'text'));
    if (keys.has(recordKey)) duplicateKeys += 1;
    keys.add(recordKey);
    return { recordKey, data };
  });
  return {
    records,
    withoutKey,
    duplicateKeys,
    issues: [...counts.values()],
  };
}

/** Significant digits of a decimal number as text (`-0012.3400` → 4). */
export function significantDigits(text: string): number {
  return text.trim().replace(/^[-+]/, '').replace('.', '').replace(/^0+/, '').replace(/0+$/, '')
    .length;
}

/** The data model of an existing table of the app — `null` if there is none. */
export async function targetSchema(
  appId: number,
  collection: string
): Promise<CollectionSchemaInput | null> {
  const table = await resolveCollectionTable(pool, appId, collection);
  if (!table) return null;
  return {
    fields: table.schema.fields,
    ...(table.schema.keyField ? { keyField: table.schema.keyField } : {}),
  };
}

export interface TransferResult extends ImportOutcome {
  collection: string;
  tableCreated: boolean;
  withoutKey: number;
  duplicateKeys: number;
}

/**
 * Run a takeover — the same path for the dialog (ADR 0233) and the workflow step
 * `db_transfer` (regular reconcile, ADR 0242): read the source, create the table through the
 * DDL service if needed, write rows through the record store (snapshot on "Ersetzen" (replace)), log.
 *
 * `refuseEmptyReplace`: a reconcile whose source delivers **nothing** does not empty the table —
 * an empty response in an unattended run is more likely an error of the source than its state.
 */
export async function runTransfer(
  appId: number,
  input: DbTransferInput,
  opts: { username: string; workflowId?: number; refuseEmptyReplace?: boolean }
): Promise<TransferResult> {
  const { username } = opts;
  const started = Date.now();

  // Read first: if the source fails, no empty table should be left behind.
  const loaded = await loadSource(appId, input.connectorId, input.source);
  if (opts.refuseEmptyReplace && input.mode === 'replace' && loaded.rows.length === 0) {
    throw new AppError(
      409,
      'CONFLICT',
      'The source returned no rows — a scheduled "replace" does not empty the table'
    );
  }

  let schema = await targetSchema(appId, input.collection);
  let tableCreated = false;
  if (input.create) {
    if (schema) {
      throw nameVergeben(`A table '${input.collection}' already exists`, input.collection);
    }
    // The same checks as the data model dialog — the takeover path does not check more weakly.
    const blocking = collectionSchemaIssues(input.create).filter((i) => i.severity === 'error');
    if (blocking.length > 0) {
      throw new AppError(400, 'VALIDATION_ERROR', blocking.map((i) => i.message).join(' '), {
        issues: blocking,
      });
    }
    await applyCollectionSchema(appId, input.collection, input.create, {
      actor: { username, via: 'transfer' },
    });
    schema = input.create;
    tableCreated = true;
  }
  if (!schema) throw new AppError(404, 'NOT_FOUND', `Table '${input.collection}' does not exist`);

  const known = new Set(schema.fields.map((f) => f.name));
  const unknown = input.mapping.filter((m) => !known.has(m.field)).map((m) => m.field);
  if (unknown.length > 0) {
    throw new AppError(400, 'VALIDATION_ERROR', `Unknown fields: ${unknown.join(', ')}`);
  }

  const mapped = mapRows(loaded.rows, input.mapping, schema, input.keyColumn);
  const client = await pool.connect();
  let outcome: ImportOutcome;
  try {
    await client.query('BEGIN');
    outcome = await writeCollection(client, appId, input.collection, mapped.records, {
      mode: input.mode,
      // A takeover is existing data: what does not fit is named, the rest is not discarded.
      onInvalid: 'skip',
      changedBy: username,
      snapshotBy: username,
    });
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }

  await audit({
    appId,
    username,
    action: 'import',
    objectType: 'application_record',
    objectId: input.collection,
    after: {
      collection: input.collection,
      via: 'transfer',
      ...(opts.workflowId !== undefined ? { workflowId: opts.workflowId } : {}),
      connector: loaded.connector.name,
      source:
        input.source.kind === 'table'
          ? `${input.source.schema ? `${input.source.schema}.` : ''}${input.source.name}`
          : input.source.sql.slice(0, 500),
      mode: outcome.mode,
      total: outcome.total,
      created: outcome.created,
      updated: outcome.updated,
      ...(outcome.skipped > 0 ? { skipped: outcome.skipped } : {}),
      ...(outcome.removed > 0 ? { removed: outcome.removed } : {}),
      ...(outcome.snapshotId !== undefined ? { snapshotId: outcome.snapshotId } : {}),
      ...(tableCreated ? { tableCreated: true } : {}),
      ...(mapped.withoutKey > 0 ? { withoutKey: mapped.withoutKey } : {}),
      durationMs: Date.now() - started,
    },
  });
  return {
    collection: input.collection,
    tableCreated,
    withoutKey: mapped.withoutKey,
    duplicateKeys: mapped.duplicateKeys,
    ...outcome,
  };
}

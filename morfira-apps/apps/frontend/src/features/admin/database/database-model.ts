import type { RecordField, SqlQueryModel } from '@morfira/zod-schemas';

import { buildSql } from '../../sql/build-sql.js';
import { builderDialect, type SqlDialectId } from '../../sql/dialect.js';
import type { SchemaForeignKey, SchemaIntrospection, SchemaTable } from '../../sql/use-schema.js';

/**
 * The model of the “Datenbank” (database) workspace: which objects
 * an app's tree shows and what is derived from them. Pure — the components fetch the data,
 * here things are only sorted, mapped and built.
 */

/** How many rows the “Daten” (data) tab shows — like the preview of the table list. */
export const PREVIEW_ROWS = 25;

/** A rule of a field as a translation key with its values — for the “Regeln” (rules) column. */
export interface FieldRule {
  key: string;
  params?: Record<string, string | number>;
}

/**
 * What constrains a field, in the order in which it counts: key, required, unique,
 * index, auto value, reference, choice values. An index that uniqueness or key bring along
 * anyway is not named twice.
 */
export function fieldRules(f: RecordField, keyField: string | undefined): FieldRule[] {
  const isKey = f.name === keyField;
  const rules: FieldRule[] = [];
  if (isKey) rules.push({ key: 'database.ruleKey' });
  if (f.required) rules.push({ key: 'database.ruleRequired' });
  if (f.unique && !isKey) rules.push({ key: 'database.ruleUnique' });
  if (f.indexed && !f.unique && !isKey) rules.push({ key: 'database.ruleIndexed' });
  if (f.auto) rules.push({ key: 'database.ruleAuto' });
  if (f.type === 'reference' && f.reference?.collection) {
    rules.push({ key: 'database.ruleReference', params: { target: f.reference.collection } });
  }
  if (f.type === 'select' && f.options?.length) {
    rules.push({ key: 'database.ruleOptions', params: { count: f.options.length } });
  }
  // Value bounds (ADR 0300) — as terse as the other rules.
  if (f.type === 'number' || f.type === 'date' || f.type === 'datetime') {
    const min = f.min === undefined ? undefined : String(f.min);
    const max = f.max === undefined ? undefined : String(f.max);
    if (min !== undefined && max !== undefined) {
      rules.push({ key: 'database.ruleRange', params: { min, max } });
    } else if (min !== undefined) rules.push({ key: 'database.ruleMin', params: { min } });
    else if (max !== undefined) rules.push({ key: 'database.ruleMax', params: { max } });
  }
  if (f.type === 'text' && f.maxLength !== undefined) {
    rules.push({ key: 'database.ruleMaxLength', params: { count: f.maxLength } });
  }
  return rules;
}

/** An object in the tree. The own tables and queries can be changed here, everything else is only read. */
export type DbObject =
  | { kind: 'table'; name: string; count: number }
  | { kind: 'query'; name: string; aktiv: boolean }
  | {
      kind: 'foreign';
      schema: string;
      name: string;
      appName: string | null;
      recht: string;
      isView: boolean;
    }
  | {
      kind: 'external';
      connectorId: number;
      connectorName: string;
      dialect?: SqlDialectId;
      schema: string;
      name: string;
      isView: boolean;
    }
  | { kind: 'console' }
  | ({ kind: 'snapshot' } & SnapshotInfo);

/** A snapshot in the trash (ADR 0232) — as `GET …/snapshots` delivers it. */
export interface SnapshotInfo {
  id: number;
  collection: string;
  reason: 'drop' | 'replace' | 'schema_loss' | 'truncate' | 'console' | 'backup' | 'rows_restore';
  rowCount: number;
  fieldCount: number;
  createdBy: string | null;
  createdAt: string;
  expiresAt: string;
  /** Fetched from a backup (ADR 0240): its name. */
  source?: string | null;
}

/**
 * The name under which a snapshot is suggested to come back: the old one if it is free (the
 * deleted table), otherwise `<name>_wiederhergestellt` (restored), with a counter if needed. The server checks
 * anyway — a view of the same name is known only to it.
 */
export function restoreTargetName(collection: string, taken: ReadonlySet<string>): string {
  if (!taken.has(collection)) return collection;
  const base = `${collection}_wiederhergestellt`;
  if (!taken.has(base)) return base;
  for (let i = 2; ; i++) if (!taken.has(`${base}_${i}`)) return `${base}_${i}`;
}

/** Stable key of an object — for the selection and as a React key. */
export function objectKey(o: DbObject): string {
  switch (o.kind) {
    case 'table':
      return `table:${o.name}`;
    case 'query':
      return `query:${o.name}`;
    case 'foreign':
      return `foreign:${o.schema}.${o.name}`;
    case 'external':
      return `external:${o.connectorId}:${o.schema}.${o.name}`;
    case 'console':
      return 'console';
    case 'snapshot':
      return `snapshot:${o.id}`;
  }
}

/** A grant of the app on a foreign schema (“Datenzugriff” (data access) tab, ADR 0217). */
export interface SchemaGrant {
  zielSchema: string;
  zielName: string | null;
  recht: string;
}

export interface ForeignSection {
  schema: string;
  appName: string | null;
  recht: string;
  tables: SchemaTable[];
}

/**
 * The shared foreign schemas with their tables. The introspection runs as the app's read role
 * and therefore sees only its own schema and the grants anyway (ADR 0216) — the mapping here
 * still takes only schemas for which a grant exists, so that `public` and the like do not appear as
 * “shared”. A schema with a grant but no visible table stays in: the
 * grant exists, and that should be visible.
 */
export function foreignSections(
  introspection: SchemaIntrospection | undefined,
  grants: SchemaGrant[]
): ForeignSection[] {
  const tables = introspection?.tables ?? [];
  return grants.map((g) => ({
    schema: g.zielSchema,
    appName: g.zielName,
    recht: g.recht,
    tables: tables
      .filter((tbl) => tbl.schema === g.zielSchema)
      .sort((a, b) => Number(a.kind === 'view') - Number(b.kind === 'view')),
  }));
}

/** The columns of an object from the introspection (for foreign and external tables). */
export function columnsOf(
  introspection: SchemaIntrospection | undefined,
  schema: string,
  name: string
): SchemaTable['columns'] {
  return (
    introspection?.tables.find((tbl) => tbl.schema === schema && tbl.name === name)?.columns ?? []
  );
}

export interface Relations {
  /** Columns of this table that point to another. */
  outgoing: SchemaForeignKey[];
  /** Columns of other tables that point to this one. */
  incoming: SchemaForeignKey[];
}

/** Relations of a table in both directions — from the foreign keys of the introspection. */
export function relationsOf(
  introspection: SchemaIntrospection | undefined,
  schema: string,
  table: string
): Relations {
  const fks = introspection?.foreignKeys ?? [];
  return {
    outgoing: fks.filter((fk) => fk.schema === schema && fk.table === table),
    incoming: fks.filter((fk) => fk.refSchema === schema && fk.refTable === table),
  };
}

/**
 * The preview query for foreign tables, queries and external sources — via `buildSql`, so that
 * quoting and row limit follow the dialect (`LIMIT` versus `TOP`). Own tables read via the
 * record store (`/sample`), not via this.
 */
export function previewSql(schema: string, name: string, dialect?: SqlDialectId): string {
  const model: SqlQueryModel = {
    from: { table: name, schema },
    joins: [],
    columns: [],
    filters: [],
    groupBy: [],
    orderBy: [],
    limit: PREVIEW_ROWS,
  };
  return buildSql(model, builderDialect(dialect));
}

/** An entry from `GET /api/admin/apps/:appId/audit` (columns as in the database). */
export interface AuditRow {
  id: number;
  username: string;
  action: string;
  object_type: string;
  object_id: string | null;
  before: Record<string, unknown> | null;
  after: Record<string, unknown> | null;
  created_at: string;
}

export interface HistoryLine {
  id: number;
  at: string;
  username: string;
  action: string;
  /** Entry point (`admin`/`agent`/`bundle`) — only logged since ADR 0229. */
  via?: string;
  /** The kinds of change with field, e.g. `field_added: jahr`. */
  changes: string[];
  lostValues?: number;
  deletedRecords?: number;
  /** Older entries (before ADR 0229) only know the number of fields. */
  fieldCount?: number;
  /** Export (phase 2): format and row count, aborted if applicable. */
  exportFormat?: string;
  exportRows?: number;
  exportAborted?: boolean;
}

function num(v: unknown): number | undefined {
  return typeof v === 'number' ? v : undefined;
}

/**
 * Turns a log entry into a row of the “Verlauf” (history) tab. Reads both forms: the
 * detailed one of the DDL service (ADR 0229: `via`, `changes`, fields) and the terse one before it
 * (`fieldCount`) — the history of an old table begins before ADR 0229.
 */
export function historyLine(row: AuditRow): HistoryLine {
  const data = row.after ?? row.before ?? {};
  const rawChanges = Array.isArray(data['changes']) ? data['changes'] : [];
  const changes = rawChanges.flatMap((c) => {
    if (!c || typeof c !== 'object') return [];
    const kind = (c as { kind?: unknown }).kind;
    const field = (c as { field?: unknown }).field;
    return typeof kind === 'string'
      ? [`${kind}${typeof field === 'string' ? `: ${field}` : ''}`]
      : [];
  });
  const via = data['via'];
  const lost = num(data['lostValues']);
  const deleted = num(data['deletedRecords']);
  const fieldCount = num(data['fieldCount']);
  const format = data['format'];
  const exportRows = row.action === 'export' ? num(data['rowCount']) : undefined;
  return {
    id: row.id,
    at: row.created_at,
    username: row.username,
    action: row.action,
    ...(typeof via === 'string' ? { via } : {}),
    changes,
    ...(lost !== undefined ? { lostValues: lost } : {}),
    ...(deleted !== undefined ? { deletedRecords: deleted } : {}),
    ...(fieldCount !== undefined ? { fieldCount } : {}),
    ...(row.action === 'export' && typeof format === 'string' ? { exportFormat: format } : {}),
    ...(exportRows !== undefined ? { exportRows } : {}),
    ...(row.action === 'export' && data['aborted'] === true ? { exportAborted: true } : {}),
  };
}

/** The log kinds under which the changes of a table appear (ADR 0229). */
export const TABLE_HISTORY_TYPES = [
  'application_record_schema',
  'application_record',
  'db_export',
] as const;

/** The log kinds of a saved query — changes and exports. */
export const QUERY_HISTORY_TYPES = ['application_saved_query', 'db_export'] as const;

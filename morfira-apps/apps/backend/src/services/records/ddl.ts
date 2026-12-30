import type { PoolClient } from 'pg';
import { nachweisSetzen } from './daten-lauf.js';
import pg from 'pg';
import type {
  CollectionSchemaInput,
  DependentQueriesMode,
  FieldRename,
  RecordField,
  SavedQueryInput,
  TypeConversionReading,
} from '@morfira/zod-schemas';
import {
  diffCollectionSchema,
  hasLimits,
  limitsKey,
  protectionWeakened,
  uniqueGroupKey,
  type SchemaChange,
} from '@morfira/zod-schemas';

import { ddlPool, pool } from '../../db/pool.js';
import {
  behalteBedeutung,
  keepFachregeln,
  keepProtection,
  collectionFachregeln,
  collectionMetaFields,
  collectionMetaJson,
  collectionProtection,
  collectionRowAccess,
  keepRowAccess,
  type CollectionMetaRaw,
  type CollectionProtection,
} from './collection-meta.js';
import {
  assertNichtGeerbt,
  assertZeilenregel,
  dropZeilen,
  syncSucheZeilen,
  syncZeilen,
  zeilenregelnNeuLesen,
} from './zeilenregeln.js';
import { logger } from '../../logger.js';
import { audit } from '../audit-service.js';
import {
  followFieldRenames,
  followTableRename,
  type AnchorFollow,
} from '../knowledge/anchor-follow.js';
import { AppError, nameVergeben } from '../../middleware/error-handler.js';
import {
  COLLECTION_NAME_PATTERN,
  FIXED_COLUMNS,
  columnIdent,
  constraintName,
  listCollectionTables,
  tableIdent,
  type StoredCollectionSchema,
} from './collection-table.js';
import { RecordValidationError } from './record-schema.js';
import {
  addRegeln,
  assertRegelnGueltig,
  dropRegeln,
  regelConstraint,
  syncAblauf,
} from './regeln.js';
import { haltloseRegeln, haltloseRegelnFehler, ohneRegeln } from './geerbte-regeln.js';
import {
  addZaehlregeln,
  assertZaehlregelnGueltig,
  dropZaehlregeln,
  zaehlregelSchluessel,
} from './zaehlregeln.js';
import { loadSnapshot, snapshotTable } from './snapshots.js';
import {
  analyseConversion,
  applyTypeConversion,
  chosenOutcome,
  readDistinctValues,
  type ColumnKind,
  type ReadingOutcome,
} from './type-conversion.js';
import {
  blockedUsages,
  scanCollectionUsages,
  writeUsages,
  type CollectionUsage,
} from './collection-usages.js';
import {
  DependentQueriesError,
  dependentViewsOf,
  deleteRows,
  dropViews,
  ensureAllSavedQueries,
  recreateViews,
  refreshViewSql,
  syncSavedQueriesOn,
  type DependentQuery,
} from './saved-queries.js';

/**
 * DDL service of the collections (ADR 0212): **saving the schema = changing the structure**, in one
 * transaction as the owner role (`ddlPool` → `app_owner`). The runtime role may not change structure;
 * apart from `services/app-schema.ts`, only this module uses `ddlPool` (guard).
 *
 * Columns, tables, foreign keys and triggers are created by the SQL functions from migration 170
 * (`app.collection_*`) — **one source** for the migration of existing data and every later change. Here
 * only the mapping “change → ALTER TABLE” stands:
 *
 * | Change | DDL |
 * |---|---|
 * | New field | `ADD COLUMN` (definition from `app.collection_column_sql`) |
 * | Field removed | `DROP COLUMN` — **only after confirmation** if values are in it |
 * | Renamed | `RENAME COLUMN` — the values move along |
 * | Type change | `ALTER COLUMN TYPE … USING` by reading (`type-conversion.ts`, ADR 0267); what does not fit becomes empty, after confirmation (O3) |
 * | Required / default | `SET/DROP NOT NULL`, `SET/DROP DEFAULT` — required with gaps is rejected |
 * | Unique / key field | `ADD/DROP CONSTRAINT … UNIQUE` |
 * | Choice values | `CHECK` new |
 * | Value limits (ADR 0300) | `CHECK` `grenze` new — rejected against existing data outside |
 * | Unique combination (ADR 0302) | `UNIQUE NULLS NOT DISTINCT` `gruppe` — rejected against duplicates |
 * | Reference | Foreign key new (O2) |
 *
 * **The service logs every change itself**: whoever
 * triggers it names itself as `DdlActor` — a required field, so that a future entry point (DDL translator,
 * takeover from a foreign database) cannot bypass the log either. The entry is created **after**
 * the COMMIT via the shared pool: an error while logging must not topple the change,
 * and inside the DDL transaction it would have silently rolled it back.
 */

const { escapeIdentifier } = pg;

type Db = Pick<PoolClient, 'query'>;

/** The column types per field type — the same mapping as `app.collection_column_type`. */
export function columnType(type: string): ColumnKind {
  switch (type) {
    case 'number':
      return 'numeric';
    case 'boolean':
      return 'boolean';
    case 'date':
      return 'date';
    case 'datetime':
      return 'timestamptz';
    default:
      return 'text';
  }
}

function assertFieldNames(schema: CollectionSchemaInput, collection: string): void {
  if (!COLLECTION_NAME_PATTERN.test(collection)) {
    throw new RecordValidationError([
      `collection '${collection}' is invalid — use lowercase letters, digits and _, starting with a letter`,
    ]);
  }
  const fixed = new Set<string>(FIXED_COLUMNS);
  for (const f of schema.fields) {
    if (!COLLECTION_NAME_PATTERN.test(f.name) || fixed.has(f.name)) {
      throw new RecordValidationError(
        [
          `${f.name}: invalid field name — use lowercase letters, digits and _, starting with a letter`,
        ],
        [{ field: f.name, code: 'invalid_name', message: `${f.name}: invalid field name` }]
      );
    }
  }
}

async function tableExists(db: Db, dbSchema: string, collection: string): Promise<boolean> {
  const res = await db.query<{ t: string | null; kind?: string }>(
    'SELECT to_regclass($1) AS t, (SELECT relkind FROM pg_class WHERE oid = to_regclass($1)) AS kind',
    [tableIdent(dbSchema, collection)]
  );
  // A saved query (view, ADR 0219) of the same name is not a table — it blocks the name.
  if (res.rows[0]?.kind === 'v') {
    throw nameVergeben(`'${collection}' is already a saved query of this app`, collection);
  }
  return Boolean(res.rows[0]?.t);
}

async function dbSchemaOf(db: Db, appId: number): Promise<string> {
  const res = await db.query<{ db_schema: string }>(
    'SELECT db_schema FROM app.application WHERE id = $1',
    [appId]
  );
  const s = res.rows[0]?.db_schema;
  if (!s) throw new RecordValidationError([`app ${appId} not found`]);
  return s;
}

/** Creates the table (migration 170 functions) — without foreign keys. */
async function createTable(
  db: Db,
  appId: number,
  dbSchema: string,
  collection: string,
  schema: CollectionSchemaInput
): Promise<void> {
  await db.query(`CREATE SCHEMA IF NOT EXISTS ${escapeIdentifier(dbSchema)}`);
  await db.query('SELECT app.collection_create_table($1, $2, $3, $4::jsonb, $5)', [
    appId,
    dbSchema,
    collection,
    JSON.stringify(schema.fields),
    schema.keyField ?? null,
  ]);
}

/**
 * The check condition of a field's value limits (ADR 0300) — `null` without limits. The limits are
 * checked beforehand (`collectionSchemaIssues`); they still go into the expression only as a literal.
 * Empty values satisfy every `CHECK` condition (`NULL` is not false) — required is a rule of its own.
 */
export function limitCheckSql(field: RecordField): string | null {
  if (!hasLimits(field)) return null;
  const col = columnIdent(field.name);
  const parts: string[] = [];
  if (field.type === 'text' && field.maxLength !== undefined) {
    parts.push(`char_length(${col}) <= ${Math.trunc(Number(field.maxLength))}`);
  }
  const cast =
    field.type === 'number'
      ? 'numeric'
      : field.type === 'date'
        ? 'date'
        : field.type === 'datetime'
          ? 'timestamptz'
          : null;
  if (cast) {
    if (field.min !== undefined) {
      parts.push(`${col} >= ${pg.escapeLiteral(String(field.min))}::${cast}`);
    }
    if (field.max !== undefined) {
      parts.push(`${col} <= ${pg.escapeLiteral(String(field.max))}::${cast}`);
    }
  }
  return parts.length > 0 ? `CHECK (${parts.join(' AND ')})` : null;
}

/**
 * Creates a field's limit constraint. Existing data outside the limits is counted **beforehand** and
 * rejected — after a failed `ALTER` the transaction would be aborted and no information
 * possible any more.
 */
async function addLimitConstraint(
  db: Db,
  table: string,
  collection: string,
  field: RecordField
): Promise<void> {
  const check = limitCheckSql(field);
  if (!check) return;
  const condition = check.slice('CHECK '.length);
  const outside = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM ${table} WHERE NOT ${condition}`
  );
  const count = Number(outside.rows?.[0]?.n ?? 0);
  if (count > 0) {
    // How many there are tells the human whether to fix the data or reconsider the limit.
    throw new RecordValidationError(
      [`${field.name}: ${count} records lie outside the new limits — fix them or widen the limits`],
      [
        {
          field: field.name,
          code: 'limit_violations',
          message: `${field.name}: ${count} records outside the limits`,
        },
      ]
    );
  }
  const name = escapeIdentifier(constraintName(collection, field.name, 'grenze'));
  await db.query(`ALTER TABLE ${table} ADD CONSTRAINT ${name} ${check}`);
}

/** Only the unique combinations from `meta` — for paths that do not pass on the meaning. */
function groupsOfMeta(meta: CollectionMetaRaw): Pick<CollectionSchemaInput, 'uniqueGroups'> {
  const g = collectionMetaFields(meta).uniqueGroups;
  return g ? { uniqueGroups: g } : {};
}

/** Name of a unique combination's constraint — from the sorted field names. */
function groupConstraint(collection: string, fields: readonly string[]): string {
  return escapeIdentifier(constraintName(collection, uniqueGroupKey(fields), 'gruppe'));
}

/**
 * Creates a unique combination (ADR 0302): `UNIQUE NULLS NOT DISTINCT` — empty values count
 * as equal. Duplicates in existing data are counted beforehand; `GROUP BY`
 * treats NULL exactly like the constraint, so the number matches what the `ALTER`
 * would fail on.
 */
async function addUniqueGroup(
  db: Db,
  table: string,
  collection: string,
  fields: readonly string[]
): Promise<void> {
  const cols = fields.map((f) => columnIdent(f)).join(', ');
  const dup = await db.query<{ n: string }>(
    `SELECT coalesce(sum(n), 0) AS n FROM (SELECT count(*) AS n FROM ${table} GROUP BY ${cols}
      HAVING count(*) > 1) d`
  );
  const count = Number(dup.rows?.[0]?.n ?? 0);
  if (count > 0) {
    const bound = fields.join(', ');
    throw new RecordValidationError(
      [`(${bound}): ${count} records share a combination — clean them up first`],
      [
        {
          field: fields[0]!,
          fields: [...fields],
          code: 'unique_group_duplicates',
          message: `(${bound}): ${count} records share a combination`,
          bound,
        },
      ]
    );
  }
  await db.query(
    `ALTER TABLE ${table} ADD CONSTRAINT ${groupConstraint(collection, fields)}
       UNIQUE NULLS NOT DISTINCT (${cols})`
  );
}

/**
 * Reconciles the unique combinations (ADR 0302). The old ones are read with the new names of
 * renamed fields; a combination in which a field was renamed gets its constraint anew
 * (the name hangs on the field names). Removed fields have had their constraint taken along by `DROP COLUMN … CASCADE`
 * already — `IF EXISTS` makes the tear-down afterwards harmless.
 */
async function syncUniqueGroups(
  db: Db,
  table: string,
  collection: string,
  before: CollectionSchemaInput,
  after: CollectionSchemaInput,
  newNameOf: (oldName: string) => string
): Promise<void> {
  const keep = new Set<string>();
  const neu = new Set((after.uniqueGroups ?? []).map((g) => uniqueGroupKey(g.fields)));
  for (const g of before.uniqueGroups ?? []) {
    const mapped = g.fields.map(newNameOf);
    const renamed = mapped.some((n, i) => n !== g.fields[i]);
    const key = uniqueGroupKey(mapped);
    if (neu.has(key) && !renamed) {
      keep.add(key);
      continue;
    }
    await db.query(
      `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${groupConstraint(collection, g.fields)}`
    );
  }
  for (const g of after.uniqueGroups ?? []) {
    if (keep.has(uniqueGroupKey(g.fields))) continue;
    await addUniqueGroup(db, table, collection, g.fields);
  }
}

/**
 * Align auto values with the state of the schema (ADR 0259, `app.collection_sync_auto`, migration 191):
 * trigger `morfira_auto` on/off, update the counter from existing data (a field with values continues counting
 * where it stands when switched over), counters of removed auto fields go. Reads the schema row —
 * so always **after** `saveSchemaRow`.
 */
async function syncAuto(
  db: Db,
  appId: number,
  dbSchema: string,
  collection: string
): Promise<void> {
  await db.query('SELECT app.collection_sync_auto($1, $2, $3)', [appId, dbSchema, collection]);
}

/**
 * Align lock/retention with the state of the schema (ADR 0320, `collection_sync_schutz`,
 * migration 211): trigger `morfira_schutz` on/off with the rule as an argument. Reads the schema row —
 * so always **after** `saveSchemaRow`.
 */
async function syncProtection(
  db: Db,
  appId: number,
  dbSchema: string,
  collection: string
): Promise<void> {
  await db.query('SELECT app.collection_sync_schutz($1, $2, $3)', [appId, dbSchema, collection]);
}

/** The rule as an argument of the SQL building blocks — `null` without a rule. */
function protectionCfg(p: CollectionProtection): string | null {
  if (!p.lock && !p.retention && !p.appendOnly) return null;
  return JSON.stringify({
    ...(p.lock ? { lock: p.lock } : {}),
    ...(p.retention ? { retention: p.retention } : {}),
    // “Append only” (ADR 0406) counts like locking every row — the same shape as migration 243.
    ...(p.appendOnly ? { appendOnly: true } : {}),
  });
}

/**
 * Protected rows of a table (ADR 0320): `loeschen` — must not go (locked without an
 * expired period, or under a retention duty); `aendern` — their content must not change.
 */
export async function protectedRows(
  db: Db,
  dbSchema: string,
  collection: string,
  p: CollectionProtection,
  art: 'loeschen' | 'aendern'
): Promise<number> {
  const cfg = protectionCfg(p);
  if (!cfg) return 0;
  const res = await db.query<{ n: string }>(
    'SELECT app.collection_geschuetzte_zeilen($1, $2, $3::jsonb, $4) AS n',
    [dbSchema, collection, cfg, art]
  );
  return Number(res.rows[0]?.n ?? 0);
}

/** The finding when a path fails on protected rows — code `protected_rows`, with a count. */
function protectedRowsError(n: number, message: string, field?: string): RecordValidationError {
  return new RecordValidationError(
    [message],
    [{ ...(field ? { field } : {}), code: 'protected_rows', message, bound: String(n) }]
  );
}

/** An error of the protection trigger (AK001/AK002) as a finding — otherwise the exception itself. */
function triggerProtectionError(err: unknown): unknown {
  const code = (err as { code?: string }).code;
  if (code !== 'AK001' && code !== 'AK002') return err;
  return protectedRowsError(1, String((err as Error).message));
}

/** Update the foreign keys of all collections of an app (idempotent; targets must exist). */
async function addForeignKeys(db: Db, appId: number, dbSchema: string): Promise<void> {
  const res = await db.query<{ collection: string; fields: unknown }>(
    'SELECT collection, fields FROM app.application_record_schema WHERE app_id = $1',
    [appId]
  );
  for (const row of res.rows) {
    if (!COLLECTION_NAME_PATTERN.test(row.collection)) continue;
    if (!(await tableExists(db, dbSchema, row.collection))) continue;
    await db.query('SELECT app.collection_add_foreign_keys($1, $2, $3::jsonb)', [
      dbSchema,
      row.collection,
      JSON.stringify(row.fields ?? []),
    ]);
  }
}

async function saveSchemaRow(
  db: Db,
  appId: number,
  collection: string,
  schema: CollectionSchemaInput
): Promise<void> {
  await db.query(
    `INSERT INTO app.application_record_schema (app_id, collection, fields, key_field, meta)
     VALUES ($1, $2, $3::jsonb, $4, $5::jsonb)
     ON CONFLICT (app_id, collection)
     DO UPDATE SET fields = EXCLUDED.fields, key_field = EXCLUDED.key_field, meta = EXCLUDED.meta,
                   updated_at = NOW()`,
    [
      appId,
      collection,
      JSON.stringify(schema.fields),
      schema.keyField ?? null,
      collectionMetaJson(schema),
    ]
  );
}

function isUniqueField(f: RecordField, schema: CollectionSchemaInput): boolean {
  return f.unique === true || schema.keyField === f.name;
}

/** An index of its own is worthwhile only where no unique one already brings it along. */
function wantsIndex(f: RecordField, schema: CollectionSchemaInput): boolean {
  return f.indexed === true && !isUniqueField(f, schema);
}

/** Name of a field's index — the same hash shape as the constraint names (63-character limit). */
function indexName(collection: string, field: string): string {
  return constraintName(collection, field, 'index');
}

function qualifiedIndex(dbSchema: string, collection: string, field: string): string {
  return `${escapeIdentifier(dbSchema)}.${escapeIdentifier(indexName(collection, field))}`;
}

/**
 * Creates the index in the schema transaction. Spike V3: 100,000 rows 0.1 s (number/date) to 0.9 s
 * (text), 1 million rows 1.2 s or 6.7 s — that is how long writing waits on the table, reading does not.
 * `CONCURRENTLY` (outside the transaction) would pay off only far beyond that.
 */
async function createIndex(
  db: Db,
  dbSchema: string,
  collection: string,
  field: string
): Promise<void> {
  await db.query(
    `CREATE INDEX IF NOT EXISTS ${escapeIdentifier(indexName(collection, field))}
       ON ${tableIdent(dbSchema, collection)} (${columnIdent(field)})`
  );
}

function optionsOf(f: RecordField): string[] {
  return f.type === 'select' ? (f.options ?? []) : [];
}

function referenceKey(f: RecordField): string {
  if (f.type !== 'reference' || !f.reference) return '';
  const r = f.reference as { collection: string; enforce?: boolean; onDelete?: string };
  if (r.enforce === false) return '';
  return `${r.collection}|${r.onDelete ?? 'restrict'}`;
}

/** How many rows carry a value in this field that the new type does not accept. */
async function countNonNull(db: Db, table: string, column: string): Promise<number> {
  const res = await db.query<{ n: string }>(
    `SELECT count(*) AS n FROM ${table} WHERE ${columnIdent(column)} IS NOT NULL`
  );
  return Number(res.rows[0]?.n ?? 0);
}

/** Who triggers a structure change and via which entry point — appears in the log. */
export interface DdlActor {
  username: string;
  /**
   * `admin` = data model dialog/API, `agent` = AI tool, `bundle` = import/version rollback,
   * `transfer` = takeover from an external database (ADR 0233), `ddl` = DDL translator (ADR 0237).
   */
  via: 'admin' | 'agent' | 'bundle' | 'transfer' | 'ddl';
  /** The AI run if an agent changes (ADR 0120). */
  runId?: number | null;
}

export interface ApplySchemaOptions {
  renames?: FieldRename[];
  /** Explicitly confirmed: values of removed fields and values that cannot be converted are lost. */
  confirmLoss?: boolean;
  /**
   * What happens to saved queries that hang on renamed, removed or retyped fields
   * (ADR 0219): `recreate` creates them anew after the change (Postgres follows a rename
   * itself), `drop` removes them. Without a choice → `DependentQueriesError` (409), nothing changed.
   */
  dependentQueries?: DependentQueriesMode;
  /**
   * Author of the snapshot before a confirmed loss (ADR 0232). Without it there is none —
   * only measuring (`measureOnly`) calls without, and that rolls everything back anyway.
   */
  snapshotBy?: string;
  /**
   * Meaning (ADR 0245): `keep` (default) takes over description, synonyms, value meanings,
   * unit and confidentiality from the previous schema where the new one names none — so a
   * path that knows nothing of meaning does not silently delete it. `replace` takes the schema literally:
   * the data model editor (it shows and maintains it) and the version rollback (it restores a state).
   */
  meanings?: 'keep' | 'replace';
  /**
   * Lock and retention (ADR 0320): `keep` (default) takes over the rules from the
   * previous schema where the new one names none — a path that knows nothing of this (DDL text, assistant,
   * reconciliation) removes no protection. `replace` takes the schema literally: the editor and bundles.
   */
  protection?: 'keep' | 'replace';
  /**
   * An inherited rule the new state has no field for (ADR 0642): `reject` (default) refuses and names
   * it — whoever removes a field decides about its rule. `drop` lets it go **as a loss**, so only with
   * `confirmLoss`: the return to a whole older state, which cannot know the rule.
   */
  haltloseRegeln?: 'reject' | 'drop';
  /**
   * Reading per field with a type change (new field name, ADR 0267). Without it the recommended one — the one with
   * the fewest losses, the same one the preview names.
   */
  conversions?: Record<string, TypeConversionReading>;
}

export interface ApplySchemaResult {
  created: boolean;
  /** Values that would be lost on type change/removal (only with confirmation > 0). */
  lostValues: number;
}

/** What `applyOnClient` did — the basis of the log entry. */
interface AppliedChange extends ApplySchemaResult {
  before: CollectionSchemaInput | null;
  changes: SchemaChange[];
  /** Snapshot before the loss (ADR 0232). */
  snapshotId?: number;
  /** Rules that went because the new state has no field for them (ADR 0642). */
  rulesRemoved?: string[];
}

/** A schema as a log value: fields complete — the diff does not name every change. */
function schemaSnapshot(schema: CollectionSchemaInput): Record<string, unknown> {
  return {
    fields: schema.fields,
    ...(schema.keyField ? { keyField: schema.keyField } : {}),
    ...(schema.uniqueGroups && schema.uniqueGroups.length > 0
      ? { uniqueGroups: schema.uniqueGroups }
      : {}),
  };
}

/** Logs an applied structure change (after the COMMIT, fault-tolerant like `audit`). */
async function auditStructureChange(
  appId: number,
  collection: string,
  schema: CollectionSchemaInput,
  applied: AppliedChange,
  actor: DdlActor,
  opts: ApplySchemaOptions
): Promise<void> {
  const renames = opts.renames ?? [];
  await audit({
    appId,
    username: actor.username,
    runId: actor.runId ?? null,
    action: applied.created ? 'create' : 'update',
    objectType: 'application_record_schema',
    objectId: collection,
    ...(applied.before ? { before: { collection, ...schemaSnapshot(applied.before) } } : {}),
    after: {
      collection,
      via: actor.via,
      ...schemaSnapshot(schema),
      ...(applied.changes.length > 0 ? { changes: applied.changes } : {}),
      ...(renames.length > 0 ? { renames } : {}),
      ...(applied.created ? { tableCreated: true } : {}),
      ...(applied.lostValues > 0 ? { lostValues: applied.lostValues } : {}),
      ...(opts.dependentQueries ? { dependentQueries: opts.dependentQueries } : {}),
      ...(applied.snapshotId !== undefined ? { snapshotId: applied.snapshotId } : {}),
      ...(applied.rulesRemoved ? { rulesRemoved: applied.rulesRemoved } : {}),
    },
  });
}

/** A change that would cost values but is not confirmed. */
export interface SchemaLoss {
  /** Set only if several collections are reconciled at once (bundle). */
  collection?: string;
  /** The field — or the name of the rule, for the kinds `rule_removed`, `transition_removed`, `group_rule_removed`. */
  field: string;
  kind: string;
  /** Values that would be lost; 0 for a rule. */
  values: number;
}

/** A loss that is a rule, not values (ADR 0642). */
const REGEL_VERLUSTE: ReadonlySet<string> = new Set([
  'rule_removed',
  'transition_removed',
  'group_rule_removed',
]);

export class SchemaLossError extends RecordValidationError {
  constructor(public readonly losses: SchemaLoss[]) {
    super(
      losses.map((l) => {
        const name = l.collection ? `${l.collection}.${l.field}` : l.field;
        if (REGEL_VERLUSTE.has(l.kind)) {
          return `${name}: this rule reads a field that is missing or different in the new state and would be removed — confirm to proceed`;
        }
        return l.kind === 'field_removed'
          ? `${name}: removing the field deletes ${l.values} value(s) — confirm to proceed`
          : `${name}: ${l.values} value(s) do not fit the new type and would be emptied — confirm to proceed`;
      }),
      losses.map((l) => ({ field: l.field, code: `loss_${l.kind}`, message: `${l.values}` }))
    );
    this.name = 'SchemaLossError';
  }
}

/** The answer to an unconfirmed loss: 409 with the calculation that the UI shows. */
export function schemaLossConflict(err: SchemaLossError): AppError {
  return new AppError(409, 'CONFLICT', err.errors.join(' '), {
    losses: err.losses,
    confirmLoss: true,
  });
}

/**
 * Save the schema **and** update the table — one transaction as the owner role. Without a
 * table it is created; with a table the diff's ALTERs run. Loss without `confirmLoss`
 * → `SchemaLossError` (nothing changed); required/unique against violations in existing data → error with
 * count (nothing changed).
 */
export async function applyCollectionSchema(
  appId: number,
  collection: string,
  schema: CollectionSchemaInput,
  opts: ApplySchemaOptions & { actor: DdlActor }
): Promise<ApplySchemaResult> {
  assertFieldNames(schema, collection);
  const client = await ddlPool.connect();
  let applied: AppliedChange;
  try {
    await client.query('BEGIN');
    applied = await applyOnClient(client, appId, collection, schema, {
      ...opts,
      snapshotBy: opts.actor.username,
    });
    await client.query('COMMIT');
    await zeilenregelnNeuLesen();
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  await auditStructureChange(appId, collection, schema, applied, opts.actor, opts);
  // Notes that hang on a renamed field move along (Knowledge expansion M4, ADR 0349) — here
  // and not in the route, so that every entry point does it: editor, agent, DDL script.
  const renamed = applied.changes.flatMap((c) =>
    c.kind === 'field_renamed' && c.previousName ? [{ from: c.previousName, to: c.field }] : []
  );
  if (renamed.length > 0) await followFieldRenames(appId, collection, renamed);
  return { created: applied.created, lostValues: applied.lostValues };
}

/**
 * Reconcile several collections in **one** transaction — the path for bundles (version rollback,
 * factory state). It collects losses across all collections before it aborts: whoever has to confirm
 * sees the whole calculation. `measureOnly` only calculates and rolls everything back.
 */
export async function applyCollectionSchemas(
  appId: number,
  schemas: Array<{ collection: string; schema: CollectionSchemaInput }>,
  opts: {
    confirmLoss?: boolean;
    /** The bundle's queries; without them the existing ones stay (older bundles know none). */
    savedQueries?: SavedQueryInput[];
    /** Protection (ADR 0320): a bundle is a whole state (`replace`), a DDL script is not (`keep`). */
    protection?: 'keep' | 'replace';
    /** Inherited rules without a field (ADR 0642): a whole state lets them go as a loss (`drop`). */
    haltloseRegeln?: 'reject' | 'drop';
  } & ({ measureOnly: true } | { measureOnly?: false; actor: DdlActor })
): Promise<void> {
  const applied: Array<{
    collection: string;
    schema: CollectionSchemaInput;
    change: AppliedChange;
  }> = [];
  for (const { collection, schema } of schemas) assertFieldNames(schema, collection);
  const client = await ddlPool.connect();
  try {
    await client.query('BEGIN');
    // The app's queries belong to the bundle: first their views down, in the end anew from the rows
    // (ADR 0219) — so no view of its own blocks a retyping, and none disappears silently.
    const ownViews = await client.query<{ schema: string; name: string }>(
      `SELECT a.db_schema AS schema, q.name FROM app.application_saved_query q
         JOIN app.application a ON a.id = q.app_id WHERE q.app_id = $1`,
      [appId]
    );
    await dropViews(client, ownViews.rows);
    const losses: SchemaLoss[] = [];
    for (const { collection, schema } of schemas) {
      try {
        const change = await applyOnClient(client, appId, collection, schema, {
          // A bundle is a whole state — including its meaning (ADR 0245).
          meanings: 'replace',
          protection: opts.protection ?? 'keep',
          ...(opts.haltloseRegeln ? { haltloseRegeln: opts.haltloseRegeln } : {}),
          confirmLoss: opts.confirmLoss === true,
          ...(opts.measureOnly ? {} : { snapshotBy: opts.actor.username }),
        });
        applied.push({ collection, schema, change });
      } catch (err) {
        // A loss is a JS error before any ALTER of this collection — the transaction stays
        // usable, the remaining collections are still counted.
        if (!(err instanceof SchemaLossError)) {
          // Which table — the caller has a whole list and nothing in the finding says it.
          if (err instanceof RecordValidationError) err.collection = collection;
          throw err;
        }
        losses.push(...err.losses.map((l) => ({ ...l, collection })));
      }
    }
    if (losses.length > 0) throw new SchemaLossError(losses);
    if (ownViews.rows.length > 0 || (opts.savedQueries ?? []).length > 0) {
      await syncSavedQueriesOn(
        client,
        appId,
        opts.savedQueries ? { replace: opts.savedQueries } : {}
      );
    }
    await client.query(opts.measureOnly ? 'ROLLBACK' : 'COMMIT');
    if (!opts.measureOnly) await zeilenregelnNeuLesen();
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  if (opts.measureOnly) return;
  // What is logged is what has changed — a bundle often reconciles dozens of collections, most of
  // which are already right.
  for (const { collection, schema, change } of applied) {
    if (!change.created && change.changes.length === 0) continue;
    await auditStructureChange(appId, collection, schema, change, opts.actor, {});
  }
}

async function applyOnClient(
  db: PoolClient,
  appId: number,
  collection: string,
  schema: CollectionSchemaInput,
  opts: ApplySchemaOptions
): Promise<AppliedChange> {
  const dbSchema = await dbSchemaOf(db, appId);
  const table = tableIdent(dbSchema, collection);
  const beforeRes = await db.query<{
    fields: unknown;
    key_field: string | null;
    meta: CollectionMetaRaw;
  }>(
    `SELECT fields, key_field, meta FROM app.application_record_schema
      WHERE app_id = $1 AND collection = $2 FOR UPDATE`,
    [appId, collection]
  );
  const beforeRow = beforeRes.rows[0];
  const before: CollectionSchemaInput | null = beforeRow
    ? {
        fields: Array.isArray(beforeRow.fields) ? (beforeRow.fields as RecordField[]) : [],
        ...(beforeRow.key_field ? { keyField: beforeRow.key_field } : {}),
        ...collectionMetaFields(beforeRow.meta),
      }
    : null;
  // Meaning that this path does not know stays (ADR 0245) — before any comparison and saving.
  if (opts.meanings !== 'replace') schema = behalteBedeutung(before, schema, opts.renames ?? []);
  // Protection likewise (ADR 0320) — with the new names of renamed fields.
  const beforeProtection = collectionProtection(beforeRow?.meta);
  if (opts.protection !== 'replace') {
    schema = keepProtection(beforeProtection, schema, opts.renames ?? []);
  }
  // Rules, status chains, “append only” (ADR 0405/0406): what a path does not name stays — also with
  // `protection: 'replace'`. Then the formulas against the fields: a rule on a removed or
  // misspelled field fails here with its name, not later as an SQL error.
  const genannt = schema;
  schema = keepFachregeln(before ?? {}, schema, opts.renames ?? []);
  // An inherited rule can read a field the new state does not have (ADR 0642).
  const haltlos = await haltloseRegeln(db, appId, genannt, schema);
  if (haltlos.length > 0) {
    if (opts.haltloseRegeln !== 'drop') throw haltloseRegelnFehler(haltlos);
    schema = ohneRegeln(schema, haltlos);
  }
  // Row access (ADR 0625): likewise — a path that does not name it keeps it, with renamed fields.
  schema = keepRowAccess(before?.rowAccess, schema, opts.renames ?? []);
  await assertZeilenregel(db, appId, collection, schema, before);
  assertRegelnGueltig(schema);
  // Rules across several rows (ADR 0412): `when` and the target of a maximum count, before any change.
  await assertZaehlregelnGueltig(db, appId, schema);

  if (!(await tableExists(db, dbSchema, collection))) {
    await saveSchemaRow(db, appId, collection, schema);
    await createTable(db, appId, dbSchema, collection, schema);
    for (const f of schema.fields) {
      if (wantsIndex(f, schema)) await createIndex(db, dbSchema, collection, f.name);
      await addLimitConstraint(db, table, collection, f);
    }
    for (const g of schema.uniqueGroups ?? [])
      await addUniqueGroup(db, table, collection, g.fields);
    await addRegeln(db, table, collection, schema);
    await addZaehlregeln(db, dbSchema, table, schema);
    await addForeignKeys(db, appId, dbSchema);
    await syncAuto(db, appId, dbSchema, collection);
    await syncProtection(db, appId, dbSchema, collection);
    await syncAblauf(db, appId, dbSchema, collection);
    await syncZeilen(db, appId, dbSchema, collection);
    return { created: true, lostValues: 0, before, changes: [] };
  }

  const prev = before ?? { fields: [] };
  // Row rules off for the length of the change (ADR 0625): Postgres refuses to retype a column a
  // rule uses (spike V4, c2). Inside this transaction, so nobody ever sees the table without them.
  await dropZeilen(db, dbSchema, collection);
  const changes = diffCollectionSchema(prev, schema, opts.renames ?? []);
  const oldByName = new Map(prev.fields.map((f) => [f.name, f]));
  const renamedTo = new Map(
    changes.filter((c) => c.kind === 'field_renamed').map((c) => [c.field, c.previousName!])
  );

  // 0) Protection (ADR 0320): as long as a row is locked or has to be retained, the rule
  // is not loosened and no value is changed by the structure (field gone, type change) —
  // no row trigger fires there, so it has to be stated here.
  const guarded = await protectedRows(db, dbSchema, collection, beforeProtection, 'aendern');
  if (guarded > 0) {
    const weakened = protectionWeakened(beforeProtection, schema, opts.renames ?? []);
    if (weakened.lock || weakened.retention || weakened.appendOnly) {
      const regel = weakened.lock ? 'lock' : weakened.appendOnly ? 'append-only' : 'retention';
      throw protectedRowsError(
        guarded,
        `${guarded} record(s) are locked or must be kept — the ${regel} rule cannot be relaxed`
      );
    }
    for (const c of changes) {
      if (c.kind !== 'field_removed' && c.kind !== 'type_changed') continue;
      const column = c.kind === 'field_removed' ? c.field : (renamedTo.get(c.field) ?? c.field);
      if ((await countNonNull(db, table, column)) === 0) continue;
      throw protectedRowsError(
        guarded,
        `${c.field}: ${guarded} record(s) are locked or must be kept — a field with values cannot be removed or change its type`,
        c.field
      );
    }
  }

  // 1) Count losses before anything is changed. A type change is already fully
  // calculated here (ADR 0267): the mapping old → new that yields the losses here is applied by step 4.
  const losses: SchemaLoss[] = [];
  const conversions = new Map<string, ReadingOutcome>();
  for (const c of changes) {
    if (c.kind === 'field_removed') {
      const n = await countNonNull(db, table, c.field);
      if (n > 0) losses.push({ field: c.field, kind: 'field_removed', values: n });
    }
    if (c.kind === 'type_changed') {
      const from = columnType(c.from ?? 'text');
      const to = columnType(c.to ?? 'text');
      if (from === to) continue;
      const source = columnIdent(renamedTo.get(c.field) ?? c.field);
      const analysis = analyseConversion(
        await readDistinctValues(db, table, source, from),
        from,
        to
      );
      const outcome = chosenOutcome(analysis, opts.conversions?.[c.field]);
      if ('invalid' in outcome) {
        throw new RecordValidationError(
          [`${c.field}: reading '${outcome.invalid}' does not apply to ${c.from} → ${c.to}`],
          [{ field: c.field, code: 'invalid_reading', message: `${c.field}: invalid reading` }]
        );
      }
      conversions.set(c.field, outcome);
      if (outcome.lost > 0)
        losses.push({ field: c.field, kind: 'type_changed', values: outcome.lost });
    }
  }
  const regelVerluste: SchemaLoss[] = haltlos.map((h) => ({
    field: h.name,
    kind: h.kind,
    values: 0,
  }));
  if (losses.length + regelVerluste.length > 0 && !opts.confirmLoss) {
    throw new SchemaLossError([...losses, ...regelVerluste]);
  }
  const lostValues = losses.reduce((sum, l) => sum + l.values, 0);

  // 1a) Confirmed loss: first back up the whole table, then change — in this transaction
  // (ADR 0232). With the old schema, because only the values fit that.
  let snapshotId: number | undefined;
  if (losses.length > 0 && opts.snapshotBy) {
    const snap = await snapshotTable(db, {
      appId,
      collection,
      ident: table,
      schema: prev,
      reason: 'schema_loss',
      createdBy: opts.snapshotBy,
    });
    if (snap) snapshotId = snap.id;
  }

  // 1b) Saved queries that hang on the change (ADR 0219) — never carried along silently.
  // “Hard” are removal and retyping (the view has to go and be recreated), Postgres follows a rename.
  const hardColumns = changes.flatMap((c) =>
    c.kind === 'field_removed'
      ? [c.field]
      : c.kind === 'type_changed'
        ? [renamedTo.get(c.field) ?? c.field]
        : []
  );
  const hardDeps = hardColumns.length > 0 ? await dependentViewsOf(db, table, hardColumns) : [];
  const renameDeps =
    renamedTo.size > 0
      ? (await dependentViewsOf(db, table, [...renamedTo.values()])).filter(
          (d) => !hardDeps.some((h) => h.schema === d.schema && h.name === d.name)
        )
      : [];
  const allDeps = [...hardDeps, ...renameDeps];
  if (allDeps.length > 0 && !opts.dependentQueries) throw new DependentQueriesError(allDeps);
  let recreate: DependentQuery[] = [];
  if (opts.dependentQueries === 'drop') {
    await dropViews(db, allDeps);
    await deleteRows(db, allDeps);
  } else if (hardDeps.length > 0) {
    await dropViews(db, hardDeps);
    recreate = hardDeps;
  }

  // 1c) Rules (ADR 0405) down — they hang on columns that are about to be renamed, retyped or removed;
  // a type conversion would otherwise write against the old condition. Below they come back anew.
  await dropRegeln(db, table, collection, prev.rules);
  // Likewise the rules across several rows (ADR 0412) — their trigger names columns in its argument.
  await dropZaehlregeln(db, table, prev.groupRules);

  // 2) Rename first — afterwards all columns are named as in the new schema.
  for (const [to, from] of renamedTo) {
    await db.query(`ALTER TABLE ${table} RENAME COLUMN ${columnIdent(from)} TO ${columnIdent(to)}`);
    // The counter of an auto field (ADR 0259) moves along — otherwise the number would start at 1 again.
    await db.query(
      `UPDATE app.application_record_counter SET field = $4
        WHERE app_id = $1 AND collection = $2 AND field = $3`,
      [appId, collection, from, to]
    );
  }
  // Postgres has taken the remaining views along — their stored SQL follows.
  // Only the immediate ones — a query on the query sees the same column names as before.
  if (opts.dependentQueries === 'recreate') {
    await refreshViewSql(
      db,
      renameDeps.filter((d) => d.direct !== false)
    );
  }

  // 3) Removed fields. `CASCADE` stays for indexes/foreign keys — dependent queries are
  // already handled above, none is lost silently here.
  for (const c of changes.filter((x) => x.kind === 'field_removed')) {
    await db.query(`ALTER TABLE ${table} DROP COLUMN IF EXISTS ${columnIdent(c.field)} CASCADE`);
  }

  // Fields that are just becoming automatic (ADR 0259): their existing data is numbered after the reconciliation in
  // creation order — a required constraint therefore only applies afterwards.
  const newlyAuto = new Set(
    schema.fields
      .filter((f) => f.auto && !oldByName.get(renamedTo.get(f.name) ?? f.name)?.auto)
      .map((f) => f.name)
  );

  // 4) Per field of the new schema: create or reconcile
  for (const next of schema.fields) {
    const col = columnIdent(next.name);
    const old = oldByName.get(renamedTo.get(next.name) ?? next.name);
    const optName = escapeIdentifier(constraintName(collection, next.name, 'auswahl'));
    const uniqName = escapeIdentifier(constraintName(collection, next.name, 'eindeutig'));
    const fkName = escapeIdentifier(constraintName(collection, next.name, 'verweis'));
    const oldName = old?.name;
    if (!old) {
      const def = await db.query<{ s: string }>(
        'SELECT app.collection_column_sql($1, $2::jsonb) AS s',
        [collection, JSON.stringify(newlyAuto.has(next.name) ? { ...next, required: false } : next)]
      );
      await db.query(`ALTER TABLE ${table} ADD COLUMN ${def.rows[0]!.s}`).catch((err: unknown) => {
        throw requiredError(err, next.name, true);
      });
      if (isUniqueField(next, schema)) {
        await db.query(`ALTER TABLE ${table} ADD CONSTRAINT ${uniqName} UNIQUE (${col})`);
      }
      if (wantsIndex(next, schema)) await createIndex(db, dbSchema, collection, next.name);
      await addLimitConstraint(db, table, collection, next);
      continue;
    }

    // Tear down constraints that hang on the old name (names contain the field name)
    if (oldName && oldName !== next.name) {
      for (const kind of ['auswahl', 'eindeutig', 'verweis', 'grenze']) {
        await db.query(
          `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${escapeIdentifier(constraintName(collection, oldName, kind))}`
        );
      }
    }

    const typeChanged = old.type !== next.type;
    const optionsChanged = JSON.stringify(optionsOf(old)) !== JSON.stringify(optionsOf(next));
    if (typeChanged || optionsChanged || oldName !== next.name) {
      await db.query(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${optName}`);
    }
    if (typeChanged || referenceKey(old) !== referenceKey(next) || oldName !== next.name) {
      await db.query(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${fkName}`);
    }
    // If the required constraint falls away with the type change, first: only then may what does not fit become empty.
    if (typeChanged && old.required === true && next.required !== true) {
      await db.query(`ALTER TABLE ${table} ALTER COLUMN ${col} DROP NOT NULL`);
    }
    const conversion = typeChanged ? conversions.get(next.name) : undefined;
    if (conversion) {
      // Per value the mapping from step 1 (ADR 0267) — read by the rules of
      // `type-conversion.ts`, not by Postgres' leniency, which would read `03.08.2014` as March 8.
      await applyTypeConversion(
        db,
        table,
        col,
        columnType(old.type),
        columnType(next.type),
        conversion.mapping
      ).catch((err: unknown) => {
        // A required field whose non-fitting values would become empty: the database rejects (NOT NULL).
        // That is a case for the human, not a server error (found with the DDL translator).
        if ((err as { code?: string }).code !== '23502') throw err;
        throw new RecordValidationError(
          [
            `${next.name}: is required, and values that do not fit the new type would become empty — fix those values or make the field optional first`,
          ],
          [
            {
              field: next.name,
              code: 'required_gap',
              message: `${next.name}: values would become empty`,
            },
          ]
        );
      });
    }
    // Default
    if (
      JSON.stringify(old.default ?? null) !== JSON.stringify(next.default ?? null) ||
      typeChanged
    ) {
      if (next.default === undefined || next.default === null || typeof next.default === 'object') {
        await db.query(`ALTER TABLE ${table} ALTER COLUMN ${col} DROP DEFAULT`);
      } else {
        await db.query(
          `ALTER TABLE ${table} ALTER COLUMN ${col} SET DEFAULT ${pg.escapeLiteral(String(next.default))}::${columnType(next.type)}`
        );
      }
    }
    // Required (O3a: rejected against gaps) — for a field that has just become automatic only after
    // the filling (below).
    if (
      ((old.required === true) !== (next.required === true) || typeChanged) &&
      !(newlyAuto.has(next.name) && next.required === true)
    ) {
      if (next.required === true) {
        await db
          .query(`ALTER TABLE ${table} ALTER COLUMN ${col} SET NOT NULL`)
          .catch((err: unknown) => {
            throw requiredError(err, next.name);
          });
      } else {
        await db.query(`ALTER TABLE ${table} ALTER COLUMN ${col} DROP NOT NULL`);
      }
    }
    // Unique (also the key field)
    const wasUnique = isUniqueField(old, prev);
    const isUnique = isUniqueField(next, schema);
    if (wasUnique && (!isUnique || oldName !== next.name)) {
      await db.query(`ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${uniqName}`);
    }
    if (isUnique && (!wasUnique || oldName !== next.name)) {
      await db
        .query(`ALTER TABLE ${table} ADD CONSTRAINT ${uniqName} UNIQUE (${col})`)
        .catch((err: unknown) => {
          throw duplicateError(err, next.name);
        });
    }
    // Index (phase 5). Its name hangs on the field name — it moves along on renaming.
    const hadIndex = wantsIndex(old, prev);
    const hasIndex = wantsIndex(next, schema);
    if (hadIndex && oldName && oldName !== next.name) {
      await db.query(
        `ALTER INDEX IF EXISTS ${qualifiedIndex(dbSchema, collection, oldName)}
           RENAME TO ${escapeIdentifier(indexName(collection, next.name))}`
      );
    }
    if (hadIndex && !hasIndex) {
      await db.query(`DROP INDEX IF EXISTS ${qualifiedIndex(dbSchema, collection, next.name)}`);
    }
    if (hasIndex && !hadIndex) await createIndex(db, dbSchema, collection, next.name);
    // Value limits (ADR 0300): anew on every change — also after type change and renaming, because
    // the expression hangs on the column type and the name on the field name.
    if (limitsKey(old) !== limitsKey(next) || typeChanged || oldName !== next.name) {
      await db.query(
        `ALTER TABLE ${table} DROP CONSTRAINT IF EXISTS ${escapeIdentifier(constraintName(collection, next.name, 'grenze'))}`
      );
      await addLimitConstraint(db, table, collection, next);
    }
    // Choice
    const opts2 = optionsOf(next);
    if ((typeChanged || optionsChanged || oldName !== next.name) && opts2.length > 0) {
      await db
        .query(
          `ALTER TABLE ${table} ADD CONSTRAINT ${optName} CHECK (${col} = ANY (${textArrayLiteral(opts2)}))`
        )
        .catch((err: unknown) => {
          throw optionError(err, next.name);
        });
    }
  }

  // Unique combinations (ADR 0302) — after the fields, so that renaming and type change are in place.
  const oldToNew = new Map([...renamedTo].map(([to, from]) => [from, to]));
  await syncUniqueGroups(db, table, collection, prev, schema, (n) => oldToNew.get(n) ?? n);
  // Rules (ADR 0405) anew — after all columns, with a count of the existing data that violates them.
  await addRegeln(db, table, collection, schema);
  // Rules across several rows (ADR 0412): only a new or changed rule counts the existing data. A
  // maximum count from the referenced record can be exceeded by existing data if it was lowered there
  // — renaming a field or a new field would otherwise fail on a rule that stayed as it was.
  const blieben = new Set(
    (
      keepFachregeln(prev, {} as Pick<CollectionSchemaInput, 'groupRules'>, opts.renames ?? [])
        .groupRules ?? []
    ).map(zaehlregelSchluessel)
  );
  await addZaehlregeln(db, dbSchema, table, schema, {
    bestandZaehlen: (r) => !blieben.has(zaehlregelSchluessel(r)),
  });

  await saveSchemaRow(db, appId, collection, schema);
  await addForeignKeys(db, appId, dbSchema);
  await syncAuto(db, appId, dbSchema, collection);
  await syncProtection(db, appId, dbSchema, collection);
  await syncAblauf(db, appId, dbSchema, collection);
  await syncZeilen(db, appId, dbSchema, collection);
  for (const name of newlyAuto) {
    // Locked rows get no retroactive number — the trigger rejects (ADR 0320).
    await db
      .query('SELECT app.collection_auto_backfill($1, $2, $3, $4)', [
        appId,
        dbSchema,
        collection,
        name,
      ])
      .catch((err: unknown) => {
        throw triggerProtectionError(err);
      });
    if (schema.fields.find((f) => f.name === name)?.required === true) {
      await db
        .query(`ALTER TABLE ${table} ALTER COLUMN ${columnIdent(name)} SET NOT NULL`)
        .catch((err: unknown) => {
          throw requiredError(err, name);
        });
    }
  }
  // Queries anew from their SQL — if one no longer fits, the whole change aborts with its name.
  await recreateViews(db, recreate);
  return {
    created: false,
    lostValues,
    before,
    changes,
    ...(snapshotId !== undefined ? { snapshotId } : {}),
    ...(haltlos.length > 0 ? { rulesRemoved: haltlos.map((h) => h.name) } : {}),
  };
}

/**
 * Re-attaches the triggers of all rules across several rows of an app (ADR 0412) — after
 * renaming a table that a maximum count can point to. The existing data does not change in the process,
 * nothing is counted.
 */
async function zaehlregelnNeuAnhaengen(db: Db, appId: number, dbSchema: string): Promise<void> {
  const res = await db.query<{
    collection: string;
    fields: unknown;
    key_field: string | null;
    meta: CollectionMetaRaw;
  }>(
    `SELECT collection, fields, key_field, meta FROM app.application_record_schema
      WHERE app_id = $1 AND meta ? 'groupRules'`,
    [appId]
  );
  for (const row of res.rows) {
    const schema: CollectionSchemaInput = {
      fields: Array.isArray(row.fields) ? (row.fields as RecordField[]) : [],
      ...collectionMetaFields(row.meta),
    };
    if (!schema.groupRules || !(await tableExists(db, dbSchema, row.collection))) continue;
    const ident = tableIdent(dbSchema, row.collection);
    await dropZaehlregeln(db, ident, schema.groupRules);
    await addZaehlregeln(db, dbSchema, ident, schema, { bestandZaehlen: false });
  }
}

/** A `text[]` literal from choice values — elements quoted by Postgres array rules. */
export function textArrayLiteral(values: string[]): string {
  const inner = values.map((v) => `"${v.replace(/(["\\])/g, '\\$1')}"`).join(',');
  return `${pg.escapeLiteral(`{${inner}}`)}::text[]`;
}

/** `isNew`: a new required field fills its default into existing data, an existing one does not. */
function requiredError(err: unknown, field: string, isNew = false): unknown {
  const code = (err as { code?: string }).code;
  if (code === '23502') {
    return new RecordValidationError(
      [
        isNew
          ? `${field}: a new required field needs a default — the existing records have no value`
          : `${field}: cannot become required — some records have no value (fill them first)`,
      ],
      [{ field, code: 'required_gap', message: `${field}: records without value` }]
    );
  }
  return err;
}

function duplicateError(err: unknown, field: string): unknown {
  const code = (err as { code?: string }).code;
  if (code === '23505') {
    return new RecordValidationError(
      [`${field}: cannot become unique — some records share a value`],
      [{ field, code: 'unique_duplicates', message: `${field}: duplicate values` }]
    );
  }
  return err;
}

function optionError(err: unknown, field: string): unknown {
  const code = (err as { code?: string }).code;
  if (code === '23514') {
    return new RecordValidationError(
      [`${field}: some records hold a value that is no longer an option`],
      [{ field, code: 'option_removed', message: `${field}: values outside the options` }]
    );
  }
  return err;
}

/**
 * Removes a collection: table (including foreign keys that point to it), search entries and
 * schema row. The history stays (evidence, retention rules clear it). Returns the number of
 * removed records — `null` if the collection did not exist.
 */
export async function dropCollection(
  appId: number,
  collection: string,
  opts: { dependentQueries?: DependentQueriesMode; actor: DdlActor }
): Promise<{ deletedRecords: number; snapshotId?: number } | null> {
  if (!COLLECTION_NAME_PATTERN.test(collection)) return null;
  const client = await ddlPool.connect();
  let removedSchema: CollectionSchemaInput | null = null;
  let droppedQueries: DependentQuery[] = [];
  let deletedRecords = 0;
  let snapshotId: number | undefined;
  try {
    await client.query('BEGIN');
    const dbSchema = await dbSchemaOf(client, appId);
    const table = tableIdent(dbSchema, collection);
    const exists = await tableExists(client, dbSchema, collection);
    // `DROP TABLE` fires no row trigger (ADR 0320): protected rows are counted here.
    if (exists) {
      const meta = await client.query<{ meta: CollectionMetaRaw }>(
        'SELECT meta FROM app.application_record_schema WHERE app_id = $1 AND collection = $2',
        [appId, collection]
      );
      const kept = await protectedRows(
        client,
        dbSchema,
        collection,
        collectionProtection(meta.rows[0]?.meta),
        'loeschen'
      );
      if (kept > 0) {
        throw protectedRowsError(
          kept,
          `table '${collection}' holds ${kept} record(s) that are locked or must be kept — it cannot be deleted`
        );
      }
    }
    // Rows of another table inherit their visibility from this one (ADR 0628): dropping it would
    // take their rule with it.
    await assertNichtGeerbt(client, appId, collection, `table '${collection}' cannot be deleted`);
    const schemaRow = await client.query<{
      fields: unknown;
      key_field: string | null;
      meta: CollectionMetaRaw;
    }>(
      `DELETE FROM app.application_record_schema WHERE app_id = $1 AND collection = $2
       RETURNING fields, key_field`,
      [appId, collection]
    );
    // Counters of the auto values (ADR 0259) go with the table — a new one of the same name starts anew.
    await client.query(
      'DELETE FROM app.application_record_counter WHERE app_id = $1 AND collection = $2',
      [appId, collection]
    );
    const removed = schemaRow.rows[0];
    if (removed) {
      removedSchema = {
        fields: Array.isArray(removed.fields) ? (removed.fields as RecordField[]) : [],
        ...(removed.key_field ? { keyField: removed.key_field } : {}),
      };
    }
    if (!exists && (schemaRow.rowCount ?? 0) === 0) {
      await client.query('ROLLBACK');
      return null;
    }
    if (exists) {
      const n = await client.query<{ n: string }>(`SELECT count(*) AS n FROM ${table}`);
      deletedRecords = Number(n.rows[0]?.n ?? 0);
      // Queries on this table (ADR 0219): without an explicit `drop` the 409 names them.
      // Recreating is not possible — there is nothing left they could read over.
      const deps = await dependentViewsOf(client, table);
      if (deps.length > 0 && opts.dependentQueries !== 'drop') {
        throw new DependentQueriesError(deps, ['drop']);
      }
      // First back up, then delete (ADR 0232) — also an empty table: its schema is the content.
      const snap = await snapshotTable(client, {
        appId,
        collection,
        ident: table,
        schema: removedSchema ?? { fields: [] },
        reason: 'drop',
        createdBy: opts.actor.username,
      });
      if (snap) snapshotId = snap.id;
      await dropViews(client, deps);
      await deleteRows(client, deps);
      droppedQueries = deps;
      // `CASCADE` only for foreign keys of other collections that point here — and for the rule of
      // the search table, which names a protected table; it is written anew right after (ADR 0625).
      await client.query(`DROP TABLE ${table} CASCADE`);
      await syncSucheZeilen(client, dbSchema);
      // No `.catch` here: an error would abort the transaction, and the COMMIT afterwards would silently roll
      // back. If the search table is missing, there is simply nothing to clean up.
      const suche = await client.query<{ t: string | null }>('SELECT to_regclass($1) AS t', [
        `${escapeIdentifier(dbSchema)}._suche`,
      ]);
      if (suche.rows[0]?.t) {
        await client.query(
          `DELETE FROM ${escapeIdentifier(dbSchema)}._suche WHERE collection = $1`,
          [collection]
        );
      }
    }
    await client.query('COMMIT');
    await zeilenregelnNeuLesen();
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  // The history stays (see above); the log records what the table looked like and what happened to
  // it — the data model history should remain readable even beyond deletion.
  await audit({
    appId,
    username: opts.actor.username,
    runId: opts.actor.runId ?? null,
    action: 'delete',
    objectType: 'application_record',
    objectId: collection,
    before: {
      collection,
      via: opts.actor.via,
      deletedRecords,
      schemaRemoved: true,
      ...(removedSchema ? schemaSnapshot(removedSchema) : {}),
      ...(droppedQueries.length > 0
        ? { droppedQueries: droppedQueries.map((q) => `${q.schema}.${q.name}`) }
        : {}),
      ...(snapshotId !== undefined ? { snapshotId } : {}),
    },
  });
  return { deletedRecords, ...(snapshotId !== undefined ? { snapshotId } : {}) };
}

/**
 * Restores a snapshot as a table (ADR 0232) — under a **free** name, never over
 * an existing table: whoever restores does not want to lose a second thing. The old name is used if it is
 * free (the deleted table), otherwise a new one. Created via the DDL path with the snapshot's schema,
 * then the rows via `jsonb_populate_record` — one transaction; the triggers
 * maintain history and search as with any write (author via `morfira.user`).
 */
export async function restoreSnapshot(
  appId: number,
  snapshotId: number,
  target: string,
  actor: DdlActor
): Promise<{ collection: string; rowCount: number }> {
  if (!COLLECTION_NAME_PATTERN.test(target)) {
    throw new RecordValidationError([
      `table name '${target}' is invalid — use lowercase letters, digits and _, starting with a letter`,
    ]);
  }
  const client = await ddlPool.connect();
  let rowCount: number;
  let snap: Awaited<ReturnType<typeof loadSnapshot>>;
  try {
    await client.query('BEGIN');
    snap = await loadSnapshot(client, appId, snapshotId);
    const dbSchema = await dbSchemaOf(client, appId);
    const taken = await client.query(
      'SELECT 1 FROM app.application_record_schema WHERE app_id = $1 AND collection = $2',
      [appId, target]
    );
    if ((taken.rowCount ?? 0) > 0 || (await tableExists(client, dbSchema, target))) {
      throw nameVergeben(`A table '${target}' already exists — choose another name`, target);
    }
    assertFieldNames(snap.schema, target);
    await applyOnClient(client, appId, target, snap.schema, {});
    await nachweisSetzen(client, { username: actor.username });
    const ident = tableIdent(dbSchema, target);
    const res = await client
      .query(
        `INSERT INTO ${ident}
         SELECT (jsonb_populate_record(NULL::${ident}, r.data)).*
           FROM app.application_record_snapshot_row r WHERE r.snapshot_id = $1`,
        [snapshotId]
      )
      .catch((err: unknown) => {
        // A reference to a record that no longer exists: the target has to come back first.
        if ((err as { code?: string }).code === '23503') {
          throw new AppError(
            409,
            'CONFLICT',
            'A reference in this snapshot points to a record that no longer exists — restore the referenced table first'
          );
        }
        throw err;
      });
    rowCount = res.rowCount ?? 0;
    await client.query('COMMIT');
    await zeilenregelnNeuLesen();
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  await audit({
    appId,
    username: actor.username,
    runId: actor.runId ?? null,
    action: 'restore',
    objectType: 'application_record',
    objectId: target,
    after: {
      collection: target,
      via: actor.via,
      fromSnapshot: snapshotId,
      sourceCollection: snap.collection,
      reason: snap.reason,
      rowCount,
      ...schemaSnapshot(snap.schema),
    },
  });
  return { collection: target, rowCount };
}

/**
 * The schema row is the truth: if a collection lacks its table (import, template, restore),
 * it is created — afterwards the foreign keys. Idempotent; at startup for all apps.
 */
export async function ensureCollectionTables(appId: number): Promise<number> {
  const client = await ddlPool.connect();
  let created = 0;
  try {
    await client.query('BEGIN');
    const res = await client.query<{
      collection: string;
      fields: unknown;
      key_field: string | null;
      meta: CollectionMetaRaw;
    }>(
      'SELECT collection, fields, key_field, meta FROM app.application_record_schema WHERE app_id = $1 ORDER BY collection',
      [appId]
    );
    // Without collections there is nothing to create — the app schema is then not even asked.
    const dbSchema = res.rows.length > 0 ? await dbSchemaOf(client, appId) : '';
    for (const row of res.rows) {
      if (!COLLECTION_NAME_PATTERN.test(row.collection)) continue;
      if (await tableExists(client, dbSchema, row.collection)) continue;
      const schema: CollectionSchemaInput = {
        fields: Array.isArray(row.fields) ? (row.fields as RecordField[]) : [],
        ...(row.key_field ? { keyField: row.key_field } : {}),
        ...collectionMetaFields(row.meta),
      };
      assertFieldNames(schema, row.collection);
      await createTable(client, appId, dbSchema, row.collection, schema);
      const ident = tableIdent(dbSchema, row.collection);
      for (const f of schema.fields) {
        await addLimitConstraint(client, ident, row.collection, f);
      }
      for (const g of schema.uniqueGroups ?? []) {
        await addUniqueGroup(client, ident, row.collection, g.fields);
      }
      // Rules on the record (ADR 0405) — the new table is empty, it is counted anyway.
      await addRegeln(client, ident, row.collection, schema);
      // Rules across several rows (ADR 0412): the table is empty, and the target table of a
      // maximum count may only come later in this loop — nothing to count.
      await addZaehlregeln(client, dbSchema, ident, schema, { bestandZaehlen: false });
      // Auto values (ADR 0259): even a table created afterwards (import, startup) counts by itself.
      await syncAuto(client, appId, dbSchema, row.collection);
      // And it protects by itself (ADR 0320), including status chains (ADR 0406).
      await syncProtection(client, appId, dbSchema, row.collection);
      await syncAblauf(client, appId, dbSchema, row.collection);
      // And who sees which rows (ADR 0625) — an imported table is never open by accident.
      await syncZeilen(client, appId, dbSchema, row.collection);
      created += 1;
    }
    if (created > 0) await addForeignKeys(client, appId, dbSchema);
    await client.query('COMMIT');
    await zeilenregelnNeuLesen();
    return created;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** At startup: create the missing collection tables of all apps (errors into the log, no abort). */
export async function ensureAllCollectionTables(): Promise<void> {
  const apps = await pool.query<{ id: number }>('SELECT id FROM app.application ORDER BY id');
  for (const a of apps.rows) {
    try {
      await ensureCollectionTables(a.id);
    } catch (err) {
      logger.error({ err, appId: a.id }, 'Collection tables could not be ensured');
    }
  }
  // Afterwards the queries (ADR 0219): their views need the tables. Only missing ones are created.
  await ensureAllSavedQueries().catch((err: unknown) =>
    logger.error({ err }, 'Saved queries could not be ensured')
  );
  // And the row rules (ADR 0625): the schema row is the truth for them too.
  await zeilenregelnAbgleichen().catch((err: unknown) =>
    logger.error({ err }, 'Row rules could not be reconciled')
  );
}

/**
 * Row rules ↔ schema rows (ADR 0625, B6): every table whose schema row names a rule gets its
 * policies written anew, every table with row security but without a rule loses it — a hand-made
 * change, a restore of an old dump or an aborted change cannot leave a table open or closed against
 * its row. Idempotent; at startup. Afterwards the connection layer learns which schemas are protected.
 */
export async function zeilenregelnAbgleichen(): Promise<number> {
  const client = await ddlPool.connect();
  let n = 0;
  try {
    await client.query('BEGIN');
    const tabellen = await client.query<{ app_id: number; db_schema: string; collection: string }>(
      `SELECT a.id AS app_id, a.db_schema, s.collection
         FROM app.application_record_schema s JOIN app.application a ON a.id = s.app_id
        WHERE s.meta ? 'rowAccess'
           OR EXISTS (SELECT 1 FROM pg_class c JOIN pg_namespace ns ON ns.oid = c.relnamespace
                       WHERE ns.nspname = a.db_schema AND c.relname = s.collection AND c.relrowsecurity)
        ORDER BY a.id, s.collection`
    );
    for (const t of tabellen.rows) {
      await syncZeilen(client, t.app_id, t.db_schema, t.collection);
      n += 1;
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  await zeilenregelnNeuLesen();
  return n;
}

export interface CollectionDrift {
  collection: string;
  missingTable: boolean;
  missingColumns: string[];
  extraColumns: string[];
  typeMismatches: Array<{ field: string; expected: string; actual: string }>;
}

/**
 * Drift guard catalog ↔ schema row: does the table still match the schema? An
 * action query or a manual intervention may have changed it — then this check says so,
 * instead of a page silently staying empty. Read-only.
 */
export async function collectionDrift(db: Db, appId: number): Promise<CollectionDrift[]> {
  const tables = await listCollectionTables(db, appId);
  const out: CollectionDrift[] = [];
  for (const t of tables) {
    const cols = await db.query<{ column_name: string; data_type: string }>(
      `SELECT column_name, data_type FROM information_schema.columns
        WHERE table_schema = $1 AND table_name = $2`,
      [t.dbSchema, t.collection]
    );
    const actual = new Map(cols.rows.map((c) => [c.column_name, c.data_type]));
    if (actual.size === 0) {
      out.push({
        collection: t.collection,
        missingTable: true,
        missingColumns: [],
        extraColumns: [],
        typeMismatches: [],
      });
      continue;
    }
    const expectedType: Record<string, string> = {
      numeric: 'numeric',
      boolean: 'boolean',
      date: 'date',
      timestamptz: 'timestamp with time zone',
      text: 'text',
    };
    const fields = new Set(t.schema.fields.map((f) => f.name));
    const drift: CollectionDrift = {
      collection: t.collection,
      missingTable: false,
      missingColumns: t.schema.fields.filter((f) => !actual.has(f.name)).map((f) => f.name),
      extraColumns: [...actual.keys()].filter(
        (c) => !fields.has(c) && !(FIXED_COLUMNS as readonly string[]).includes(c)
      ),
      typeMismatches: t.schema.fields
        .filter((f) => actual.has(f.name))
        .map((f) => ({
          field: f.name,
          expected: expectedType[columnType(f.type)] ?? 'text',
          actual: actual.get(f.name) ?? '',
        }))
        .filter((m) => m.expected !== m.actual),
    };
    if (drift.missingColumns.length || drift.extraColumns.length || drift.typeMismatches.length) {
      out.push(drift);
    }
  }
  return out;
}

/** For callers that need only the stored schema (without DDL) — e.g. preview diffs. */
export type { StoredCollectionSchema };

/** A foreign key error as an understandable rejection — who points to these records. */
function referencedError(err: unknown, collection: string): unknown {
  if ((err as { code?: string }).code !== '23503') return err;
  const detail = (err as { detail?: string; table?: string }).table;
  return new AppError(
    409,
    'CONFLICT',
    `Records of '${collection}' are still referenced${detail ? ` by '${detail}'` : ''} — clear or change the referencing table first`
  );
}

/**
 * Empties a table (ADR 0234): first the snapshot
 * (ADR 0232), then `DELETE` — not `TRUNCATE`: the triggers maintain history and search table only
 * row by row, a `TRUNCATE` would leave both standing. If another table points to these records with “verhindern” (prevent),
 * it fails with an explanation; “leeren”/“mitlöschen” (empty/delete along) is handled by the database.
 */
export async function truncateCollection(
  appId: number,
  collection: string,
  actor: DdlActor
): Promise<{ deletedRecords: number; snapshotId?: number }> {
  if (!COLLECTION_NAME_PATTERN.test(collection)) {
    throw new AppError(404, 'NOT_FOUND', `Collection '${collection}' does not exist`);
  }
  const client = await ddlPool.connect();
  let deletedRecords: number;
  let snapshotId: number | undefined;
  try {
    await client.query('BEGIN');
    const dbSchema = await dbSchemaOf(client, appId);
    const row = await client.query<{
      fields: unknown;
      key_field: string | null;
      meta: CollectionMetaRaw;
    }>(
      'SELECT fields, key_field, meta FROM app.application_record_schema WHERE app_id = $1 AND collection = $2',
      [appId, collection]
    );
    const stored = row.rows[0];
    if (!stored || !(await tableExists(client, dbSchema, collection))) {
      throw new AppError(404, 'NOT_FOUND', `Collection '${collection}' does not exist`);
    }
    const ident = tableIdent(dbSchema, collection);
    // Emptying is all or nothing — with protected rows nothing (ADR 0320). Counted beforehand, so that the
    // message names the count instead of the first record at which the trigger stops.
    const kept = await protectedRows(
      client,
      dbSchema,
      collection,
      collectionProtection(stored.meta),
      'loeschen'
    );
    if (kept > 0) {
      throw protectedRowsError(
        kept,
        `table '${collection}' holds ${kept} record(s) that are locked or must be kept — it cannot be emptied`
      );
    }
    const snap = await snapshotTable(client, {
      appId,
      collection,
      ident,
      schema: {
        fields: Array.isArray(stored.fields) ? (stored.fields as RecordField[]) : [],
        ...(stored.key_field ? { keyField: stored.key_field } : {}),
        ...groupsOfMeta(stored.meta),
        ...collectionFachregeln(stored.meta),
      },
      reason: 'truncate',
      createdBy: actor.username,
    });
    if (snap) snapshotId = snap.id;
    await nachweisSetzen(client, { username: actor.username });
    const res = await client.query(`DELETE FROM ${ident}`).catch((err: unknown) => {
      throw referencedError(err, collection);
    });
    deletedRecords = res.rowCount ?? 0;
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  await audit({
    appId,
    username: actor.username,
    runId: actor.runId ?? null,
    action: 'truncate',
    objectType: 'application_record',
    objectId: collection,
    after: {
      collection,
      via: actor.via,
      deletedRecords,
      ...(snapshotId !== undefined ? { snapshotId } : {}),
    },
  });
  return { deletedRecords, ...(snapshotId !== undefined ? { snapshotId } : {}) };
}

/**
 * The row rule of a copy (ADR 0625, 0628): the roles always; a field that names a person only while
 * it is still a reference of the same kind — a reference that the copy into another app turned into
 * text holds record keys, not logins. Inheriting only within the same app: the table it inherits
 * from is not there in another.
 */
function zeilenregelFuerKopie(
  regel: CollectionSchemaInput['rowAccess'],
  quelle: readonly RecordField[],
  ziel: readonly RecordField[],
  selbeApp: boolean
): Pick<CollectionSchemaInput, 'rowAccess'> {
  if (!regel) return {};
  const bleibt = (f: { field: string } | undefined) => {
    if (!f) return false;
    const vorher = quelle.find((x) => x.name === f.field);
    const nachher = ziel.find((x) => x.name === f.field);
    return Boolean(vorher && nachher && vorher.type === nachher.type);
  };
  const { own, inherit, roles } = regel.see;
  const aendern = regel.change;
  return {
    rowAccess: {
      see: {
        ...(own && bleibt(own) ? { own } : {}),
        ...(inherit && selbeApp && bleibt(inherit) ? { inherit } : {}),
        ...(roles ? { roles } : {}),
      },
      ...(aendern
        ? {
            change: {
              ...(aendern.own && bleibt(aendern.own) ? { own: aendern.own } : {}),
              ...(aendern.roles ? { roles: aendern.roles } : {}),
            },
          }
        : {}),
    },
  };
}

/**
 * Duplicates a table — structure, optionally with data, into the same or another app (ADR 0234).
 * One transaction as the owner role: create via the DDL path, copy via `INSERT … SELECT` with
 * the data model's columns (administrative columns arise anew). In a **different** app a
 * reference to a table that does not exist there becomes text — otherwise a reference into the void would stand in the
 * data model; the result names such fields.
 */
export async function duplicateCollection(
  appId: number,
  source: string,
  target: string,
  opts: { targetAppId?: number; withData: boolean; actor: DdlActor }
): Promise<{ collection: string; appId: number; rowCount: number; convertedReferences: string[] }> {
  if (!COLLECTION_NAME_PATTERN.test(target)) {
    throw new RecordValidationError([
      `table name '${target}' is invalid — use lowercase letters, digits and _, starting with a letter`,
    ]);
  }
  const targetAppId = opts.targetAppId ?? appId;
  const client = await ddlPool.connect();
  let rowCount = 0;
  const convertedReferences: string[] = [];
  let schema: CollectionSchemaInput;
  try {
    await client.query('BEGIN');
    const srcSchema = await dbSchemaOf(client, appId);
    const src = await client.query<{
      fields: unknown;
      key_field: string | null;
      meta: CollectionMetaRaw;
    }>(
      'SELECT fields, key_field, meta FROM app.application_record_schema WHERE app_id = $1 AND collection = $2',
      [appId, source]
    );
    const stored = src.rows[0];
    if (!stored || !(await tableExists(client, srcSchema, source))) {
      throw new AppError(404, 'NOT_FOUND', `Collection '${source}' does not exist`);
    }
    const tgtSchema = await dbSchemaOf(client, targetAppId);
    const taken = await client.query(
      'SELECT 1 FROM app.application_record_schema WHERE app_id = $1 AND collection = $2',
      [targetAppId, target]
    );
    if ((taken.rowCount ?? 0) > 0 || (await tableExists(client, tgtSchema, target))) {
      throw nameVergeben(`A table '${target}' already exists — choose another name`, target);
    }
    const fields = Array.isArray(stored.fields) ? (stored.fields as RecordField[]) : [];
    let targetFields = fields;
    if (targetAppId !== appId) {
      const there = await client.query<{ collection: string }>(
        'SELECT collection FROM app.application_record_schema WHERE app_id = $1',
        [targetAppId]
      );
      const present = new Set(there.rows.map((r) => r.collection));
      targetFields = fields.map((f) => {
        if (f.type !== 'reference' || !f.reference || present.has(f.reference.collection)) return f;
        convertedReferences.push(f.name);
        const asText: RecordField = { ...f, type: 'text' };
        delete asText.reference;
        return asText;
      });
    }
    schema = {
      fields: targetFields,
      ...(stored.key_field ? { keyField: stored.key_field } : {}),
      // The copy carries the same unique combinations (ADR 0302).
      ...groupsOfMeta(stored.meta),
      // Rules and status chains (ADR 0405/0406) are structure — the copy keeps them too. Locking
      // and “append only” stay as before with the original (a duplicate is not a document).
      ...collectionFachregeln(stored.meta),
      // Who sees which rows (ADR 0625) — a copy must not open what the original protects (spike
      // V4, c4). Into another app only what still names a person there.
      ...zeilenregelFuerKopie(
        collectionRowAccess(stored.meta),
        fields,
        targetFields,
        targetAppId === appId
      ),
    };
    assertFieldNames(schema, target);
    await applyOnClient(client, targetAppId, target, schema, {});
    if (opts.withData) {
      await nachweisSetzen(client, { username: opts.actor.username });
      const cols = ['record_key', ...fields.map((f) => f.name)].map(columnIdent).join(', ');
      const res = await client
        .query(
          `INSERT INTO ${tableIdent(tgtSchema, target)} (${cols})
           SELECT ${cols} FROM ${tableIdent(srcSchema, source)}`
        )
        .catch((err: unknown) => {
          throw referencedError(err, target);
        });
      rowCount = res.rowCount ?? 0;
    }
    await client.query('COMMIT');
    await zeilenregelnNeuLesen();
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  await audit({
    appId: targetAppId,
    username: opts.actor.username,
    runId: opts.actor.runId ?? null,
    action: 'duplicate',
    objectType: 'application_record_schema',
    objectId: target,
    after: {
      collection: target,
      via: opts.actor.via,
      sourceCollection: source,
      ...(targetAppId !== appId ? { sourceAppId: appId } : {}),
      withData: opts.withData,
      rowCount,
      ...(convertedReferences.length > 0 ? { convertedReferences } : {}),
      ...schemaSnapshot(schema),
    },
  });
  return { collection: target, appId: targetAppId, rowCount, convertedReferences };
}

/** The kinds of the constraint names (`app.collection_constraint_name`). */
const CONSTRAINT_KINDS = ['auswahl', 'eindeutig', 'verweis'] as const;

/**
 * After the `RENAME`, constraints and indexes still carry the hash of the old name
 * (`c_` + md5(`collection.feld.art`)). `toRecordError` translates a violated constraint via
 * this name into the field — with the old hash it would find none. So they move along, as does
 * the primary key `<collection>_pkey` (the database does not rename it itself).
 */
async function renameStructureNames(
  db: Db,
  dbSchema: string,
  from: string,
  to: string,
  fields: string[],
  rules: string[] = []
): Promise<void> {
  const table = tableIdent(dbSchema, to);
  const constraints = new Map<string, string>([[`${from}_pkey`, `${to}_pkey`]]);
  // Rules (ADR 0405): their name hangs on table and rule name — `toRecordError` would otherwise find no message.
  for (const name of rules) {
    constraints.set(regelConstraint(from, { name }), regelConstraint(to, { name }));
  }
  const indexes = new Map<string, string>();
  for (const f of fields) {
    for (const k of CONSTRAINT_KINDS)
      constraints.set(constraintName(from, f, k), constraintName(to, f, k));
    indexes.set(indexName(from, f), indexName(to, f));
  }
  const cons = await db.query<{ conname: string }>(
    'SELECT conname FROM pg_constraint WHERE conrelid = to_regclass($1)',
    [table]
  );
  for (const { conname } of cons.rows) {
    const next = constraints.get(conname);
    if (next) {
      await db.query(
        `ALTER TABLE ${table} RENAME CONSTRAINT ${escapeIdentifier(conname)} TO ${escapeIdentifier(next)}`
      );
    }
  }
  const idx = await db.query<{ relname: string }>(
    `SELECT c.relname FROM pg_index i JOIN pg_class c ON c.oid = i.indexrelid
      WHERE i.indrelid = to_regclass($1)`,
    [table]
  );
  for (const { relname } of idx.rows) {
    const next = indexes.get(relname);
    if (next) {
      await db.query(
        `ALTER INDEX ${escapeIdentifier(dbSchema)}.${escapeIdentifier(relname)} RENAME TO ${escapeIdentifier(next)}`
      );
    }
  }
}

export interface RenamePlan {
  from: string;
  to: string;
  usages: CollectionUsage[];
  /** Locations that prevent the renaming (O4) — empty if it can go ahead. */
  blocked: CollectionUsage[];
  /** Notes in the core that hang on the table and move along (ADR 0349). */
  knowledge?: AnchorFollow;
}

/**
 * Renames a table (ADR 0235) — with everything that carries the
 * name, in **one** transaction: table, constraint and index names, trigger arguments,
 * platform tables (schema, history, archive, snapshots, retention, search table) and the
 * configuration of all apps (`scanCollectionUsages`). SQL that cannot be provably rewritten
 * prevents the renaming and is named (E5b-2). The mapping old → new stays for the
 * rollback of older versions (E5b-1).
 *
 * `dryRun` delivers only the plan — the same check, nothing written.
 */
export async function renameCollection(
  appId: number,
  from: string,
  to: string,
  opts: { dryRun?: boolean; actor: DdlActor }
): Promise<RenamePlan> {
  const plan = await renameCollectionInDb(appId, from, to, opts);
  // Only after the commit: the anchors in the core move along, advisory — an error there does not undo
  // the renaming (ADR 0349). In a test run only the count for the plan.
  const knowledge = await followTableRename(appId, from, to, opts.dryRun ? { dryRun: true } : {});
  return { ...plan, knowledge };
}

async function renameCollectionInDb(
  appId: number,
  from: string,
  to: string,
  opts: { dryRun?: boolean; actor: DdlActor }
): Promise<RenamePlan> {
  if (!COLLECTION_NAME_PATTERN.test(to)) {
    throw new RecordValidationError([
      `table name '${to}' is invalid — use lowercase letters, digits and _, starting with a letter`,
    ]);
  }
  if (to === from) throw new RecordValidationError(['the new name is the old one']);
  const client = await ddlPool.connect();
  let plan: RenamePlan;
  try {
    await client.query('BEGIN');
    const dbSchema = await dbSchemaOf(client, appId);
    const stored = await client.query<{ fields: unknown; meta: CollectionMetaRaw }>(
      'SELECT fields, meta FROM app.application_record_schema WHERE app_id = $1 AND collection = $2',
      [appId, from]
    );
    if (!stored.rows[0] || !(await tableExists(client, dbSchema, from))) {
      throw new AppError(404, 'NOT_FOUND', `Collection '${from}' does not exist`);
    }
    const taken = await client.query(
      'SELECT 1 FROM app.application_record_schema WHERE app_id = $1 AND collection = $2',
      [appId, to]
    );
    if ((taken.rowCount ?? 0) > 0 || (await tableExists(client, dbSchema, to))) {
      throw nameVergeben(`A table '${to}' already exists — choose another name`, to);
    }

    const scan = await scanCollectionUsages(client, { appId, schema: dbSchema, from, to });
    plan = { from, to, usages: scan.usages, blocked: blockedUsages(scan.usages) };
    if (opts.dryRun) {
      await client.query('ROLLBACK');
      return plan;
    }
    if (plan.blocked.length > 0) {
      throw new AppError(
        409,
        'CONFLICT',
        `'${from}' is used in SQL that cannot be rewritten safely: ${plan.blocked
          .map((u) => u.name)
          .join(', ')} — adjust it first`,
        { blocked: plan.blocked }
      );
    }

    await client.query(
      `ALTER TABLE ${tableIdent(dbSchema, from)} RENAME TO ${escapeIdentifier(to)}`
    );
    const fields = Array.isArray(stored.rows[0].fields)
      ? (stored.rows[0].fields as RecordField[]).map((f) => f.name)
      : [];
    const rules = (collectionFachregeln(stored.rows[0].meta).rules ?? []).map((r) => r.name);
    await renameStructureNames(client, dbSchema, from, to, fields, rules);
    // The triggers carry the name as an argument (history, search table) — attach anew.
    await client.query('SELECT app.collection_attach_triggers($1, $2, $3)', [appId, dbSchema, to]);

    await client.query(
      `UPDATE app.application_record_schema SET collection = $3, updated_at = now()
        WHERE app_id = $1 AND collection = $2`,
      [appId, from, to]
    );
    for (const table of [
      'app.application_record_history',
      'app.application_record_archive',
      'app.application_record_snapshot',
      'app.application_record_counter',
    ]) {
      await client.query(
        `UPDATE ${table} SET collection = $3 WHERE app_id = $1 AND collection = $2`,
        [appId, from, to]
      );
    }
    await client.query(
      `UPDATE app.retention_policy SET collection = $3
        WHERE target_kind = 'records' AND app_id = $1 AND collection = $2`,
      [appId, from, to]
    );
    await client.query(
      `UPDATE ${escapeIdentifier(dbSchema)}._suche SET collection = $2 WHERE collection = $1`,
      [from, to]
    );
    // The rule of the search table names its tables by name (ADR 0625): with the old name a hit of the
    // renamed protected table would fall to `ELSE true` — written anew (spike V4, c3).
    await syncSucheZeilen(client, dbSchema);
    // The auto-value trigger also carries the name as an argument (ADR 0259) — attach anew.
    await syncAuto(client, appId, dbSchema, to);
    // A maximum count from the referenced record names its table (ADR 0412) — attach anew.
    await zaehlregelnNeuAnhaengen(client, appId, dbSchema);
    await writeUsages(client, scan);
    await client.query(
      `INSERT INTO app.application_collection_rename (app_id, old_name, new_name, renamed_by)
       VALUES ($1, $2, $3, $4)`,
      [appId, from, to, opts.actor.username]
    );
    await client.query('COMMIT');
    await zeilenregelnNeuLesen();
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  await audit({
    appId,
    username: opts.actor.username,
    runId: opts.actor.runId ?? null,
    action: 'rename',
    objectType: 'application_record_schema',
    objectId: to,
    before: { collection: from },
    after: {
      collection: to,
      via: opts.actor.via,
      rewritten: plan.usages
        .filter((u) => !u.manual)
        .map((u) => ({ objectType: u.objectType, objectId: u.objectId, name: u.name })),
    },
  });
  return plan;
}

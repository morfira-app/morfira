import { createHash } from 'node:crypto';
import type { PoolClient } from 'pg';
import pg from 'pg';
import { rowAccessActive, uniqueGroupKey, type CollectionSchemaInput } from '@morfira/zod-schemas';

import { AppError } from '../../middleware/error-handler.js';
import {
  collectionFachregeln,
  collectionMetaFields,
  collectionProtection,
  collectionRowAccess,
  type CollectionMetaRaw,
} from './collection-meta.js';
import { formelFelder } from '@morfira/builder-shared';
import { protectionIssues, transitionIssues } from './protection-error.js';
import { RecordValidationError, labelIssues } from './record-schema.js';

/**
 * Where a collection lives (ADR 0211): **collection = real table** `<application.db_schema>.<collection>`.
 *
 * The schema row in `application_record_schema` remains the truth about fields, types and display;
 * the table follows it (DDL service `ddl.ts`, migration 170). This module only answers the question
 * “which table, which fields?” and delivers the **read projection**: a subquery in the
 * previous shape `(record_key, data, created_at, updated_at, anonymized_at)`, in which `data` carries the row
 * as typed JSON (`to_jsonb`: a number stays a number, a date `YYYY-MM-DD`). This way all
 * previous query building blocks (filter, paging, aggregates) read the real tables without every place
 * having to learn column SQL anew — and `RecordRow` keeps its shape.
 *
 * **Identifiers** arise only here: checked against the rule (O4) and quoted with `escapeIdentifier`.
 */

const { escapeIdentifier } = pg;

/** Collection and field names (O4): lowercase letters, digits, `_`, starting with a letter. */
export const COLLECTION_NAME_PATTERN = /^[a-z][a-z0-9_]{0,62}$/;

/** Fixed columns of every collection table — no field may be named like this. */
export const FIXED_COLUMNS = ['record_key', '_erstellt', '_geaendert', '_anonymisiert'] as const;

/** Schema of a collection (including `keyField`), as it stands in `application_record_schema`. */
export interface StoredCollectionSchema extends CollectionSchemaInput {
  collection: string;
}

export interface CollectionTable {
  /** The app that owns the table — for a foreign table (grant) **not** the caller. */
  appId: number;
  collection: string;
  dbSchema: string;
  /** Quoted, checked table name `"schema"."collection"`. */
  ident: string;
  schema: StoredCollectionSchema;
}

function assertName(kind: string, name: string): void {
  // `typeof` first: `RegExp.test(undefined)` tests the text “undefined” — and that matches.
  if (typeof name !== 'string' || !COLLECTION_NAME_PATTERN.test(name)) {
    throw new RecordValidationError([
      `${kind} '${name}' is invalid — use lowercase letters, digits and _, starting with a letter`,
    ]);
  }
}

/** Quoted column name — only for names that satisfy the rule. */
export function columnIdent(name: string): string {
  assertName('field', name);
  return escapeIdentifier(name);
}

/** Quoted table name `"schema"."collection"`. */
export function tableIdent(dbSchema: string, collection: string): string {
  if (typeof dbSchema !== 'string' || !/^[a-z][a-z0-9_]{0,47}$/.test(dbSchema)) {
    throw new RecordValidationError([`database schema '${dbSchema}' is invalid`]);
  }
  assertName('collection', collection);
  return `${escapeIdentifier(dbSchema)}.${escapeIdentifier(collection)}`;
}

/**
 * Name of a constraint — deterministic, under 63 bytes. **Identical** to `app.collection_constraint_name`
 * from migration 170 (guard: `collection-table.test.ts`).
 */
export function constraintName(collection: string, field: string, kind: string): string {
  return `c_${createHash('md5').update(`${collection}.${field}.${kind}`).digest('hex').slice(0, 24)}`;
}

interface RawTableRow {
  db_schema: string;
  collection: string;
  fields: unknown;
  key_field: string | null;
  meta?: CollectionMetaRaw;
}

function toTable(appId: number, row: RawTableRow): CollectionTable {
  return {
    appId,
    collection: row.collection,
    dbSchema: row.db_schema,
    ident: tableIdent(row.db_schema, row.collection),
    schema: {
      collection: row.collection,
      fields: Array.isArray(row.fields) ? (row.fields as StoredCollectionSchema['fields']) : [],
      ...(row.key_field ? { keyField: row.key_field } : {}),
      // Unique field combinations (ADR 0302) belong to the structure — whoever loads the schema via the
      // table (impact preview, form) must see them, otherwise they would count as new.
      ...(groupsOf(row.meta) ? { uniqueGroups: groupsOf(row.meta) } : {}),
      // Lock/retention (ADR 0320) — the deletion concept asks for it.
      ...collectionProtection(row.meta),
      // Rules and status chains (ADR 0405/0406) — `toRecordError` names field and message with them.
      ...collectionFachregeln(row.meta),
      // Who sees which rows (ADR 0625) — the structure service keeps it across every path.
      ...(collectionRowAccess(row.meta) ? { rowAccess: collectionRowAccess(row.meta)! } : {}),
    },
  };
}

function groupsOf(meta: CollectionMetaRaw): Array<{ fields: string[] }> | undefined {
  return collectionMetaFields(meta).uniqueGroups;
}

/**
 * Kind of access to a collection of **another** app (ADR 0236). Without it only the own app
 * applies: a qualified name (`stammdaten.kunden`) is
 * then unknown — administration and structure paths (DDL, export, retention …) thus stay in their app.
 */
export type CollectionAccess = 'read' | 'write';

/** `schema.collection` → parts; `null` for an unqualified name. */
export function splitQualified(collection: string): { schema: string; name: string } | null {
  const dot = collection.indexOf('.');
  if (dot < 0) return null;
  return { schema: collection.slice(0, dot), name: collection.slice(dot + 1) };
}

/**
 * The table of a collection — or `null` if the collection (its schema) does not exist.
 *
 * **Foreign tables** (`<schema>.<collection>`, ADR 0236) only with `access` and only with a grant from
 * `application_schema_grant`: `read` needs `lesen` or `schreiben`, `write` needs `schreiben`.
 * The record store runs as `app_rt`, which may write every app schema — the database does **not**
 * check along here. This function is the boundary, and every path into the record store goes through it.
 * If the grant is missing, it answers with 403 — **before** the question of whether the table exists, so that
 * foreign table names cannot be probed.
 */
export async function resolveCollectionTable(
  db: Pick<PoolClient, 'query'>,
  appId: number,
  collection: string,
  access?: CollectionAccess
): Promise<CollectionTable | null> {
  const q = typeof collection === 'string' ? splitQualified(collection) : null;
  if (q) {
    if (!access) return null;
    return resolveForeignTable(db, appId, q.schema, q.name, access);
  }
  if (!COLLECTION_NAME_PATTERN.test(collection)) return null;
  const res = await db.query<RawTableRow>(
    `SELECT a.db_schema, rs.collection, rs.fields, rs.key_field, rs.meta
       FROM app.application a
       JOIN app.application_record_schema rs ON rs.app_id = a.id AND rs.collection = $2
      WHERE a.id = $1`,
    [appId, collection]
  );
  const row = res.rows?.[0];
  return row ? toTable(appId, row) : null;
}

async function resolveForeignTable(
  db: Pick<PoolClient, 'query'>,
  appId: number,
  schema: string,
  name: string,
  access: CollectionAccess
): Promise<CollectionTable | null> {
  if (!/^[a-z][a-z0-9_]{0,47}$/.test(schema) || !COLLECTION_NAME_PATTERN.test(name)) return null;
  const grant = await db.query<{ own_schema: string | null; recht: string | null }>(
    `SELECT a.db_schema AS own_schema,
            (SELECT g.recht FROM app.application_schema_grant g
              WHERE g.app_id = a.id AND g.ziel_schema = $2) AS recht
       FROM app.application a WHERE a.id = $1`,
    [appId, schema]
  );
  const own = grant.rows?.[0];
  if (!own) return null;
  // The own schema, written qualified, is not a foreign table.
  if (own.own_schema === schema) return resolveCollectionTable(db, appId, name);
  const allowed = access === 'read' ? own.recht !== null : own.recht === 'schreiben';
  if (!allowed) {
    throw new AppError(
      403,
      'FORBIDDEN',
      `This app has no grant to ${access === 'read' ? 'read' : 'write'} '${schema}' — an admin can grant it under Access → Data access`
    );
  }
  return collectionTableBySchema(db, schema, name);
}

/**
 * The table by its place in the database — **without** asking for a grant. For whoever has already
 * passed the boundary (`resolveForeignTable`) or only names what Postgres reported (a violated
 * constraint, ADR 0641); never the way into the record store.
 */
export async function collectionTableBySchema(
  db: Pick<PoolClient, 'query'>,
  schema: string,
  name: string
): Promise<CollectionTable | null> {
  const res = await db.query<RawTableRow & { app_id: number }>(
    `SELECT a.id AS app_id, a.db_schema, rs.collection, rs.fields, rs.key_field, rs.meta
       FROM app.application a
       JOIN app.application_record_schema rs ON rs.app_id = a.id AND rs.collection = $2
      WHERE a.db_schema = $1`,
    [schema, name]
  );
  const row = res.rows?.[0];
  return row ? toTable(row.app_id, row) : null;
}

/**
 * Like `resolveCollectionTable`, but for write paths: a collection arises only explicitly
 * (O1) — whoever writes to an unknown one is told its name instead of a silent creation.
 */
export async function requireCollectionTable(
  db: Pick<PoolClient, 'query'>,
  appId: number,
  collection: string,
  access?: CollectionAccess
): Promise<CollectionTable> {
  const t = await resolveCollectionTable(db, appId, collection, access);
  if (!t) {
    throw new RecordValidationError(
      [
        `unknown collection '${collection}' — create it first (schema editor, file import or define_collection)`,
      ],
      [
        {
          field: collection,
          code: 'unknown_collection',
          message: `unknown collection '${collection}'`,
        },
      ]
    );
  }
  return t;
}

/** All collection tables of an app, sorted by name. */
export async function listCollectionTables(
  db: Pick<PoolClient, 'query'>,
  appId: number
): Promise<CollectionTable[]> {
  const res = await db.query<RawTableRow>(
    `SELECT a.db_schema, rs.collection, rs.fields, rs.key_field, rs.meta
       FROM app.application a
       JOIN app.application_record_schema rs ON rs.app_id = a.id
      WHERE a.id = $1
      ORDER BY rs.collection`,
    [appId]
  );
  return res.rows
    .filter((r) => COLLECTION_NAME_PATTERN.test(r.collection))
    .map((r) => toTable(appId, r));
}

/**
 * The read projection of a collection table — a subquery with the columns
 * `record_key, data, created_at, updated_at, anonymized_at`. `data` is the row without fixed
 * columns as JSON; empty fields are missing in it (`jsonb_strip_nulls`), as before in the JSONB data.
 */
export function recordSource(t: CollectionTable): string {
  return `(SELECT x.record_key,
            jsonb_strip_nulls(to_jsonb(x) - 'record_key' - '_erstellt' - '_geaendert' - '_anonymisiert') AS data,
            x._erstellt AS created_at, x._geaendert AS updated_at, x._anonymisiert AS anonymized_at
       FROM ${t.ident} x)`;
}

/** The fields of the schema, by name. */
export function fieldMap(
  t: CollectionTable
): Map<string, StoredCollectionSchema['fields'][number]> {
  return new Map(t.schema.fields.map((f) => [f.name, f]));
}

/**
 * Prepares data for writing (O1): unknown fields are an error with their names; an empty
 * string in a non-text field becomes `null`. The validator treats `''` everywhere as “no value”;
 * in a choice it would otherwise be a violation of the option list (CHECK), in a reference one
 * against the foreign key — a form that sends empty fields as `''` would fail on both.
 * Same rule as `app.collection_clean` (migration 170).
 */
export function prepareRow(
  t: CollectionTable,
  data: Record<string, unknown>
): Record<string, unknown> {
  const fields = fieldMap(t);
  const unknown = Object.keys(data).filter((k) => !fields.has(k));
  if (unknown.length > 0) {
    throw new RecordValidationError(
      unknown.map((k) => `${k}: unknown field in collection '${t.collection}'`),
      unknown.map((k) => ({ field: k, code: 'unknown_field', message: `${k}: unknown field` }))
    );
  }
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(data)) {
    const field = fields.get(k);
    // An empty auto value (ADR 0259) is no entry: on creation the database assigns it, and
    // on change an empty field does not delete an assigned number.
    if (field?.auto && (v === '' || v === null || v === undefined)) continue;
    const type = field?.type ?? 'text';
    out[k] = v === '' && type !== 'text' ? null : v;
  }
  return out;
}

interface PgError {
  code?: string;
  message?: string;
  constraint?: string;
  column?: string;
  detail?: string;
}

/**
 * Translates the table's constraints into the familiar field findings: the database is now the
 * boundary (also for action queries), yet the message should still name the field — with the label a
 * person knows it by (ADR 0641).
 */
export function toRecordError(err: unknown, t: CollectionTable): unknown {
  const translated = translateDatabaseError(err, t);
  return translated !== err && translated instanceof RecordValidationError
    ? new RecordValidationError(translated.errors, labelIssues(translated.issues, t.schema.fields))
    : translated;
}

function translateDatabaseError(err: unknown, t: CollectionTable): unknown {
  const e = err as PgError;
  if (!e || typeof e.code !== 'string') return err;
  const byConstraint = (kind: string) =>
    t.schema.fields.find((f) => constraintName(t.collection, f.name, kind) === e.constraint)?.name;
  switch (e.code) {
    case '42501': {
      // Row access (ADR 0625): the new or changed row would not be one of the writer's own — writing
      // for somebody else, or pushing an own row away. Any other permission error stays as it is.
      if (!/row-level security/i.test(e.message ?? '')) return err;
      return new AppError(
        403,
        'FORBIDDEN',
        `This row of '${t.collection}' would not be one of yours — you can only write rows that you may change`
      ).withMessageKey('serverErrors.records.rowWouldNotBeYours');
    }
    case '23505': {
      // A unique combination (ADR 0302): the constraint tells which one, otherwise the `detail`
      // (“Key (mitarbeiter, datum, auftrag)=(…) already exists”). On a table with a row rule there is no
      // `detail` — Postgres withholds it from a role that may not see every row. The finding carries all
      // fields — which of them is “at fault” cannot be said.
      const spalten = /^Key \(([^)]*)\)=/
        .exec(e.detail ?? '')?.[1]
        ?.split(',')
        .map((x) => x.trim().replace(/^"|"$/g, ''));
      const single = byConstraint('eindeutig');
      const group =
        t.schema.uniqueGroups?.find(
          (g) => constraintName(t.collection, uniqueGroupKey(g.fields), 'gruppe') === e.constraint
        )?.fields ?? spalten;
      if (!single && group && group.length > 1) {
        const bound = group.join(', ');
        const msg = `the combination of ${bound} already exists`;
        return new RecordValidationError(
          [msg],
          [{ field: group[0]!, fields: group, code: 'unique_combination', message: msg, bound }]
        );
      }
      const field =
        single ?? spalten?.[0] ?? (/_pkey$|^$/.test(e.constraint ?? '') ? 'record_key' : undefined);
      if (field === undefined) {
        // An index nobody declared in the data model (console, hand-written DDL): it belongs to no field.
        const msg = `a value must be unique ('${e.constraint}')`;
        return new RecordValidationError([msg], [{ code: 'unique', message: msg }]);
      }
      // Writing with the key of a row one does not see (ADR 0627): the update found nothing, the
      // insert hit the key. Said as what it is — not “must be unique”, which reads like a typo.
      if (field === 'record_key' && rowAccessActive(t.schema.rowAccess)) {
        return new AppError(
          403,
          'FORBIDDEN',
          `This row of '${t.collection}' is not one of the rows you may change — you can only change those`
        ).withMessageKey('serverErrors.records.rowNotYours');
      }
      const value = /=\((.*)\)/.exec(e.detail ?? '')?.[1] ?? '';
      return new RecordValidationError(
        [`${field}: '${value}' must be unique`],
        [{ field, code: 'unique', message: `${field}: must be unique` }]
      );
    }
    case '23502': {
      const field = e.column ?? '?';
      return new RecordValidationError(
        [`${field}: required`],
        [{ field, code: 'required', message: `${field}: required` }]
      );
    }
    case '23514': {
      // Rule on the record (ADR 0405): the admin's message on the rule's fields.
      const rule = (t.schema.rules ?? []).find(
        (r) => constraintName(t.collection, r.name, 'regel') === e.constraint
      );
      if (rule) {
        const felder =
          rule.fields && rule.fields.length > 0 ? rule.fields : formelFelder(rule.check);
        return new RecordValidationError(
          [`${rule.name}: ${rule.message}`],
          [
            {
              ...(felder[0] ? { field: felder[0] } : {}),
              ...(felder.length > 1 ? { fields: felder } : {}),
              code: 'rule',
              message: rule.message,
              bound: rule.name,
            },
          ]
        );
      }
      // Value limit (ADR 0300): usually the write check already reports it with the limit — what ends up here
      // is what slipped past it (console, action query).
      const limited = byConstraint('grenze');
      if (limited) {
        const f = t.schema.fields.find((x) => x.name === limited);
        const bound = [f?.min ?? '', f?.max ?? f?.maxLength ?? ''].join('–');
        const msg = `${limited}: value outside the limits (${bound})`;
        return new RecordValidationError(
          [msg],
          [{ field: limited, code: 'out_of_range', message: msg, bound }]
        );
      }
      const field = byConstraint('auswahl');
      if (!field) {
        // A check that does not come from the data model (console, hand-written DDL): it belongs to
        // no field — instead of an invented field `?` the finding names the constraint.
        const msg = `value violates the check '${e.constraint ?? '?'}'`;
        return new RecordValidationError([msg], [{ code: 'check', message: msg }]);
      }
      const options = t.schema.fields.find((f) => f.name === field)?.options ?? [];
      return new RecordValidationError(
        [`${field}: value is not one of the options`],
        [
          {
            field,
            code: 'option',
            message: `${field}: value is not one of the options`,
            ...(options.length > 0 ? { allowed: options.map(String) } : {}),
          },
        ]
      );
    }
    case '23503': {
      const field = byConstraint('verweis');
      // The constraint alone does not tell the direction: authored SQL is reported at the referring
      // table in both, and a table may point to itself. The detail does.
      if (field && !/still referenced/i.test(e.detail ?? '')) {
        const msg = `${field}: the referenced record does not exist`;
        return new RecordValidationError([msg], [{ field, code: 'reference', message: msg }]);
      }
      // The other direction: this record is still needed by another table (delete
      // or change key). That is not an error of a field, but of the whole record.
      const msg = `record is still referenced by another collection: ${e.detail ?? ''}`;
      return new RecordValidationError([msg], [{ code: 'referenced', message: msg }]);
    }
    case 'AK001':
    case 'AK002': {
      // Locked or to be retained (ADR 0320) — the trigger names fields and period.
      const issues = protectionIssues(err);
      return new RecordValidationError(
        issues.map((i) => i.message),
        issues
      );
    }
    case 'AK003': {
      // Status chain (ADR 0406): this transition is not allowed — with the allowed next values.
      const issues = transitionIssues(err);
      return new RecordValidationError(
        issues.map((i) => i.message),
        issues
      );
    }
    case 'AK004': {
      // Rule across several rows (ADR 0412): the admin's message on group and period.
      let detail: { rule?: string; count?: number; max?: number } = {};
      try {
        detail = JSON.parse((err as { detail?: string }).detail ?? '{}') as typeof detail;
      } catch {
        // Without readable detail the trigger's message stays.
      }
      const rule = (t.schema.groupRules ?? []).find((r) => r.name === detail.rule);
      const message = rule?.message ?? String((err as Error).message);
      const felder = rule
        ? [
            ...new Set([
              ...(rule.groupBy ?? []),
              ...(rule.start ? [rule.start] : []),
              ...(rule.end ? [rule.end] : []),
            ]),
          ]
        : [];
      return new RecordValidationError(
        [rule ? `${rule.name}: ${message}` : message],
        [
          {
            ...(felder[0] ? { field: felder[0] } : {}),
            ...(felder.length > 1 ? { fields: felder } : {}),
            code: 'group_rule',
            message,
            // `bound` names the rule: then `message` is the admin's text (GL7) — the UI shows it
            // instead of the catch-all sentence. The trigger carries both itself, so it also works
            // where the model is not at hand (ADR 0641).
            ...(rule || detail.rule ? { bound: rule?.name ?? detail.rule! } : {}),
          },
        ]
      );
    }
    case '22P02':
    case '22007':
    case '22008':
    case '22003': {
      // Postgres names neither column nor field here — the finding is one of the whole record.
      const message = `invalid value: ${String((err as Error).message)}`;
      return new RecordValidationError([message], [{ code: 'invalid_value', message }]);
    }
    default:
      return err;
  }
}

/** Number of records per collection of an app — one statement across all tables. */
export async function countRecordsByCollection(
  db: Pick<PoolClient, 'query'>,
  appId: number
): Promise<Map<string, number>> {
  const tables = await listCollectionTables(db, appId);
  if (tables.length === 0) return new Map();
  const parts = tables.map(
    (t, i) => `SELECT $${i + 1}::text AS collection, count(*)::int AS n FROM ${t.ident}`
  );
  const res = await db.query<{ collection: string; n: number }>(
    parts.join(' UNION ALL '),
    tables.map((t) => t.collection)
  );
  return new Map(res.rows.map((r) => [r.collection, Number(r.n)]));
}

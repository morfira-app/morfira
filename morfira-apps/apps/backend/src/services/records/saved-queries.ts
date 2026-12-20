import type { PoolClient, QueryConfig } from 'pg';
import pg from 'pg';
import {
  SAVED_QUERY_NAME_PATTERN,
  type DependentQueriesMode,
  type SavedQueryInput,
} from '@morfira/zod-schemas';

import { ddlPool, pool, queryReadOnly } from '../../db/pool.js';
import { logger } from '../../logger.js';
import { AppError, nameVergeben } from '../../middleware/error-handler.js';
import { assertReadOnly } from '../connectors/guards.js';

/**
 * Saved queries as views (ADR 0219) — Access' “query on
 * query”. A query is a row in `app.application_saved_query` (**the truth**) and a
 * view `<db_schema>.<name>` (which follows it). Only this module and `ddl.ts` change structure, both via
 * `ddlPool` as `app_owner` (guard `app-schema.test.ts`).
 *
 * - `security_invoker = on`: the view reads with the caller's permissions. A query in app A over
 *   a table in B without a grant stays denied for `A__lesen` — it is no tunnel past the
 *   per-app roles (ADR 0216/0217).
 * - **Never silently `CASCADE`:** if queries depend on a change (field, collection, other query),
 *   the service answers with `DependentQueriesError` (409 + list). With `recreate` they are recreated
 *   from their SQL after the change (if one fails, everything aborts), with `drop` they are removed.
 */

const { escapeIdentifier } = pg;

type Db = Pick<PoolClient, 'query'>;

export interface SavedQuery {
  name: string;
  sql: string;
  beschreibung: string | null;
  erstelltVon: string | null;
  erstelltAm: string;
  geaendertAm: string;
  /** Does the view exist in the database? `false` means: its SQL no longer matches the structure. */
  aktiv: boolean;
}

/** A dependent view — schema and name, because via grants it can live in another app. */
export interface DependentQuery {
  schema: string;
  name: string;
  /** Does it depend directly on the change (not only via another query)? */
  direct?: boolean;
}

/**
 * Dependent queries without a choice: 409 with the list, as with value losses. An `AppError`, so that
 * every path (save schema, delete collection/query, bundle) passes it through without translation.
 */
export class DependentQueriesError extends AppError {
  constructor(
    public readonly queries: DependentQuery[],
    choose: DependentQueriesMode[] = ['recreate', 'drop']
  ) {
    super(
      409,
      'CONFLICT',
      `Saved queries depend on this change: ${queries.map((q) => `${q.schema}.${q.name}`).join(', ')} — choose dependentQueries ${choose.map((c) => `'${c}'`).join(' or ')}`,
      { dependentQueries: queries, choose }
    );
    this.name = 'DependentQueriesError';
  }
}

/**
 * A view in a **different** schema that depends on an app schema (ADR 0224) — via a
 * schema grant (ADR 0217) a saved query of another app points to its tables.
 */
export interface ForeignQuery {
  schema: string;
  name: string;
  /** The app in whose schema the view lives — `null` if the schema belongs to no app. */
  appId: number | null;
  appName: string | null;
  /** Is there a saved query behind it? Without a row it is a view created by hand. */
  saved: boolean;
}

/**
 * Deleting an app on whose tables queries of other apps depend, without confirmation: 409 with the
 * list. It is confirmed with `foreignQueries=orphan` — the views go, their rows stay
 * (`aktiv: false`, “nicht angelegt” (not created)), so that the other app does not lose its SQL (ADR 0224).
/** A reference of another app to a table of the one to be deleted (ADR 0236). */
export interface ForeignUsage {
  objectType: string;
  objectId: number;
  name: string;
  appId: number | null;
  appName?: string;
  pageName?: string;
}

export class ForeignQueriesError extends AppError {
  constructor(
    public readonly queries: ForeignQuery[],
    public readonly usages: ForeignUsage[] = []
  ) {
    super(
      409,
      'CONFLICT',
      `Other apps depend on this app: ${[
        ...queries.map((q) => `${q.schema}.${q.name}`),
        ...usages.map((u) => `${u.appName ?? 'workflow'}/${u.name}`),
      ].join(', ')} — confirm with foreignQueries=orphan`,
      { foreignQueries: queries, foreignUsages: usages, confirm: 'orphan' }
    );
    this.name = 'ForeignQueriesError';
  }
}

/**
 * Views of other schemas that depend on `schema` — transitively (query on query), with app and
 * the indication whether a saved query stands behind it. The catalog query lives as a function in
 * migration 178, so that the Postgres guard checks the same one.
 */
export async function foreignQueriesOf(db: Db, schema: string): Promise<ForeignQuery[]> {
  const res = await db.query<{
    schema: string;
    name: string;
    app_id: number | null;
    app_name: string | null;
    saved: boolean;
  }>(
    `SELECT f.schema, f.name, a.id AS app_id, a.name AS app_name, q.id IS NOT NULL AS saved
       FROM app.fremde_abhaengige_views($1) f
       LEFT JOIN app.application a ON a.db_schema = f.schema
       LEFT JOIN app.application_saved_query q ON q.app_id = a.id AND q.name = f.name
      ORDER BY a.name NULLS LAST, f.schema, f.name`,
    [schema]
  );
  return res.rows.map((r) => ({
    schema: r.schema,
    name: r.name,
    appId: r.app_id,
    appName: r.app_name,
    saved: r.saved,
  }));
}

function assertQueryName(name: string): void {
  if (!SAVED_QUERY_NAME_PATTERN.test(name)) {
    throw new AppError(400, 'VALIDATION_ERROR', `Invalid query name '${name}'`);
  }
}

function viewIdent(schema: string, name: string): string {
  return `${escapeIdentifier(schema)}.${escapeIdentifier(name)}`;
}

/** Check and clean the SQL of a query: one read statement, without tokens, without trailing semicolon. */
export function normalizeQuerySql(sql: string): string {
  const text = sql.trim().replace(/;\s*$/, '').trim();
  if (text.includes('${')) {
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'A saved query cannot contain ${…} tokens — a view has no parameters; filter in the data source instead'
    );
  }
  assertReadOnly(text);
  return text;
}

async function dbSchemaOf(db: Db, appId: number): Promise<string> {
  const res = await db.query<{ db_schema: string }>(
    'SELECT db_schema FROM app.application WHERE id = $1',
    [appId]
  );
  const s = res.rows[0]?.db_schema;
  if (!s) throw new AppError(404, 'NOT_FOUND', 'App not found');
  return s;
}

/**
 * Views that depend on a relation — transitively (query on query). With `columns` only those that
 * use one of these columns (first level, `direct`); their own dependents come along in full.
 */
export async function dependentViewsOf(
  db: Db,
  relation: string,
  columns?: string[]
): Promise<DependentQuery[]> {
  const res = await db.query<{ schema: string; name: string; direct: boolean }>(
    `WITH RECURSIVE ziel AS (SELECT to_regclass($1) AS oid),
     deps AS (
       SELECT DISTINCT v.oid, true AS direkt
         FROM pg_depend d
         JOIN pg_rewrite r ON r.oid = d.objid
         JOIN pg_class v ON v.oid = r.ev_class
         JOIN ziel ON d.refobjid = ziel.oid
        WHERE d.classid = 'pg_rewrite'::regclass
          AND v.oid <> ziel.oid
          AND v.relkind = 'v'
          AND ($2::text[] IS NULL OR d.refobjsubid IN (
                SELECT attnum FROM pg_attribute WHERE attrelid = ziel.oid AND attname = ANY ($2)))
       UNION
       SELECT v.oid, false
         FROM deps
         JOIN pg_depend d ON d.refobjid = deps.oid AND d.classid = 'pg_rewrite'::regclass
         JOIN pg_rewrite r ON r.oid = d.objid
         JOIN pg_class v ON v.oid = r.ev_class AND v.oid <> deps.oid AND v.relkind = 'v'
     )
     SELECT n.nspname AS schema, c.relname AS name, bool_or(deps.direkt) AS direct
       FROM deps JOIN pg_class c ON c.oid = deps.oid JOIN pg_namespace n ON n.oid = c.relnamespace
      GROUP BY n.nspname, c.relname`,
    [relation, columns && columns.length > 0 ? columns : null]
  );
  return res.rows;
}

/** The rows for views — in creation order (older first: a view sees only older ones). */
async function rowsFor(
  db: Db,
  views: DependentQuery[]
): Promise<Array<{ id: number; app_id: number; schema: string; name: string; sql: string }>> {
  if (views.length === 0) return [];
  const res = await db.query<{
    id: number;
    app_id: number;
    schema: string;
    name: string;
    sql: string;
  }>(
    `SELECT q.id, q.app_id, a.db_schema AS schema, q.name, q.sql
       FROM app.application_saved_query q JOIN app.application a ON a.id = q.app_id
      WHERE (a.db_schema, q.name) IN (SELECT * FROM unnest($1::text[], $2::text[]))
      ORDER BY q.id`,
    [views.map((v) => v.schema), views.map((v) => v.name)]
  );
  return res.rows;
}

/** Remove views — youngest first, without `CASCADE` (the list is already transitive). */
export async function dropViews(db: Db, views: DependentQuery[]): Promise<void> {
  const rows = await rowsFor(db, views);
  const known = new Set(rows.map((r) => `${r.schema}.${r.name}`));
  // Views without a row (created by hand) last, in the order found — they must not be left dangling.
  const order = [
    ...rows.reverse().map((r) => ({ schema: r.schema, name: r.name })),
    ...views.filter((v) => !known.has(`${v.schema}.${v.name}`)),
  ];
  for (const v of order) await db.query(`DROP VIEW IF EXISTS ${viewIdent(v.schema, v.name)}`);
}

/** Create views from their stored SQL — oldest first. If one fails, it throws with the name. */
export async function recreateViews(db: Db, views: DependentQuery[]): Promise<void> {
  for (const r of await rowsFor(db, views)) {
    await createView(db, r.schema, r.name, r.sql).catch((err: unknown) => {
      const msg = err instanceof Error ? err.message : String(err);
      throw new AppError(
        409,
        'CONFLICT',
        `Saved query '${r.name}' no longer fits the new structure (${msg}) — adjust it first or choose dependentQueries 'drop'`,
        { dependentQueries: [{ schema: r.schema, name: r.name }], choose: ['drop'] }
      );
    });
  }
}

/** After a rename, update the stored SQL — Postgres has already adjusted the view. */
export async function refreshViewSql(db: Db, views: DependentQuery[]): Promise<void> {
  for (const v of views) {
    await db.query(
      `UPDATE app.application_saved_query q SET sql = trim(trailing ';' FROM trim(pg_get_viewdef(to_regclass($1), true))),
              geaendert_am = now()
         FROM app.application a
        WHERE a.id = q.app_id AND a.db_schema = $2 AND q.name = $3`,
      [`${escapeIdentifier(v.schema)}.${escapeIdentifier(v.name)}`, v.schema, v.name]
    );
  }
}

/** Delete the rows of the removed queries (mode `drop`). */
export async function deleteRows(db: Db, views: DependentQuery[]): Promise<void> {
  for (const v of views) {
    await db.query(
      `DELETE FROM app.application_saved_query q USING app.application a
        WHERE a.id = q.app_id AND a.db_schema = $1 AND q.name = $2`,
      [v.schema, v.name]
    );
  }
}

/**
 * Create a view — with the search path of the app in whose schema it lives: its SQL names tables
 * unqualified (`FROM filme`), as the test run as `__lesen` resolves them. Postgres binds the
 * names at creation; afterwards the old search path applies again. If creation fails, the
 * transaction (or the savepoint) is lost anyway and takes the setting back with it.
 *
 * Every path that creates a view comes through here — the editor, but also an imported bundle, a
 * version rollback and the start, which take the text from a stored row. The check therefore
 * happens here, not only where a person types the text: the view runs as the owner role (ADR 0624).
 */
async function createView(db: Db, schema: string, name: string, sql: string): Promise<void> {
  const text = normalizeQuerySql(sql);
  const prev = await db.query<{ p: string }>("SELECT current_setting('search_path') AS p");
  await db.query("SELECT set_config('search_path', $1, true)", [
    `${escapeIdentifier(schema)}, public`,
  ]);
  // The extended protocol takes exactly one statement: whatever the check above misses, a second
  // statement behind the view does not run as the owner (ADR 0624).
  const createStatement = {
    text: `CREATE VIEW ${viewIdent(schema, name)} WITH (security_invoker = on) AS ${text}`,
    queryMode: 'extended',
  } as QueryConfig & { queryMode: 'extended' };
  await db.query(createStatement);
  await db.query("SELECT set_config('search_path', $1, true)", [prev.rows[0]?.p ?? 'public']);
  // The schema's default privileges (ADR 0216) give views the same rights as tables — and a
  // simple view is writable in Postgres. A query, however, is only there for reading: no
  // writing through it, bypassing the record store and history.
  const writers = await db.query<{ rolname: string }>(
    `SELECT DISTINCT r.rolname FROM pg_class c, aclexplode(c.relacl) a JOIN pg_roles r ON r.oid = a.grantee
      WHERE c.oid = to_regclass($1) AND a.grantee <> c.relowner
        AND a.privilege_type IN ('INSERT', 'UPDATE', 'DELETE', 'TRUNCATE')`,
    [viewIdent(schema, name)]
  );
  for (const w of writers.rows) {
    await db.query(
      `REVOKE INSERT, UPDATE, DELETE, TRUNCATE ON ${viewIdent(schema, name)} FROM ${escapeIdentifier(w.rolname)}`
    );
  }
}

/**
 * Handle dependent queries of a structure change (for `ddl.ts` and this module): without mode
 * → `DependentQueriesError`; `drop` → views and rows gone; `recreate` → remove views now, the
 * caller recreates them after the change with `recreateViews`.
 */
export async function detachDependents(
  db: Db,
  deps: DependentQuery[],
  mode: DependentQueriesMode | undefined
): Promise<DependentQuery[]> {
  if (deps.length === 0) return [];
  if (!mode) throw new DependentQueriesError(deps);
  await dropViews(db, deps);
  if (mode === 'drop') {
    await deleteRows(db, deps);
    return [];
  }
  return deps;
}

// ── Public paths ──────────────────────────────────────────────────────────────

export async function listSavedQueries(appId: number): Promise<SavedQuery[]> {
  const res = await pool.query<{
    name: string;
    sql: string;
    beschreibung: string | null;
    erstellt_von: string | null;
    erstellt_am: Date;
    geaendert_am: Date;
    aktiv: boolean;
  }>(
    `SELECT q.name, q.sql, q.beschreibung, q.erstellt_von, q.erstellt_am, q.geaendert_am,
            to_regclass(quote_ident(a.db_schema) || '.' || quote_ident(q.name)) IS NOT NULL AS aktiv
       FROM app.application_saved_query q JOIN app.application a ON a.id = q.app_id
      WHERE q.app_id = $1 ORDER BY q.name`,
    [appId]
  );
  return res.rows.map((r) => ({
    name: r.name,
    sql: r.sql,
    beschreibung: r.beschreibung,
    erstelltVon: r.erstellt_von,
    erstelltAm: r.erstellt_am.toISOString(),
    geaendertAm: r.geaendert_am.toISOString(),
    aktiv: r.aktiv,
  }));
}

/**
 * Save a query (create or change). Beforehand a test run **as the app's reader role** — what it
 * may not read is not saved at all. Changing: view anew, dependent queries according to mode.
 */
export async function saveSavedQuery(
  appId: number,
  name: string,
  input: { sql: string; beschreibung?: string | undefined },
  username: string,
  opts: { dependentQueries?: DependentQueriesMode } = {}
): Promise<{ created: boolean }> {
  assertQueryName(name);
  const sql = normalizeQuerySql(input.sql);

  // Test run: does the app's reader role read that? (per-app roles + search path, ADR 0216)
  try {
    await queryReadOnly(`SELECT * FROM (${sql}) AS _abfrage LIMIT 0`, [], 10_000, { appId });
  } catch (err) {
    throw new AppError(
      400,
      'QUERY_ERROR',
      `The query does not run as this app: ${err instanceof Error ? err.message : String(err)}`
    );
  }

  const client = await ddlPool.connect();
  try {
    await client.query('BEGIN');
    const schema = await dbSchemaOf(client, appId);
    // No name that a table (collection) of this schema already carries.
    const clash = await client.query<{ relkind: string }>(
      `SELECT c.relkind FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
        WHERE n.nspname = $1 AND c.relname = $2`,
      [schema, name]
    );
    const kind = clash.rows[0]?.relkind;
    if (kind && kind !== 'v') {
      throw nameVergeben(`'${name}' is already a table of this app`, name);
    }
    const existing = await client.query<{ id: number }>(
      'SELECT id FROM app.application_saved_query WHERE app_id = $1 AND name = $2 FOR UPDATE',
      [appId, name]
    );
    const created = existing.rows.length === 0;
    let recreate: DependentQuery[] = [];
    if (kind === 'v') {
      const deps = await dependentViewsOf(client, viewIdent(schema, name));
      recreate = await detachDependents(client, deps, opts.dependentQueries ?? 'recreate');
      await client.query(`DROP VIEW IF EXISTS ${viewIdent(schema, name)}`);
    }
    await createView(client, schema, name, sql);
    if (created) {
      await client.query(
        `INSERT INTO app.application_saved_query (app_id, name, sql, beschreibung, erstellt_von)
         VALUES ($1, $2, $3, $4, $5)`,
        [appId, name, sql, input.beschreibung ?? null, username]
      );
    } else {
      await client.query(
        `UPDATE app.application_saved_query SET sql = $3, beschreibung = $4, geaendert_am = now()
          WHERE app_id = $1 AND name = $2`,
        [appId, name, sql, input.beschreibung ?? null]
      );
    }
    await recreateViews(client, recreate);
    await client.query('COMMIT');
    return { created };
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** Remove a query. If others depend on it: 409, unless with `dependentQueries: 'drop'`. */
export async function deleteSavedQuery(
  appId: number,
  name: string,
  opts: { dependentQueries?: DependentQueriesMode } = {}
): Promise<boolean> {
  assertQueryName(name);
  const client = await ddlPool.connect();
  try {
    await client.query('BEGIN');
    const schema = await dbSchemaOf(client, appId);
    const deps = (await dependentViewsOf(client, viewIdent(schema, name))).filter(
      (d) => !(d.schema === schema && d.name === name)
    );
    if (deps.length > 0 && opts.dependentQueries !== 'drop') {
      throw new DependentQueriesError(deps, ['drop']);
    }
    await dropViews(client, deps);
    await deleteRows(client, deps);
    await client.query(`DROP VIEW IF EXISTS ${viewIdent(schema, name)}`);
    const res = await client.query(
      'DELETE FROM app.application_saved_query WHERE app_id = $1 AND name = $2',
      [appId, name]
    );
    await client.query('COMMIT');
    return (res.rowCount ?? 0) > 0;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/**
 * Update all views of an app from their rows (import, version rollback, start) — on the
 * passed DDL client. With `replace` the set of rows is replaced beforehand (bundle). A
 * query that does not (or no longer) fit does not stop the rest: it stays as a row without a view
 * (`aktiv: false`) and appears in the log.
 */
export async function syncSavedQueriesOn(
  db: Db,
  appId: number,
  opts: { replace?: SavedQueryInput[]; username?: string } = {}
): Promise<string[]> {
  const schema = await dbSchemaOf(db, appId);
  const all = await db.query<{ name: string }>(
    'SELECT name FROM app.application_saved_query WHERE app_id = $1 ORDER BY id DESC',
    [appId]
  );
  for (const r of all.rows) await db.query(`DROP VIEW IF EXISTS ${viewIdent(schema, r.name)}`);
  if (opts.replace) {
    await db.query('DELETE FROM app.application_saved_query WHERE app_id = $1', [appId]);
    for (const q of opts.replace) {
      if (!SAVED_QUERY_NAME_PATTERN.test(q.name)) continue;
      await db.query(
        `INSERT INTO app.application_saved_query (app_id, name, sql, beschreibung, erstellt_von)
         VALUES ($1, $2, $3, $4, $5)`,
        [appId, q.name, q.sql, q.beschreibung ?? null, opts.username ?? null]
      );
    }
  }
  const failed: string[] = [];
  const rows = await db.query<{ name: string; sql: string }>(
    'SELECT name, sql FROM app.application_saved_query WHERE app_id = $1 ORDER BY id',
    [appId]
  );
  for (const r of rows.rows) {
    await db.query('SAVEPOINT abfrage');
    try {
      await createView(db, schema, r.name, r.sql);
      await db.query('RELEASE SAVEPOINT abfrage');
    } catch (err) {
      await db.query('ROLLBACK TO SAVEPOINT abfrage');
      failed.push(r.name);
      logger.warn({ err, appId, query: r.name }, 'Saved query could not be created as a view');
    }
  }
  return failed;
}

/** Like `syncSavedQueriesOn`, with its own transaction as the owner role. */
export async function syncSavedQueries(
  appId: number,
  opts: { replace?: SavedQueryInput[]; username?: string } = {}
): Promise<string[]> {
  const client = await ddlPool.connect();
  try {
    await client.query('BEGIN');
    const failed = await syncSavedQueriesOn(client, appId, opts);
    await client.query('COMMIT');
    return failed;
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
}

/** At start: recreate the missing views of all apps (the row is the truth). */
export async function ensureAllSavedQueries(): Promise<void> {
  const res = await pool.query<{ app_id: number }>(
    `SELECT DISTINCT q.app_id FROM app.application_saved_query q
      JOIN app.application a ON a.id = q.app_id
     WHERE to_regclass(quote_ident(a.db_schema) || '.' || quote_ident(q.name)) IS NULL`
  );
  for (const r of res.rows) {
    await syncSavedQueries(r.app_id).catch((err: unknown) =>
      logger.error({ err, appId: r.app_id }, 'Saved queries could not be ensured')
    );
  }
}

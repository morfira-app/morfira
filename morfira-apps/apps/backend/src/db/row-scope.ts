import { AsyncLocalStorage } from 'node:async_hooks';

import pg from 'pg';

/**
 * **Who is asking** — for the row rules of the database (row-level security, ADR 0625).
 *
 * A table with a row rule shows a runtime role nothing unless the transaction says who is asking.
 * That answer travels with the request (`AsyncLocalStorage`, like the cost bearer) and is written
 * into the transaction in **one** place, here: every connection the backend hands out learns it at
 * `BEGIN`, in the same round trip, and a single `pool.query` that names a schema with a protected
 * table gets a transaction of its own for it. No query site of the backend changes — and a path
 * that forgets the scope reads nothing instead of everything.
 *
 * The settings are transaction-local, and their names carry the app (migration 328): the key of a
 * person in one app must never fit a row of another (spike V5).
 */

/** What a person is in one app, as far as row rules care. */
export interface AppRowScope {
  /** Sees every row of the app: its manager. */
  all: boolean;
  /** The person's row in the app's people table (`${user.RECORD}`), if it is unambiguous. */
  self?: string | undefined;
  /** The person's app roles. */
  roles: readonly string[];
}

export interface RowScope {
  /** Sees every row everywhere: instance admin, runs without a human (ADR 0625, E4/E5). */
  all: boolean;
  /** The login — for rules on a text field holding it. */
  login?: string | undefined;
  apps: ReadonlyMap<number, AppRowScope>;
}

/** The scope of everything that runs without a human and of the instance admin. */
export const ALL_ROWS: RowScope = Object.freeze({ all: true, apps: new Map() });

/**
 * The scope of a caller who is nobody — an access without a person (ADR 0627, E9): a protected table
 * shows it nothing. Explicit rather than absent, so that no surrounding scope leaks into it.
 */
export const NO_ROWS: RowScope = Object.freeze({ all: false, apps: new Map() });

const storage = new AsyncLocalStorage<RowScope>();

export function runWithRowScope<T>(scope: RowScope, fn: () => T): T {
  return storage.run(scope, fn);
}

export function currentRowScope(): RowScope | undefined {
  return storage.getStore();
}

/** The current scope with one app added — for the middleware that knows the app of a request. */
export function withApp(scope: RowScope | undefined, appId: number, app: AppRowScope): RowScope {
  const apps = new Map(scope?.apps ?? []);
  apps.set(appId, app);
  return { all: scope?.all ?? false, ...(scope?.login ? { login: scope.login } : {}), apps };
}

/** Role names are `^[a-z][a-z0-9_-]*$` (migration 215); anything else does not enter the list. */
const ROLE_NAME = /^[a-z][a-z0-9_-]{0,63}$/;

/**
 * The statement that writes a scope into the running transaction — **every** setting a rule of the
 * scope's apps reads, empty where the scope has nothing (C3): a value some earlier statement left
 * on the pooled connection is overwritten, never inherited. Literals, no bound parameters: it rides
 * along with `BEGIN` in one round trip.
 */
export function rowScopeSql(scope: RowScope | undefined): string {
  const lit = (v: string) => pg.escapeLiteral(v);
  const set = (name: string, value: string) => `set_config(${lit(name)}, ${lit(value)}, true)`;
  const parts = [
    set('morfira.zeile_alle', scope?.all ? '1' : ''),
    set('morfira.zeile_login', scope?.login ? scope.login.trim().toLowerCase() : ''),
  ];
  for (const [appId, app] of scope?.apps ?? []) {
    if (!Number.isInteger(appId) || appId <= 0) continue;
    parts.push(
      set(`morfira.zeile_alle_${appId}`, app.all ? '1' : ''),
      set(`morfira.zeile_ich_${appId}`, app.self ?? ''),
      set(`morfira.zeile_rollen_${appId}`, app.roles.filter((r) => ROLE_NAME.test(r)).join(','))
    );
  }
  // The planner's just-in-time compilation cost more than the rule itself (spike V1, A4).
  return `SET LOCAL jit = off; SELECT ${parts.join(', ')}`;
}

// ── Which schemas hold a protected table ───────────────────────────────────────────────────────

let protectedSchemas = new Set<string>();
let protectedPrefixes: string[] = [];

export function setProtectedSchemas(schemas: Iterable<string>): void {
  protectedSchemas = new Set(schemas);
  protectedPrefixes = [...protectedSchemas].map((s) => `${pg.escapeIdentifier(s)}.`);
}

/** Reads from the catalog which app schemas hold a table with row security switched on. */
export async function refreshProtectedSchemas(db: {
  query: (sql: string) => Promise<{ rows: Array<{ nspname: string }> }>;
}): Promise<void> {
  const res = await db.query(
    `SELECT DISTINCT n.nspname
       FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
      WHERE c.relrowsecurity AND c.relkind = 'r'
        AND n.nspname IN (SELECT db_schema FROM app.application)`
  );
  setProtectedSchemas(res.rows.map((r) => r.nspname));
}

/** The app schemas that hold a protected table, as the catalog said last. */
export function protectedSchemaNames(): string[] {
  return [...protectedSchemas];
}

export function anyProtectedSchema(): boolean {
  return protectedSchemas.size > 0;
}

export function isProtectedSchema(schema: string | null | undefined): boolean {
  return Boolean(schema && protectedSchemas.has(schema));
}

/** Does this statement name a schema with a protected table? */
export function namesProtectedSchema(text: string): boolean {
  for (const prefix of protectedPrefixes) if (text.includes(prefix)) return true;
  return false;
}

// ── Writing the scope into transactions ────────────────────────────────────────────────────────

const BEGINS = /^\s*(BEGIN|START\s+TRANSACTION)\b[^;]*;?\s*$/i;

type AnyQuery = (...args: unknown[]) => unknown;

/**
 * A connection that tells the database who is asking as soon as a transaction begins — in the same
 * round trip as `BEGIN`. The original `query` returns on `release`.
 */
export function withRowScope<C extends pg.PoolClient>(client: C): C {
  const query = client.query as AnyQuery;
  const release = client.release;
  client.query = function (this: unknown, ...args: unknown[]) {
    const [text] = args;
    if (
      args.length === 1 &&
      typeof text === 'string' &&
      BEGINS.test(text) &&
      anyProtectedSchema()
    ) {
      return query.call(
        client,
        `${text.trim().replace(/;$/, '')}; ${rowScopeSql(currentRowScope())}`
      );
    }
    return query.apply(client, args);
  } as typeof client.query;
  client.release = ((err?: Error | boolean) => {
    client.query = query as typeof client.query;
    client.release = release;
    return release.call(client, err);
  }) as typeof client.release;
  return client;
}

/**
 * Teaches a pool the scope: its connections learn it at `BEGIN`, and a single `query` that names a
 * schema with a protected table runs in a transaction of its own that carries it.
 */
export function installRowScope(pool: pg.Pool): void {
  const connect = pool.connect.bind(pool) as AnyQuery;
  const query = pool.query.bind(pool) as (...a: unknown[]) => Promise<unknown>;

  pool.connect = (async (...args: unknown[]) => {
    // The callback form is not used by the backend; it stays as it is.
    if (args.length > 0) return connect(...args);
    return withRowScope((await connect()) as pg.PoolClient);
  }) as typeof pool.connect;

  pool.query = (async (...args: unknown[]) => {
    const [first] = args;
    const text = typeof first === 'string' ? first : (first as { text?: unknown } | null)?.text;
    if (
      typeof text !== 'string' ||
      typeof args[args.length - 1] === 'function' ||
      !namesProtectedSchema(text)
    ) {
      return query(...args);
    }
    const client = (await connect()) as pg.PoolClient;
    try {
      await client.query(`BEGIN; ${rowScopeSql(currentRowScope())}`);
      const result = await (client.query as (...a: unknown[]) => Promise<unknown>)(...args);
      await client.query('COMMIT');
      return result;
    } catch (err) {
      await client.query('ROLLBACK').catch(() => undefined);
      throw err;
    } finally {
      client.release();
    }
  }) as typeof pool.query;
}

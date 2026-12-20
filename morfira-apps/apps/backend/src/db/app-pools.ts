import { createHmac } from 'node:crypto';
import pg from 'pg';

import { config } from '../config.js';
import { logger } from '../logger.js';

const { Pool } = pg;

/**
 * Connections per app (ADR 0216). Authored SQL of an app runs as its own login role —
 * `<db_schema>__lesen` for data sources, reports, AI context, test runs; `<db_schema>__schreiben`
 * for the action steps `query`/`write`. The role is the boundary: no `app.*`, no `core.*`,
 * no foreign app schema without a grant, no role switching (spike DB roles, guard
 * `test_db_rollen_postgres.py`).
 *
 * Passwords are not stored but derived: `HMAC-SHA256(APP_DB_ROLE_SECRET, role)`.
 * After a restore (roles are objects of the server, not of the dump) startup recreates
 * them with the same passwords.
 *
 * Pools: one per app and role, **small** (`APP_POOL_MAX` connections) and only on demand;
 * connections close after `APP_POOL_IDLE_MS` of idling. But the limit applies **across all apps**:
 * at most `APP_DB_ROLE_CONNECTIONS` connections of the app roles are checked out at once; whoever
 * goes beyond waits (up to `APP_CONNECTION_WAIT_MS`), and before a new connection is created, idle
 * pools of other apps are closed. A limit per pool alone is not enough — the measurement
 * (ADR 0216: 50 apps × 2 parallel queries) ran into `too many clients` with it.
 */

export type AppRoleKind = 'lesen' | 'schreiben';

export const APP_POOL_MAX = 2;
export const APP_POOL_IDLE_MS = 10_000;
export const APP_CONNECTION_WAIT_MS = 15_000;

export function appRolesEnabled(): boolean {
  return Boolean(config.appDbRoleSecret);
}

export function appRoleName(schema: string, kind: AppRoleKind): string {
  return `${schema}__${kind}`;
}

/** Derived password of an app role — hex, hence without characters that would need quoting. */
export function appRolePassword(role: string): string {
  if (!config.appDbRoleSecret) throw new Error('APP_DB_ROLE_SECRET fehlt — keine Rollen je App');
  return createHmac('sha256', config.appDbRoleSecret).update(role).digest('hex');
}

interface Eintrag {
  pool: pg.Pool;
  zuletzt: number;
}

const pools = new Map<string, Eintrag>();
let ausgeliehen = 0;
const wartende: (() => void)[] = [];
let zuletztGewarnt = 0;

function connectionStringFor(role: string): string {
  const url = new URL(config.databaseUrl);
  url.username = role;
  url.password = appRolePassword(role);
  return url.toString();
}

function poolFor(role: string): pg.Pool {
  const vorhanden = pools.get(role);
  if (vorhanden) {
    vorhanden.zuletzt = Date.now();
    return vorhanden.pool;
  }
  const pool = new Pool({
    connectionString: connectionStringFor(role),
    max: APP_POOL_MAX,
    idleTimeoutMillis: APP_POOL_IDLE_MS,
    connectionTimeoutMillis: 5_000,
    statement_timeout: 30_000,
  });
  pool.on('error', (err) => logger.error({ err, role }, 'Unexpected DB app-pool error'));
  pools.set(role, { pool, zuletzt: Date.now() });
  return pool;
}

/**
 * Keeps the open connections of all app pools below the limit: closes — least recently used
 * first — pools whose connections are all idle. Empty pools are dropped as well.
 */
function platzSchaffen(fuer: string): void {
  const grenze = config.appDbRoleConnections;
  let offen = 0;
  for (const e of pools.values()) offen += e.pool.totalCount ?? 0;
  if (offen < grenze) return;
  const kandidaten = [...pools.entries()]
    .filter(([role, e]) => role !== fuer && (e.pool.totalCount ?? 0) === (e.pool.idleCount ?? 0))
    .sort((a, b) => a[1].zuletzt - b[1].zuletzt);
  for (const [role, e] of kandidaten) {
    if (offen < grenze) break;
    offen -= e.pool.totalCount ?? 0;
    pools.delete(role);
    void e.pool.end().catch((err: unknown) => logger.warn({ err, role }, 'App pool end failed'));
  }
}

/** Returns a slot — passed directly to the first waiter, otherwise freed. */
function freigeben(): void {
  const naechster = wartende.shift();
  if (naechster) naechster();
  else ausgeliehen--;
}

/** Takes a slot — immediately if free and nobody is waiting, otherwise in order. */
async function platzNehmen(role: string): Promise<void> {
  if (wartende.length === 0 && ausgeliehen < config.appDbRoleConnections) {
    ausgeliehen++;
    return;
  }
  // Once a minute is enough — under load there would otherwise be one line per waiter.
  if (Date.now() - zuletztGewarnt > 60_000) {
    zuletztGewarnt = Date.now();
    logger.warn(
      { role, limit: config.appDbRoleConnections, waiting: wartende.length + 1 },
      'App role connection limit reached — waiting (APP_DB_ROLE_CONNECTIONS)'
    );
  }
  await new Promise<void>((resolve, reject) => {
    const weiter = () => {
      clearTimeout(timer);
      resolve();
    };
    const timer = setTimeout(() => {
      const i = wartende.indexOf(weiter);
      if (i >= 0) wartende.splice(i, 1);
      reject(
        new Error('Zu viele gleichzeitige Datenbank-Abfragen — bitte gleich noch einmal versuchen')
      );
    }, APP_CONNECTION_WAIT_MS);
    wartende.push(weiter);
  });
}

/**
 * A connection as an app role — under the limit across all apps. `release()` frees the slot.
 */
export async function connectAppRole(schema: string, kind: AppRoleKind): Promise<pg.PoolClient> {
  const role = appRoleName(schema, kind);
  await platzNehmen(role);
  let client: pg.PoolClient;
  try {
    const pool = poolFor(role);
    if ((pool.idleCount ?? 0) === 0) platzSchaffen(role);
    client = await pool.connect();
  } catch (err) {
    freigeben();
    throw err;
  }
  const release = client.release.bind(client);
  let frei = false;
  client.release = ((err?: Error | boolean) => {
    if (!frei) {
      frei = true;
      freigeben();
    }
    return release(err);
  }) as typeof client.release;
  return client;
}

/** Closes an app's pools (app deleted, roles removed). */
export async function closeAppPools(schema: string): Promise<void> {
  for (const kind of ['lesen', 'schreiben'] as const) {
    const role = appRoleName(schema, kind);
    const e = pools.get(role);
    if (!e) continue;
    pools.delete(role);
    await e.pool.end().catch((err: unknown) => logger.warn({ err, role }, 'App pool end failed'));
  }
}

/** For tests and load measurement: open pools and checked-out connections. */
export function appPoolStats(): { pools: number; ausgeliehen: number; wartend: number } {
  return { pools: pools.size, ausgeliehen, wartend: wartende.length };
}

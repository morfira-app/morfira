import type { PoolClient, QueryResult } from 'pg';
import { nachweisSetzen } from '../records/daten-lauf.js';

import type { ContextTree } from '@morfira/types';

import { appRolesEnabled } from '../../db/app-pools.js';
import { appSuchpfad, connectAppWriter } from '../../db/pool.js';
import { ORTSZEIT_SETZEN_SQL } from '../records/locale-coerce.js';
import { withDatabaseParts } from '../database-error.js';
import { explainAuthoredError } from './authored-error.js';

/**
 * Connection for **authored SQL** of an action run (ADR 0218): the `query`/`write` steps (also
 * in skill macros) run as the app's write role `<schema>__schreiben` — not on the
 * run connection (`app_rt`), because that one sees all apps, and a role switch on the same
 * connection would be reversible via `set_config('role', …)` (spike DB roles).
 *
 * The connection opens only at the first authored step (`BEGIN`) and closes **with the run**:
 * on success it commits first, then the run transaction; on error or test run both are
 * rolled back. Consequences (deliberate, ADR 0218):
 * - Authored steps see each other (same connection), but **not** the uncommitted
 *   writes of the platform steps of the same run (`upsert_record` …) and vice versa.
 * - If a platform step writes a row and authored SQL then writes the same one, the latter waits for
 *   a lock that is only released with the run. Instead of hanging until the run time limit (measured:
 *   30 s, "Action timed out"), it aborts after `AUTHORED_LOCK_TIMEOUT` with an explanation.
 * - **The reverse likewise** (GL5, ADR 0501): if authored SQL (`write`) writes a row and a
 *   platform step (`upsert_record`) then writes the same one, the **run connection** waits for its own
 *   write role — "Create invoice" in the GaLaBau demo hung for 30 s that way and ended with "Action timed
 *   out". Postgres does not recognize this as a deadlock: both connections belong to the same run, and the
 *   cycle closes only in the Node process. That is why the run connection also gets the wait limit
 *   as soon as the own connection is open (before that the deadlock is impossible), and
 *   {@link AuthoredSession.sperreErklaeren} says what is going on — if the write role has
 *   actually written in this run; otherwise the error stays as it is.
 * - There is no shared transaction between the two `COMMIT`s: if the second fails (rarely —
 *   database connection drop), the first stays committed.
 *
 * Without per-app roles (`APP_DB_ROLE_SECRET` empty) `get()` returns the run connection — behavior as
 * before; the app's search path is then set by `runAuthoredSql` per statement (ADR 0497).
 */
export const AUTHORED_LOCK_TIMEOUT = '5s';

export interface AuthoredSession {
  get(): Promise<PoolClient>;
  commit(): Promise<void>;
  rollback(): Promise<void>;
  release(): void;
  /** The own connection, if authored SQL has opened one — otherwise `null` (ADR 0566). */
  eigene(): PoolClient | null;
  /**
   * An expired lock (`55P03`) of a platform step while authored SQL of the same run
   * has written on its own connection: the error with the explanation (GL5). Otherwise `err` unchanged.
   */
  sperreErklaeren(err: unknown): Promise<unknown>;
}

/** The explanation for a lock between authored SQL and a record step (ADR 0218/0501). */
export const SPERRE_ZWISCHEN_SCHRITTEN =
  'Die Zeile ist gesperrt — ein verfasster SQL-Schritt (write) desselben Laufs hat sie geändert. ' +
  'Verfasstes SQL läuft in eigener Verbindung und gibt die Zeile erst am Ende des Laufs frei, darum ' +
  'kann ein Datensatz-Schritt (upsert_record, delete_record …) sie im selben Lauf nicht mehr ändern ' +
  '(ADR 0218). Ändere die Zeile in einem der beiden Schritte, nicht in beiden — z. B. die Felder des ' +
  'write-Schritts in den Datensatz-Schritt übernehmen.';

export function authoredSession(
  appId: number,
  runClient: PoolClient,
  username?: string
): AuthoredSession {
  let eigen: PoolClient | null = null;
  let ohneRollen = false;
  let offen: Promise<PoolClient> | null = null;

  return {
    async get() {
      if (ohneRollen || !appRolesEnabled()) return runClient;
      if (eigen) return eigen;
      offen ??= (async () => {
        const c = await connectAppWriter(appId);
        if (!c) {
          ohneRollen = true;
          return runClient;
        }
        await c.query('BEGIN');
        await c.query(`SET LOCAL lock_timeout = '${AUTHORED_LOCK_TIMEOUT}'`);
        // From now on the run connection can wait for the own one (GL5) — the same limit for it.
        await runClient.query(`SET LOCAL lock_timeout = '${AUTHORED_LOCK_TIMEOUT}'`);
        await c.query(ORTSZEIT_SETZEN_SQL); // ADR 0408
        // Originator for the history via trigger (ADR 0213) — as the record store sets it.
        // The AI run, if one triggers the action (ADR 0251) — otherwise explicitly empty — and
        // the evidence (ADR 0420).
        await nachweisSetzen(c, { ...(username ? { username } : {}), mitLauf: true });
        eigen = c;
        return c;
      })();
      return offen;
    },
    async commit() {
      if (eigen) await eigen.query('COMMIT');
    },
    async rollback() {
      if (eigen) await eigen.query('ROLLBACK').catch(() => undefined);
    },
    release() {
      if (eigen) eigen.release();
      eigen = null;
    },
    eigene() {
      return eigen;
    },
    async sperreErklaeren(err) {
      if ((err as { code?: string } | null)?.code !== '55P03' || !eigen) return err;
      // Has the write role written in this run? Only then is it the one locking — a
      // transaction without a write has no identifier and holds no row lock.
      const geschrieben = await eigen
        .query<{ ja: boolean }>('SELECT txid_current_if_assigned() IS NOT NULL AS ja')
        .then((r) => r.rows[0]?.ja === true)
        .catch(() => false);
      return geschrieben ? new Error(SPERRE_ZWISCHEN_SCHRITTEN, { cause: err }) : err;
    },
  };
}

/**
 * Runs authored SQL — with the app's write role, if there is one. An expired lock
 * (`55P03`) on the own connection gets the explanation from ADR 0218 added; every other rejection is
 * put into words a person understands (`explainAuthoredError`, ADR 0641).
 */
export async function runAuthoredSql(
  ctx: {
    client: PoolClient;
    authoredClient?: () => Promise<PoolClient>;
    context?: Pick<ContextTree, 'app'>;
  },
  text: string,
  values: unknown[]
): Promise<QueryResult> {
  // Opening the own connection can fail as well (login of the role, connection limit), and that
  // message names roles — noise for the person, a diagnosis for the admin.
  const db = ctx.authoredClient
    ? await ctx.authoredClient().catch((err: unknown) => {
        throw withDatabaseParts(err);
      })
    : ctx.client;
  try {
    if (db !== ctx.client) return await db.query(text, values);
    return await mitSuchpfadDerApp(db, Number(ctx.context?.app['APP_ID']) || 0, () =>
      db.query(text, values)
    );
  } catch (err) {
    if (db !== ctx.client && (err as { code?: string }).code === '55P03') {
      throw new Error(
        'Die Zeile ist gesperrt — vermutlich hat ein Datensatz-Schritt desselben Laufs sie geschrieben. ' +
          'Verfasstes SQL läuft in eigener Verbindung und sieht diese Änderung erst nach dem Lauf ' +
          '(ADR 0218). Ändere die Zeile in einem der beiden Schritte, nicht in beiden.',
        { cause: err }
      );
    }
    throw await explainAuthoredError(err, text, Number(ctx.context?.app['APP_ID']) || 0);
  }
}

/**
 * Authored SQL on the **run connection** (without per-app roles) with the app's search path — only for
 * this one statement (ADR 0497, D2). The app's write role carries it itself (ADR 0216); the
 * run connection searches in the schema `app`, and an `INSERT INTO artikel` of the app did not find its table.
 * Afterwards the old path applies again, so that the platform steps of the same run do not search in the
 * app's tables. If the statement fails, the transaction (or the savepoint)
 * is lost anyway and takes the setting back with it.
 */
async function mitSuchpfadDerApp(
  db: PoolClient,
  appId: number,
  run: () => Promise<QueryResult>
): Promise<QueryResult> {
  // Read in the same transaction — the run connection sees `app.application` anyway.
  const schema =
    appId > 0
      ? (
          await db.query<{ db_schema: string | null }>(
            'SELECT db_schema FROM app.application WHERE id = $1',
            [appId]
          )
        ).rows?.[0]?.db_schema
      : null;
  if (!schema) return run();
  const vorher = await db.query<{ p: string }>("SELECT current_setting('search_path') AS p");
  await db.query("SELECT set_config('search_path', $1, true)", [appSuchpfad(schema)]);
  const res = await run();
  await db.query("SELECT set_config('search_path', $1, true)", [vorher.rows[0]?.p ?? 'public']);
  return res;
}

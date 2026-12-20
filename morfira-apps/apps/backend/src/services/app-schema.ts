import type { PoolClient } from 'pg';
import pg from 'pg';
import {
  APP_DB_SCHEMA_PATTERN,
  RESERVED_DB_SCHEMAS,
  deriveDbSchemaName,
} from '@morfira/zod-schemas';

import { ddlPool, pool } from '../db/pool.js';
import { appRoleName, appRolePassword, appRolesEnabled, closeAppPools } from '../db/app-pools.js';
import { logger } from '../logger.js';
import { AppError } from '../middleware/error-handler.js';

/**
 * Database schema per app (ADR 0210). Every app carries in
 * `application.db_schema` the name of the schema in which its tables will live.
 *
 * **The row is the truth, the schema follows it.** It is created after the row
 * (`ensureAppSchema`), at startup missing ones are caught up (`ensureAllAppSchemas`) — so
 * no app creation needs a transaction across two logins: the runtime role writes the
 * row, the owner role (`ddlPool`, `app_owner`) creates the schema. Structure in apps is changed
 * **only by the DDL service**: this module (schemas) and `records/ddl.ts` (collection tables, ADR 0212).
 *
 * Rights: tables that phase 3 creates here belong to `app_owner`; runtime (`app_rt`) and reader
 * (`app_reader`) get them via default privileges — the same rule as in the schema `app`
 * (scripts/db/rollen.sql). Without separate roles (installation before the separation) this does not apply.
 */

const { escapeIdentifier } = pg;

/** Checks a name before it lands as an identifier in DDL — rule AND reservation. */
export function assertSchemaName(name: string): void {
  if (
    !APP_DB_SCHEMA_PATTERN.test(name) ||
    RESERVED_DB_SCHEMAS.has(name) ||
    name.startsWith('pg_')
  ) {
    throw new AppError(400, 'VALIDATION_ERROR', `Invalid database schema name '${name}'`);
  }
}

/** Is the name free — neither a schema of the database nor the name of another app? */
export async function isSchemaNameFree(
  db: Pick<PoolClient, 'query'>,
  name: string
): Promise<boolean> {
  const res = await db.query<{ taken: boolean }>(
    `SELECT EXISTS (SELECT 1 FROM pg_namespace WHERE nspname = $1)
         OR EXISTS (SELECT 1 FROM app.application WHERE db_schema = $1) AS taken`,
    [name]
  );
  return !res.rows[0]?.taken;
}

/** The first free name from the suggestion: `kunden`, `kunden_2`, `kunden_3` … */
export async function uniqueDbSchemaName(
  db: Pick<PoolClient, 'query'>,
  base: string
): Promise<string> {
  const start = base || deriveDbSchemaName('');
  if (await isSchemaNameFree(db, start)) return start;
  for (let n = 2; n < 1000; n++) {
    const suffix = `_${n}`;
    const candidate = `${start.slice(0, 48 - suffix.length)}${suffix}`;
    if (await isSchemaNameFree(db, candidate)) return candidate;
  }
  throw new AppError(409, 'CONFLICT', `No free database schema name for '${base}'`);
}

/**
 * Creates the schema if it is missing, and gives runtime and reader the rights on it — idempotent.
 * The rights only if the roles exist (separate logins).
 */
export async function ensureAppSchema(name: string): Promise<void> {
  assertSchemaName(name);
  const ident = escapeIdentifier(name);
  const client = await ddlPool.connect();
  try {
    await client.query('BEGIN');
    await client.query(`CREATE SCHEMA IF NOT EXISTS ${ident}`);
    const roles = await client.query<{ rolname: string }>(
      `SELECT rolname FROM pg_roles WHERE rolname IN ('app_owner', 'app_rt', 'app_reader')`
    );
    const has = new Set(roles.rows.map((r) => r.rolname));
    if (has.has('app_owner') && has.has('app_rt') && has.has('app_reader')) {
      await client.query(`ALTER SCHEMA ${ident} OWNER TO app_owner`);
      await client.query(`GRANT USAGE ON SCHEMA ${ident} TO app_rt, app_reader`);
      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA ${ident}
           GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO app_rt`
      );
      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA ${ident}
           GRANT USAGE, SELECT, UPDATE ON SEQUENCES TO app_rt`
      );
      await client.query(
        `ALTER DEFAULT PRIVILEGES FOR ROLE app_owner IN SCHEMA ${ident}
           GRANT SELECT ON TABLES TO app_reader`
      );
    }
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  await ensureAppRoles(name);
}

/**
 * Create or catch up the app's login roles (`<schema>__lesen/__schreiben`, ADR 0216) —
 * passwords derived, rights on the own schema plus grants, search path. Without
 * `APP_DB_ROLE_SECRET` (installation before the changeover) nothing. The logic is a SQL function in
 * migration 172 — here only bound parameters.
 */
export async function ensureAppRoles(name: string): Promise<void> {
  if (!appRolesEnabled()) return;
  assertSchemaName(name);
  await ddlPool.query('SELECT app.app_rollen_anlegen($1, $2, $3)', [
    name,
    appRolePassword(appRoleName(name, 'lesen')),
    appRolePassword(appRoleName(name, 'schreiben')),
  ]);
  // Read the effect of a test run from the own connection (ADR 0566, migration 309).
  await ddlPool.query('SELECT app.vorschau_wirkung_einrichten($1)', [name]);
}

/**
 * Translate a grant (ADR 0217) into rights: `recht` = 'lesen' | 'schreiben' (read | write), `null` revokes.
 * The caller writes the row in `application_schema_grant` beforehand; without per-app roles it
 * stays with the row (it takes effect as soon as the roles are created).
 */
export async function applySchemaGrant(
  appSchema: string,
  zielSchema: string,
  recht: 'lesen' | 'schreiben' | null
): Promise<void> {
  if (!appRolesEnabled()) return;
  assertSchemaName(appSchema);
  assertSchemaName(zielSchema);
  await ddlPool.query('SELECT app.app_freigabe_anwenden($1, $2, $3)', [
    appSchema,
    zielSchema,
    recht,
  ]);
}

/**
 * Removes the schema of a deleted app together with its content — and its roles. If it is missing, there is nothing to do.
 *
 * Views of **other** apps that hang on its tables (saved queries over a grant,
 * ADR 0224) are removed beforehand expressly and in one go — not silently via `CASCADE`. The
 * follow-up question for that is asked by the delete route; here the result is in the log. Their rows in
 * `application_saved_query` stay: the other app sees the query as "not created" and keeps
 * its SQL. If anything besides these views hangs on it, `DROP VIEW` without `CASCADE` fails, and the
 * schema stays (the caller logs it).
 */
export async function dropAppSchema(name: string): Promise<{ orphaned: string[] }> {
  assertSchemaName(name);
  const client = await ddlPool.connect();
  const orphaned: string[] = [];
  try {
    await client.query('BEGIN');
    const foreign = await client.query<{ schema: string; name: string }>(
      'SELECT schema, name FROM app.fremde_abhaengige_views($1)',
      [name]
    );
    orphaned.push(...foreign.rows.map((v) => `${v.schema}.${v.name}`));
    if (foreign.rows.length > 0) {
      // One statement for all: Postgres resolves the dependencies between them itself.
      const list = foreign.rows
        .map((v) => `${escapeIdentifier(v.schema)}.${escapeIdentifier(v.name)}`)
        .join(', ');
      await client.query(`DROP VIEW IF EXISTS ${list}`);
    }
    await client.query(`DROP SCHEMA IF EXISTS ${escapeIdentifier(name)} CASCADE`);
    await client.query('COMMIT');
  } catch (err) {
    await client.query('ROLLBACK').catch(() => undefined);
    throw err;
  } finally {
    client.release();
  }
  if (orphaned.length > 0) {
    logger.warn(
      { dbSchema: name, views: orphaned },
      'Views of other apps removed with the app schema'
    );
  }
  // Also remove grants **on** this schema (ADR 0217): if a new app later got the same
  // name, the next startup would otherwise open its data to the old recipients.
  await ddlPool.query('DELETE FROM app.application_schema_grant WHERE ziel_schema = $1', [name]);
  if (appRolesEnabled()) {
    await closeAppPools(name);
    await ddlPool.query('SELECT app.app_rollen_entfernen($1)', [name]);
  }
  return { orphaned };
}

/**
 * Does structure arise as owner? (ADR 0497, finding N2.) The triggers of the app tables (search index,
 * protection against deleting retention-bound rows) run as `app_owner` (`SECURITY DEFINER`).
 * If the DDL service creates tables under another login — a test environment that knows only
 * `DATABASE_URL` with the superuser —, they belong to that one, and `app_owner` may not enter:
 * writing fails on `permission denied for table _suche`, deleting the app on its protection.
 * `null` if everything is right or `app_owner` does not exist at all (installation before the role separation).
 */
export function ddlRollenWarnung(stand: { wer: string; ownerDa: boolean }): string | null {
  if (!stand.ownerDa || stand.wer === 'app_owner') return null;
  return (
    `Structure changes run as "${stand.wer}", not app_owner — new app tables will belong to ` +
    `"${stand.wer}", and the app_owner triggers (search index, retention) cannot reach them. ` +
    'Set DDL_DATABASE_URL to the app_owner login, or with a superuser login append ' +
    '"?options=-c%20role%3Dapp_owner" (docs: DEPLOYMENT.md).'
  );
}

/** Reads the DDL service's login and warns if it is not `app_owner` (at startup). */
export async function pruefeDdlRolle(): Promise<string | null> {
  const res = await ddlPool.query<{ wer: string; owner_da: boolean }>(
    `SELECT current_user AS wer, EXISTS (SELECT 1 FROM pg_roles WHERE rolname = 'app_owner') AS owner_da`
  );
  const row = res.rows[0];
  const warnung = row ? ddlRollenWarnung({ wer: row.wer, ownerDa: row.owner_da }) : null;
  if (warnung) logger.warn({ ddlRole: row?.wer }, warnung);
  return warnung;
}

/**
 * Catches up every missing schema at startup (the row is the truth). An error does not stop
 * the startup — it is in the log, and the app keeps running as long as it has no tables there.
 */
export async function ensureAllAppSchemas(): Promise<void> {
  const res = await pool.query<{ db_schema: string | null }>(
    'SELECT db_schema FROM app.application WHERE db_schema IS NOT NULL'
  );
  for (const row of res.rows) {
    if (!row.db_schema) continue;
    try {
      await ensureAppSchema(row.db_schema);
    } catch (err) {
      logger.error({ err, dbSchema: row.db_schema }, 'App schema could not be ensured');
    }
  }
}

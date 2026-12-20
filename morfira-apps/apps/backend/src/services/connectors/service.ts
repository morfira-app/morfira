import type { ConnectorType } from '@morfira/zod-schemas';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { getDriver } from './registry.js';
import { assertReadOnly } from './guards.js';
import { resolveSecret } from '../secrets/index.js';
import './drivers/postgres.js'; // registers the postgres driver as a side effect
import './drivers/mysql.js'; // registers the mysql driver as a side effect
import './drivers/mssql.js'; // registers the mssql driver as a side effect
import './drivers/remote.js'; // registers the remote (out-of-process) driver as a side effect
import type { ConnectorRecord } from './types.js';
import { assertConnectorUsable } from '../connector-grants.js';

interface DbConnectorRow {
  id: number;
  app_id: number | null;
  type: string;
  config: ConnectorRecord['config'];
  secret_ref: string | null;
}

/**
 * Loads an active connector visible to the app and resolves its password via the secrets provider.
 *
 * Two kinds are visible (migration 107): the app's **own** (`app_id = <id>`) and the
 * **global** ones (`app_id IS NULL`) that the operator maintains once centrally — these only with a grant
 * for the app (ADR 0222). Another app's connector stays unreachable — the ID alone opens nothing.
 */
async function loadConnector(appId: number | null, connectorId: number): Promise<ConnectorRecord> {
  const res = await pool.query<DbConnectorRow & { name: string }>(
    `SELECT id, app_id, name, type, config, secret_ref FROM app.application_connector
     WHERE id = $1 AND (app_id = $2 OR app_id IS NULL) AND is_active = true`,
    [connectorId, appId]
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'CONNECTOR_NOT_FOUND', `Connector ${connectorId} not found`);
  // A global connector needs the app's grant (ADR 0222).
  await assertConnectorUsable(appId, 'db', row);

  // The `db:` reference of a global connector is resolved as a global secret — otherwise
  // it would depend on the secret stock of whichever app happens to be using it.
  const password = await resolveSecret(
    row.secret_ref,
    row.app_id === null ? {} : { appId: row.app_id }
  );
  const record: ConnectorRecord = {
    id: row.id,
    appId: row.app_id,
    type: row.type as ConnectorType,
    config: row.config,
  };
  if (password !== undefined) record.password = password;
  return record;
}

/**
 * Runs a read-only, parameterized query against an external connector. The SQL is already
 * token-resolved (`resolveSqlTokens`) by the caller, so `values` are bound `$n` parameters.
 */
export async function queryConnector(
  appId: number | null,
  connectorId: number,
  sqlText: string,
  values: unknown[]
): Promise<unknown[]> {
  assertReadOnly(sqlText);
  const connector = await loadConnector(appId, connectorId);
  const driver = getDriver(connector.type);
  if (!driver) {
    throw new AppError(
      400,
      'UNKNOWN_CONNECTOR_TYPE',
      `No driver for connector type '${connector.type}'`
    );
  }
  return driver.query(connector, sqlText, values);
}

/** Verifies a connector by running `SELECT 1`. Returns the row count (1 on success). */
export async function testConnector(appId: number | null, connectorId: number): Promise<number> {
  const rows = await queryConnector(appId, connectorId, 'SELECT 1', []);
  return rows.length;
}

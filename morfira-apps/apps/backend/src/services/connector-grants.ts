import type { PoolClient } from 'pg';

import { pool } from '../db/pool.js';
import { AppError } from '../middleware/error-handler.js';

/**
 * Grants for global connectors (ADR 0222). A connector with `app_id IS NULL` belongs to the instance;
 * an app uses it only if a row in `application_connector_grant` allows it — the same design as the
 * grants for foreign schemas (ADR 0217). Without an app (instance-wide workflow step,
 * admin at instance level) no boundary applies: there is no app whose data would need protecting.
 */

export type ConnectorArt = 'db' | 'http';

const SPALTE: Record<ConnectorArt, string> = {
  db: 'db_connector_id',
  http: 'http_connector_id',
};

/** Is the global connector granted to the app? */
export async function isConnectorGranted(
  appId: number,
  art: ConnectorArt,
  connectorId: number
): Promise<boolean> {
  const res = await pool.query(
    `SELECT 1 FROM app.application_connector_grant WHERE app_id = $1 AND ${SPALTE[art]} = $2`,
    [appId, connectorId]
  );
  return (res.rowCount ?? 0) > 0;
}

/**
 * Aborts with an explanation if an app wants to use a global connector without a grant.
 * The app's own connectors and calls without an app pass unchanged.
 */
export async function assertConnectorUsable(
  appId: number | null,
  art: ConnectorArt,
  connector: { id: number; app_id: number | null; name?: string }
): Promise<void> {
  if (appId === null || connector.app_id !== null) return;
  if (await isConnectorGranted(appId, art, connector.id)) return;
  const kind = art === 'http' ? 'HTTP' : 'database';
  const hint = 'an administrator grants access in the app administration under "Data access".';
  const named = Boolean(connector.name);
  const label = named ? `"${connector.name}"` : `#${connector.id}`;
  // One key per kind and per way of naming the connector — the params stay raw (name or id).
  const key =
    art === 'http'
      ? named
        ? 'serverErrors.servicesConnectorGrants.httpNamedNotGranted'
        : 'serverErrors.servicesConnectorGrants.httpByIdNotGranted'
      : named
        ? 'serverErrors.servicesConnectorGrants.dbNamedNotGranted'
        : 'serverErrors.servicesConnectorGrants.dbByIdNotGranted';
  throw new AppError(
    403,
    'FORBIDDEN',
    `The global ${kind} connector ${label} is not granted to this app — ${hint}`
  ).withMessageKey(key, named ? { name: connector.name! } : { id: connector.id });
}

/**
 * Creates the grants for an app's use of global connectors (SQL function from
 * migration 176 — the same rule as for existing data). For import and version restore: a bundle
 * attaches to global connectors by name; the admin who imports it wants this use.
 */
export async function grantUsedGlobalConnectors(
  db: Pick<PoolClient, 'query'>,
  appId: number,
  von: string
): Promise<number> {
  const res = await db.query<{ n: number }>(
    'SELECT app.globale_connectoren_freigeben($1, $2) AS n',
    [appId, von]
  );
  return Number(res.rows[0]?.n ?? 0);
}

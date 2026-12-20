import { Router } from 'express';
import {
  validateBody,
  AppError,
  pool,
  dbConsoleQuerySchema,
  introspectSchema,
  runDataSourceQuery,
  buildSystemContextTree,
  applyAppVariables,
  assertFeatureEnabled,
  audit,
} from './shared.js';
import type { DbConsoleQueryInput } from './shared.js';

/**
 * Admin DB console (Admin – Global, ADR 0036): a standalone, **read-only** tool that queries the
 * connected data sources ad hoc — decoupled from the page/data source editor. A pure shell
 * over existing building blocks: `introspectSchema` (schema tree) + `runDataSourceQuery(...,
 * enforceReadOnly=true)` (execution; the local pool runs in a READ-ONLY transaction, the
 * connector path additionally enforces `assertReadOnly`). Admin-only (the `adminRouter` gates with
 * `requireAuth + requireAdmin`), switchable off instance-wide via the `dbConsole` feature switch, every
 * run is audited. **No** write path: the console never sets `enforceReadOnly` to `false`.
 * Writing in the app view runs separately via `db-write.ts` (ADR 0238), DDL via `db-ddl.ts`.
 *
 * `connectorId` absent = local pool (platform DB, schema `app`); otherwise the external connector. Its
 * app reference is read by the console from the connector itself (`connectorAppId`), not from the request: an
 * own connector runs in the context of its app, a **global** one without an app.
 */
export const dbConsoleRouter = Router();

interface ConnectorSourceRow {
  id: number;
  name: string;
  type: string;
  dialect: string | null;
  /** `null` = global connector of the instance (migration 107). */
  app_id: number | null;
  app_name: string | null;
}

// GET /api/admin/db-console/sources[?appId=] — active connectors for the source picker: the global ones
// of the instance first, then those of the apps. The local pool is prepended by the frontend as a separate, clearly
// marked entry. `LEFT JOIN`: a global connector has no app — an inner
// join let it silently drop out of the list until phase 0 of the database administration.
//
// With `appId` (console in the “Datenbank” (database) workspace of an app) only what this app may use: its
// own connectors and the global ones released to it (ADR 0222).
dbConsoleRouter.get('/db-console/sources', async (req, res) => {
  await assertFeatureEnabled('dbConsole');
  const appId = optionalIdParam(req.query['appId'], 'appId');
  const result = await pool.query<ConnectorSourceRow>(
    `SELECT c.id, c.name, c.type, c.config->>'dialect' AS dialect, c.app_id, a.name AS app_name
       FROM app.application_connector c
       LEFT JOIN app.application a ON a.id = c.app_id
      WHERE c.is_active = true
        AND ($1::int IS NULL OR c.app_id = $1 OR (c.app_id IS NULL AND EXISTS (
              SELECT 1 FROM app.application_connector_grant g
               WHERE g.app_id = $1 AND g.db_connector_id = c.id)))
      ORDER BY c.app_id IS NOT NULL, a.name, c.name`,
    [appId ?? null]
  );
  const connectors = result.rows.map((r) => ({
    connectorId: r.id,
    name: r.name,
    type: r.type,
    // `remote` names its SQL dialect in the configuration (ADR 0205) — otherwise the field is missing.
    ...(r.dialect ? { dialect: r.dialect } : {}),
    appId: r.app_id,
    appName: r.app_name,
  }));
  res.json({ data: { localPoolAvailable: true, connectors } });
});

/** Parses an optional positive integer query param; throws 400 on a malformed value. */
function optionalIdParam(raw: unknown, label: string): number | undefined {
  if (typeof raw !== 'string' || raw === '') return undefined;
  const id = parseInt(raw, 10);
  if (isNaN(id) || id <= 0) throw new AppError(400, 'BAD_REQUEST', `Invalid ${label}`);
  return id;
}

/**
 * The app reference of a connector. An own connector runs in the context of **its** app (its secret
 * lives there) — regardless of what the request says. A global one runs in the context of the app from whose
 * workspace the console asks (`requestedAppId`), and then needs its grant (ADR 0222); without an
 * app (instance console under “Diagnose” (diagnostics)) there is no grant to check. Yields `0` for “no
 * app” — the same reading as with the local pool.
 */
async function connectorAppId(connectorId: number, requestedAppId: number): Promise<number> {
  const res = await pool.query<{ app_id: number | null }>(
    'SELECT app_id FROM app.application_connector WHERE id = $1 AND is_active = true',
    [connectorId]
  );
  const row = res.rows[0];
  if (!row) throw new AppError(404, 'CONNECTOR_NOT_FOUND', `Connector ${connectorId} not found`);
  return row.app_id ?? requestedAppId;
}

// GET /api/admin/db-console/schema?appId=&connectorId= — tables/columns of the target source
// (local pool without connectorId, otherwise the external connector). Feeds the schema tree + autocomplete.
dbConsoleRouter.get('/db-console/schema', async (req, res) => {
  await assertFeatureEnabled('dbConsole');
  const connectorId = optionalIdParam(req.query['connectorId'], 'connectorId');
  const requested = optionalIdParam(req.query['appId'], 'appId') ?? 0;
  const appId =
    connectorId !== undefined ? await connectorAppId(connectorId, requested) : requested;
  const schema = await introspectSchema(appId, connectorId);
  res.json({ data: schema });
});

// POST /api/admin/db-console/query — ad-hoc read-only SQL against the chosen source.
dbConsoleRouter.post('/db-console/query', validateBody(dbConsoleQuerySchema), async (req, res) => {
  await assertFeatureEnabled('dbConsole');
  const body = req.body as DbConsoleQueryInput;
  const { connectorId, query, limit } = body;
  const requested = body.appId ?? 0;
  const appId =
    connectorId !== undefined ? await connectorAppId(connectorId, requested) : requested;

  // System context (no Express `req` scope needed): allows `${app.KEY}` in the ad-hoc SQL without the
  // page/element token machinery. With an app reference, load the persistent app variables.
  const context = buildSystemContextTree({ appId, username: req.auth!.username, isAdmin: true });
  if (appId > 0) await applyAppVariables(context, appId);

  const dataSource: Record<string, unknown> = { type: 'sql', query };
  if (connectorId) dataSource['connectionId'] = connectorId;

  // enforceReadOnly=true: assertReadOnly (SELECT/WITH) + READ-ONLY transaction (local pool) or
  // read-only connector path. The console always passes this switch as true.
  let rows: unknown[] | null;
  try {
    ({ rows } = await runDataSourceQuery(dataSource, context, true, false, true));
  } catch (err) {
    // The READ_ONLY/feature guards (AppError) stay unchanged; a raw DB error of an
    // ad-hoc query (syntax, unknown relation — e.g. unqualified `application` instead of
    // `app.application`) is an input error of the operator, not a server error: surface the real
    // DB message as 400 instead of a meaningless 500 (analogous to pages.ts test-query).
    if (err instanceof AppError) throw err;
    throw new AppError(400, 'QUERY_ERROR', err instanceof Error ? err.message : 'Query failed');
  }
  const allRows = (rows ?? []) as Record<string, unknown>[];

  const cap = Math.min(Math.max(limit ?? 200, 1), 1000);
  const capped = allRows.slice(0, cap);
  const columns = capped.length > 0 ? Object.keys(capped[0] as Record<string, unknown>) : [];

  await audit({
    appId: connectorId && appId > 0 ? appId : null,
    username: req.auth!.username,
    action: 'query',
    objectType: 'db_console',
    objectId: connectorId ?? null,
    after: {
      connectorId: connectorId ?? null,
      query: query.slice(0, 500),
      rowCount: allRows.length,
    },
  });

  res.json({
    data: { columns, rows: capped, rowCount: allRows.length, truncated: allRows.length > cap },
  });
});

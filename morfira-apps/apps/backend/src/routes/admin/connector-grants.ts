import { Router } from 'express';
import { connectorGrantInputSchema } from '@morfira/zod-schemas';
import type { ConnectorGrantInput } from '@morfira/zod-schemas';

import { validateBody, AppError, audit, parseId, pool } from './shared.js';

/**
 * Grants of global connectors for an app (ADR 0222) — the same design as the grants of
 * foreign schemas (ADR 0217): one row in `application_connector_grant`, effective immediately (the
 * runtime checks it on every load of the connector), audited. Maintained in the “Datenzugriff” (data access) tab.
 */
export const connectorGrantsRouter = Router();

const TABELLE = { db: 'application_connector', http: 'application_http_connector' } as const;
const SPALTE = { db: 'db_connector_id', http: 'http_connector_id' } as const;

async function assertApp(appId: number): Promise<void> {
  const r = await pool.query('SELECT 1 FROM app.application WHERE id = $1', [appId]);
  if (r.rowCount === 0) throw new AppError(404, 'NOT_FOUND', 'App not found');
}

// GET /api/admin/apps/:appId/connector-grants — all global connectors, each with its grant state.
connectorGrantsRouter.get('/apps/:appId/connector-grants', async (req, res) => {
  const appId = parseId(req.params['appId']);
  await assertApp(appId);
  const res2 = await pool.query<{
    art: 'db' | 'http';
    id: number;
    name: string;
    typ: string;
    is_active: boolean;
    grant_id: number | null;
    erteilt_von: string | null;
    erteilt_am: Date | null;
  }>(
    `SELECT 'db' AS art, c.id, c.name, c.type AS typ, c.is_active,
            g.id AS grant_id, g.erteilt_von, g.erteilt_am
       FROM app.application_connector c
       LEFT JOIN app.application_connector_grant g ON g.db_connector_id = c.id AND g.app_id = $1
      WHERE c.app_id IS NULL
     UNION ALL
     SELECT 'http', c.id, c.name, 'http', c.is_active, g.id, g.erteilt_von, g.erteilt_am
       FROM app.application_http_connector c
       LEFT JOIN app.application_connector_grant g ON g.http_connector_id = c.id AND g.app_id = $1
      WHERE c.app_id IS NULL
     ORDER BY 3`,
    [appId]
  );
  res.json({
    data: res2.rows.map((r) => ({
      art: r.art,
      connectorId: r.id,
      name: r.name,
      typ: r.typ,
      isActive: r.is_active,
      grantId: r.grant_id,
      erteiltVon: r.erteilt_von,
      erteiltAm: r.erteilt_am ? r.erteilt_am.toISOString() : null,
    })),
  });
});

// POST /api/admin/apps/:appId/connector-grants — grant a global connector to the app.
connectorGrantsRouter.post(
  '/apps/:appId/connector-grants',
  validateBody(connectorGrantInputSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const { art, connectorId } = req.body as ConnectorGrantInput;
    await assertApp(appId);
    const c = await pool.query<{ name: string }>(
      `SELECT name FROM app.${TABELLE[art]} WHERE id = $1 AND app_id IS NULL`,
      [connectorId]
    );
    const name = c.rows[0]?.name;
    if (!name) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `No global connector #${connectorId}`
      ).withMessageKey('serverErrors.adminConnectorGrants.noGlobalConnector', { connectorId });
    }
    const row = await pool.query<{ id: number }>(
      `INSERT INTO app.application_connector_grant (app_id, ${SPALTE[art]}, erteilt_von)
       VALUES ($1, $2, $3)
       ON CONFLICT (app_id, ${SPALTE[art]}) WHERE ${SPALTE[art]} IS NOT NULL
       DO UPDATE SET erteilt_von = EXCLUDED.erteilt_von, erteilt_am = now()
       RETURNING id`,
      [appId, connectorId, req.auth!.username]
    );
    await audit({
      appId,
      username: req.auth!.username,
      action: 'grant',
      objectType: 'connector_grant',
      objectId: String(connectorId),
      after: { art, name },
    });
    res.status(201).json({ data: { id: row.rows[0]!.id } });
  }
);

// DELETE /api/admin/apps/:appId/connector-grants/:grantId — Freigabe entziehen (sofort wirksam).
connectorGrantsRouter.delete('/apps/:appId/connector-grants/:grantId', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const grantId = parseId(req.params['grantId']);
  const del = await pool.query<{
    db_connector_id: number | null;
    http_connector_id: number | null;
  }>(
    `DELETE FROM app.application_connector_grant WHERE id = $1 AND app_id = $2
     RETURNING db_connector_id, http_connector_id`,
    [grantId, appId]
  );
  const weg = del.rows[0];
  if (!weg) throw new AppError(404, 'NOT_FOUND', 'Grant not found');
  await audit({
    appId,
    username: req.auth!.username,
    action: 'revoke',
    objectType: 'connector_grant',
    objectId: String(weg.db_connector_id ?? weg.http_connector_id),
    before: { art: weg.db_connector_id !== null ? 'db' : 'http' },
  });
  res.json({ data: { id: grantId } });
});

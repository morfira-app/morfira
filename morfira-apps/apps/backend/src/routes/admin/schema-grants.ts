import { Router } from 'express';
import { schemaGrantInputSchema } from '@morfira/zod-schemas';
import type { SchemaGrantInput } from '@morfira/zod-schemas';

import { appRolesEnabled } from '../../db/app-pools.js';
import { applySchemaGrant } from '../../services/app-schema.js';
import { auditAppSql } from '../../services/app-sql-audit.js';
import { validateBody, AppError, audit, parseId, pool } from './shared.js';

/**
 * Grants of foreign app schemas (ADR 0217: exceptions as data, not in
 * the `.env`). A row in `application_schema_grant` immediately becomes `GRANT`/`REVOKE` on the
 * roles of the app (`app_freigabe_anwenden`, migration 172) and is written to the audit. Plus the
 * check of existing data (ADR 0216): stored SQL that reaches outside its own schema.
 */
export const schemaGrantsRouter = Router();

async function appSchema(appId: number): Promise<string> {
  const r = await pool.query<{ db_schema: string }>(
    'SELECT db_schema FROM app.application WHERE id = $1',
    [appId]
  );
  const s = r.rows[0]?.db_schema;
  if (!s) throw new AppError(404, 'NOT_FOUND', 'App not found');
  return s;
}

schemaGrantsRouter.get('/apps/:appId/schema-grants', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const eigenes = await appSchema(appId);
  const [grants, ziele] = await Promise.all([
    pool.query<{
      id: number;
      ziel_schema: string;
      recht: string;
      erteilt_von: string | null;
      erteilt_am: Date;
      ziel_name: string | null;
    }>(
      `SELECT g.id, g.ziel_schema, g.recht, g.erteilt_von, g.erteilt_am, a.name AS ziel_name
         FROM app.application_schema_grant g
         LEFT JOIN app.application a ON a.db_schema = g.ziel_schema
        WHERE g.app_id = $1 ORDER BY g.ziel_schema`,
      [appId]
    ),
    pool.query<{ db_schema: string; name: string }>(
      'SELECT db_schema, name FROM app.application WHERE id <> $1 ORDER BY name',
      [appId]
    ),
  ]);
  res.json({
    data: {
      dbSchema: eigenes,
      rollenAktiv: appRolesEnabled(),
      grants: grants.rows.map((g) => ({
        id: g.id,
        zielSchema: g.ziel_schema,
        zielName: g.ziel_name,
        recht: g.recht,
        erteiltVon: g.erteilt_von,
        erteiltAm: g.erteilt_am.toISOString(),
      })),
      ziele: ziele.rows.map((z) => ({ dbSchema: z.db_schema, name: z.name })),
    },
  });
});

// GET /api/admin/apps/:appId/schema-grants/incoming — the opposite direction: which apps may access the schema
// of **this** app. Feeds the “Zugriff” (access) tab of the “Datenbank” (database) workspace — whoever
// changes or deletes a table should see whom that affects outside their own app.
schemaGrantsRouter.get('/apps/:appId/schema-grants/incoming', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const eigenes = await appSchema(appId);
  const rows = await pool.query<{
    app_id: number;
    app_name: string;
    recht: string;
    erteilt_von: string | null;
    erteilt_am: Date;
  }>(
    `SELECT g.app_id, a.name AS app_name, g.recht, g.erteilt_von, g.erteilt_am
       FROM app.application_schema_grant g
       JOIN app.application a ON a.id = g.app_id
      WHERE g.ziel_schema = $1 ORDER BY a.name`,
    [eigenes]
  );
  res.json({
    data: rows.rows.map((r) => ({
      appId: r.app_id,
      appName: r.app_name,
      recht: r.recht,
      erteiltVon: r.erteilt_von,
      erteiltAm: r.erteilt_am.toISOString(),
    })),
  });
});

schemaGrantsRouter.post(
  '/apps/:appId/schema-grants',
  validateBody(schemaGrantInputSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const { zielSchema, recht } = req.body as SchemaGrantInput;
    const eigenes = await appSchema(appId);
    if (zielSchema === eigenes) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        'An app does not need a grant for its own schema'
      ).withMessageKey('serverErrors.schemaGrants.ownSchema');
    }
    const ziel = await pool.query('SELECT 1 FROM app.application WHERE db_schema = $1', [
      zielSchema,
    ]);
    if (ziel.rowCount === 0) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `"${zielSchema}" is not an app schema`
      ).withMessageKey('serverErrors.schemaGrants.notAppSchema', { zielSchema });
    }
    const row = await pool.query<{ id: number }>(
      `INSERT INTO app.application_schema_grant (app_id, ziel_schema, recht, erteilt_von)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (app_id, ziel_schema)
       DO UPDATE SET recht = EXCLUDED.recht, erteilt_von = EXCLUDED.erteilt_von, erteilt_am = now()
       RETURNING id`,
      [appId, zielSchema, recht, req.auth!.username]
    );
    await applySchemaGrant(eigenes, zielSchema, recht);
    await audit({
      appId,
      username: req.auth!.username,
      action: 'grant',
      objectType: 'schema_grant',
      objectId: zielSchema,
      after: { recht },
    });
    res.status(201).json({ data: { id: row.rows[0]!.id } });
  }
);

schemaGrantsRouter.delete('/apps/:appId/schema-grants/:grantId', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const grantId = parseId(req.params['grantId']);
  const eigenes = await appSchema(appId);
  const del = await pool.query<{ ziel_schema: string; recht: string }>(
    `DELETE FROM app.application_schema_grant WHERE id = $1 AND app_id = $2
     RETURNING ziel_schema, recht`,
    [grantId, appId]
  );
  const weg = del.rows[0];
  if (!weg) throw new AppError(404, 'NOT_FOUND', 'Grant not found');
  await applySchemaGrant(eigenes, weg.ziel_schema, null);
  await audit({
    appId,
    username: req.auth!.username,
    action: 'revoke',
    objectType: 'schema_grant',
    objectId: weg.ziel_schema,
    before: { recht: weg.recht },
  });
  res.json({ data: { id: grantId } });
});

schemaGrantsRouter.get('/apps/:appId/sql-audit', async (req, res) => {
  const appId = parseId(req.params['appId']);
  res.json({ data: await auditAppSql(appId) });
});

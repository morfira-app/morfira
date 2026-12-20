import { Router } from 'express';
import type { DdlScriptInput } from '@morfira/zod-schemas';
import { ddlScriptSchema } from '@morfira/zod-schemas';

import { SchemaLossError, schemaLossConflict } from '../../services/records/ddl.js';
import { planDdl, runDdl, tableDdl } from '../../services/records/ddl-script.js';
import { RecordValidationError } from '../../services/records/record-schema.js';
import { AppError, parseId, validateBody } from './shared.js';

/**
 * DDL translator (ADR 0237): the “SQL” tab and the console send
 * DDL here, not to the database. Admin-only via the `adminRouter`.
 */
export const dbDdlRouter = Router();

// POST /api/admin/apps/:appId/db/ddl — plan (`dryRun`) or execution of a DDL script.
dbDdlRouter.post('/apps/:appId/db/ddl', validateBody(ddlScriptSchema), async (req, res) => {
  const appId = parseId(req.params['appId']);
  const body = req.body as DdlScriptInput;
  try {
    const plan = body.dryRun
      ? await planDdl(appId, body.sql)
      : await runDdl(appId, body.sql, {
          ...(body.confirmLoss !== undefined ? { confirmLoss: body.confirmLoss } : {}),
          ...(body.dependentQueries ? { dependentQueries: body.dependentQueries } : {}),
          actor: { username: req.auth!.username, via: 'ddl' },
        });
    res.json({ data: plan });
  } catch (err) {
    // Loss first — `SchemaLossError` is also a `RecordValidationError` (409 with the bill, as with
    // the form, instead of 400).
    if (err instanceof SchemaLossError) throw schemaLossConflict(err);
    if (err instanceof RecordValidationError) {
      throw new AppError(400, 'VALIDATION_ERROR', err.errors.join(' '), { issues: err.issues });
    }
    throw err;
  }
});

// GET /api/admin/apps/:appId/db/ddl/:collection — the definition of a table as DDL (return path).
dbDdlRouter.get('/apps/:appId/db/ddl/:collection', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const collection = String(req.params['collection'] ?? '');
  res.json({ data: { sql: await tableDdl(appId, collection) } });
});

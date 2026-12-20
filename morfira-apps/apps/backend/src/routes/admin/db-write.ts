import { Router } from 'express';
import type { ConsoleWriteInput } from '@morfira/zod-schemas';
import { consoleWriteSchema } from '@morfira/zod-schemas';

import { planConsoleWrite, runConsoleWrite } from '../../services/records/console-write.js';
import { assertFeatureEnabled, parseId, validateBody } from './shared.js';

/**
 * Writing in the console (ADR 0238) — deliberately **next to** the
 * reading console (`db-console.ts`), which has no write path and will not get one. Only in the
 * app view: writing happens as the write role of the app, never as the platform. The same switch
 * `dbConsole`; admin-only via the `adminRouter`.
 */
export const dbWriteRouter = Router();

// POST /api/admin/apps/:appId/db/write — preview (`dryRun`) or execution of an action query.
dbWriteRouter.post('/apps/:appId/db/write', validateBody(consoleWriteSchema), async (req, res) => {
  await assertFeatureEnabled('dbConsole');
  const appId = parseId(req.params['appId']);
  const body = req.body as ConsoleWriteInput;
  const result = body.dryRun
    ? await planConsoleWrite(appId, body.sql)
    : await runConsoleWrite(appId, body.sql, {
        ...(body.confirmTable !== undefined ? { confirmTable: body.confirmTable } : {}),
        username: req.auth!.username,
      });
  res.json({ data: result });
});

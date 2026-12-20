import { pool } from '../db/pool.js';
import { logger } from '../logger.js';
import { dropAppSchema } from './app-schema.js';
import { deleteAppResources } from './resource-storage.js';

/**
 * Remove a just-created, never-used app again — after a failed import (ADR 0497,
 * follow-up D3). **First the schema, then the row:** the protection on the app row (ADR 0320) counts on
 * deletion the retention-bound rows of its tables — as `app_owner`. If the tables belong
 * to someone else (test environment without DDL pool, finding N2), the `DELETE` failed on `permission
 * denied`, the error was swallowed, and the schema went anyway: an app without a schema (N1, reproduced with
 * four of five demo packages). Without a schema there is nothing to count. If the row
 * fails anyway, that is in the log; startup recreates the schema of a leftover row
 * (`ensureAllAppSchemas`), so the app stays usable and deletable. Cleaning up never hides the
 * actual error — it does not throw.
 */
export async function entferneUnfertigeApp(appId: number, dbSchema: string | null): Promise<void> {
  try {
    if (dbSchema) await dropAppSchema(dbSchema);
  } catch (err) {
    logger.error({ err, appId, dbSchema }, 'Cleanup after failed import: schema not dropped');
  }
  try {
    await pool.query('DELETE FROM app.application WHERE id = $1', [appId]);
  } catch (err) {
    logger.error({ err, appId }, 'Cleanup after failed import: app row not removed');
    return;
  }
  await deleteAppResources(appId).catch((err: unknown) =>
    logger.error({ err, appId }, 'Cleanup after failed import: resources not removed')
  );
}

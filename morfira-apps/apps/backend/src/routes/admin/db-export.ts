import { Router } from 'express';
import { resolveSqlTokens } from '@morfira/token-resolver';
import type { DbExportInput } from '@morfira/zod-schemas';
import { dbExportSchema } from '@morfira/zod-schemas';

import { logger } from '../../logger.js';
import { assertReadOnly } from '../../services/connectors/guards.js';
import {
  EXPORT_CONTENT_TYPE,
  exportFileName,
  planExport,
  runExport,
  type ExportResult,
} from '../../services/db-export.js';
import {
  AppError,
  applyAppVariables,
  assertFeatureEnabled,
  audit,
  buildSystemContextTree,
  parseId,
  validateBody,
} from './shared.js';

/**
 * Export of a database object as a file: own
 * table, view/released table or reading query, as CSV, XLSX or JSON — streamed,
 * without a row limit (except that of an Excel sheet). Admin-only via the `adminRouter`.
 *
 * A file response (no `{ data }` wrapper), like `audit.csv`. **Every export is in the log**
 * — with source, format, row count and duration: an export is the way personal data
 * leaves the instance. An aborted download is logged as aborted.
 */
export const dbExportRouter = Router();

dbExportRouter.post('/apps/:appId/db/export', validateBody(dbExportSchema), async (req, res) => {
  const appId = parseId(req.params['appId']);
  const { source, format } = req.body as DbExportInput;

  // A freely written query is console work: the same switch, the same read check,
  // the same `${app.KEY}` tokens as there.
  let resolved: { text: string; values: unknown[] } | undefined;
  if (source.kind === 'query') {
    await assertFeatureEnabled('dbConsole');
    const context = buildSystemContextTree({ appId, username: req.auth!.username, isAdmin: true });
    await applyAppVariables(context, appId);
    resolved = resolveSqlTokens(source.sql, context, true);
    assertReadOnly(resolved.text);
  }
  const plan = await planExport(appId, source, resolved);

  const started = Date.now();
  let closed = false;
  res.on('close', () => {
    if (!res.writableFinished) closed = true;
  });

  let result: ExportResult | null = null;
  let failure: string | null = null;
  try {
    result = await runExport(appId, plan, format, res, {
      onReady: () => {
        res.setHeader('Content-Type', EXPORT_CONTENT_TYPE[format]);
        res.setHeader(
          'Content-Disposition',
          `attachment; filename="${exportFileName(plan.baseName, format)}"`
        );
        res.setHeader('Cache-Control', 'no-store');
      },
      isAborted: () => closed,
    });
  } catch (err) {
    // Before the first byte an error is a normal response: a permission, syntax or
    // size error of the operator as 400 with the real message (like the console).
    if (!res.headersSent) {
      if (err instanceof AppError) throw err;
      throw new AppError(400, 'QUERY_ERROR', err instanceof Error ? err.message : 'Export failed');
    }
    // After that no error response can be sent anymore — the file breaks off, and the log
    // says why.
    failure = err instanceof Error ? err.message : String(err);
    logger.error({ err, appId }, 'db export failed mid-stream');
    res.destroy(err instanceof Error ? err : undefined);
  }

  await audit({
    appId,
    username: req.auth!.username,
    action: 'export',
    objectType: 'db_export',
    objectId: source.kind === 'query' ? null : source.name,
    after: {
      source: source.kind,
      ...(source.kind === 'relation' && source.schema ? { schema: source.schema } : {}),
      ...(source.kind === 'query' ? { query: source.sql.slice(0, 500) } : {}),
      format,
      rowCount: result?.rowCount ?? null,
      durationMs: Date.now() - started,
      ...(result?.aborted ? { aborted: true } : {}),
      ...(failure ? { failure: failure.slice(0, 300) } : {}),
    },
  });
});

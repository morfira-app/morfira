import { Router } from 'express';
import { AppError } from '../../middleware/error-handler.js';
import {
  listDiagnosticErrors,
  readRequestThread,
} from '../../services/diagnostics/error-buffer.js';

/**
 * The **thread** and the error buffer as an admin API (ADR 0144).
 *
 * `GET /api/admin/diagnostics/requests/:requestId` answers the one question an admin has after
 * a message: *“What does the server know about this request?”* — errors, runs, events,
 * AI runs. That is the log viewer the target customer needs: not “all lines” but
 * “this request”.
 *
 * `GET /api/admin/diagnostics/errors` returns the rolling buffer — **also** the errors that
 * occurred in the browser and until then left no trace on the server side (D9).
 */
export const diagnosticsRouter = Router();

/** An identifier as `resolveRequestId` assigns it — nothing else is looked up. */
const SAFE_ID = /^[A-Za-z0-9._-]{1,64}$/;

diagnosticsRouter.get('/diagnostics/requests/:requestId', async (req, res) => {
  const raw = req.params['requestId'];
  const requestId = Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
  if (!SAFE_ID.test(requestId)) {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid requestId');
  }
  res.json({ data: await readRequestThread(requestId) });
});

diagnosticsRouter.get('/diagnostics/errors', async (req, res) => {
  const source = req.query['source'];
  res.json({
    data: await listDiagnosticErrors({
      ...(typeof req.query['since'] === 'string' ? { since: req.query['since'] } : {}),
      ...(typeof req.query['route'] === 'string' ? { route: req.query['route'] } : {}),
      ...(source === 'server' || source === 'client' ? { source } : {}),
      ...(typeof req.query['limit'] === 'string' ? { limit: Number(req.query['limit']) } : {}),
    }),
  });
});

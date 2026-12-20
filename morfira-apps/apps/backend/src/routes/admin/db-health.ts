import { Router } from 'express';

import { cancelQuery, instanceHealth, tableHealth } from '../../services/db-health.js';
import { AppError, parseId } from './shared.js';

/**
 * Health of the database (ADR 0239). Admin-only via the
 * `adminRouter`: per app its tables, for the instance running queries, locks, connections.
 */
export const dbHealthRouter = Router();

// GET /api/admin/apps/:appId/db/health — size, rows, maintenance, index usage per table.
dbHealthRouter.get('/apps/:appId/db/health', async (req, res) => {
  res.json({ data: await tableHealth(parseId(req.params['appId'])) });
});

// GET /api/admin/db-health — running queries (without values), locks, connections.
dbHealthRouter.get('/db-health', async (_req, res) => {
  res.json({ data: await instanceHealth() });
});

// POST /api/admin/db-health/cancel/:pid — cancel a platform query (logged).
dbHealthRouter.post('/db-health/cancel/:pid', async (req, res) => {
  const pid = Number(req.params['pid']);
  if (!Number.isInteger(pid) || pid <= 0) throw new AppError(400, 'BAD_REQUEST', 'Invalid pid');
  res.json({ data: { cancelled: await cancelQuery(pid, req.auth!.username) } });
});

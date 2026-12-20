import { Router, type Request } from 'express';
import { AppError } from '../middleware/error-handler.js';
import { audit } from '../services/audit-service.js';
import { papierkorbListe, papierkorbWiederherstellen } from '../services/records/papierkorb.js';

/**
 * Recycle bin of an app (ADR 0612). Mounted under `/api/apps/:appId/papierkorb` behind
 * `requireRole('admin')` — decision of 2026-12-16: the app's managers restore, as they manage its
 * roles. Never on a shared device (`keineGeraetSitzung`).
 */
export const papierkorbRouter = Router({ mergeParams: true });

function zahl(raw: string | string[] | undefined, was: string): number {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  if (!Number.isInteger(n) || n <= 0) throw new AppError(400, 'BAD_REQUEST', `Invalid ${was}`);
  return n;
}
const appIdVon = (req: Request) => zahl(req.params['appId'], 'appId');

// GET /api/apps/:appId/papierkorb — deleted records that can still be restored.
papierkorbRouter.get('/', async (req, res) => {
  res.json({ data: await papierkorbListe(appIdVon(req)) });
});

// POST /api/apps/:appId/papierkorb/:eintragId/wiederherstellen — put a record back.
papierkorbRouter.post('/:eintragId/wiederherstellen', async (req, res) => {
  const appId = appIdVon(req);
  const eintrag = await papierkorbWiederherstellen(
    appId,
    zahl(req.params['eintragId'], 'eintragId'),
    req.auth!.username
  );
  await audit({
    appId,
    username: req.auth!.username,
    action: 'restore',
    objectType: 'application_record',
    objectId: `${eintrag.collection}/${eintrag.recordKey}`,
    after: { collection: eintrag.collection, recordKey: eintrag.recordKey, from: 'papierkorb' },
  });
  res.json({ data: eintrag });
});

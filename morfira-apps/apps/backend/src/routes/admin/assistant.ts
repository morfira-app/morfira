import { Router } from 'express';
import { listViewCandidates } from '../../services/assistant/view-registry.js';
import { assistantUsage } from '../../services/assistant/usage.js';
import { parseId } from './shared.js';

export const assistantRouter = Router();

/**
 * GET /api/admin/apps/:appId/assistant/views — the view overview of the administration.
 *
 * Shows **all** data sources of the app, not only the released ones: the admin should see what they
 * could release and what stands in the way of a release. The reasons come as codes; the sentences
 * for them are in the UI.
 */
assistantRouter.get('/apps/:appId/assistant/views', async (req, res) => {
  const appId = parseId(req.params['appId']);
  res.json({ data: await listViewCandidates(appId) });
});

/**
 * GET /api/admin/apps/:appId/assistant/usage?days=30 — evidence and product signal in one.
 *
 * The evidence answers “who saw what when"; the signal answers the more interesting
 * question: **which form is missing?** Every question the assistant could not answer is a
 * hint at it — and only these appear verbatim in the log (ADR 0102).
 */
assistantRouter.get('/apps/:appId/assistant/usage', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const days = Number(req.query['days'] ?? 30);
  res.json({ data: await assistantUsage(appId, Number.isFinite(days) ? days : 30) });
});

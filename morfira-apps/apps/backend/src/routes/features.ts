import { Router } from 'express';
import { requireAuth } from '../middleware/auth.js';
import { getFeatureFlags } from '../services/feature-flags.js';

export const featuresRouter = Router();

/**
 * GET /api/features — the instance-wide feature/module switches, readable by **every** signed-in
 * user (analogous to `/api/branding`): the app shell hides UI accordingly (e.g. the AI button) when
 * a module is switched off. Maintenance is admin-only under `/api/admin/instance-settings/features`,
 * the actual enforcement happens server-side at the respective chokepoints (not mere UI gating).
 */
featuresRouter.get('/', requireAuth, async (_req, res) => {
  res.json({ data: await getFeatureFlags() });
});

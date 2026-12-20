import { Router } from 'express';
import {
  pruefstandBlickSchema,
  sichtUrteilAnfrageSchema,
  type PruefstandBlick,
  type SichtUrteilAnfrage,
} from '@morfira/zod-schemas';

import { aiLimiter, validateBody, AppError, assertFeatureEnabled } from './shared.js';
import { sichtStatus, sichtUrteil } from '../../services/ai/sicht-urteil.js';
import { blickAufSeite, sitzungAus } from '../../services/ai/tools-blick.js';

/**
 * The vision channel (“Sicht”) of the test bench (ADR 0481): image verdicts via the LLM facade, admins only.
 *
 * No agent path — no tool of the assistant and no MCP access calls this. The test bench
 * (`scripts/pruefstand.mjs --sicht …`) first asks the status (calls no model), then one verdict
 * per image. Only the usage row of the facade is written (`ai_usage`, kind `sicht`).
 */
export const pruefstandRouter = Router();

const sichtLimiter = aiLimiter();

function appIdAus(roh: unknown): number | null {
  if (typeof roh !== 'string' || roh === '') return null;
  const id = Number(roh);
  if (!Number.isInteger(id) || id <= 0)
    throw new AppError(400, 'BAD_REQUEST', 'appId must be a number');
  return id;
}

// GET /api/admin/pruefstand/sicht[?appId=&model=] — would an image go out, to whom, with which
// model? Calls no model. If the PII protection is on, the response says so (E4).
pruefstandRouter.get('/pruefstand/sicht', async (req, res) => {
  const model =
    typeof req.query['model'] === 'string' && req.query['model'] !== ''
      ? req.query['model']
      : undefined;
  if (model && model.length > 200) throw new AppError(400, 'BAD_REQUEST', 'model is too long');
  res.json({ data: await sichtStatus(model, appIdAus(req.query['appId'])) });
});

// POST /api/admin/pruefstand/sicht-urteil — an image (or a pair) against the checklist.
pruefstandRouter.post(
  '/pruefstand/sicht-urteil',
  sichtLimiter,
  validateBody(sichtUrteilAnfrageSchema),
  async (req, res) => {
    await assertFeatureEnabled('ai');
    res.json({ data: await sichtUrteil(req.body as SichtUrteilAnfrage) });
  }
);

// POST /api/admin/pruefstand/blick — a model-free view of a page, as the requesting admin
// (ADR 0500, follow-up G4c). The test bench uses it to warm up the service before the first run: the first
// view after a cold start ran into the time limit (25 s) and counted as a failed attempt of the assistant.
// Reads only — no audit entry (`ADMIN_AUDIT_EXEMPT`). Without the service `available: false`.
pruefstandRouter.post(
  '/pruefstand/blick',
  validateBody(pruefstandBlickSchema),
  async (req, res) => {
    const { appId, page } = req.body as PruefstandBlick;
    const start = Date.now();
    const blick = await blickAufSeite(appId, page, sitzungAus(req.auth!), ['desktop']);
    res.json({
      data: blick
        ? {
            available: true,
            ms: Date.now() - start,
            findings: blick.teile.reduce((n, t) => n + t.befunde.length, 0),
          }
        : { available: false },
    });
  }
);

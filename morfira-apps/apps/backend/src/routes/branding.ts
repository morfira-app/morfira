import { Router } from 'express';
import { z } from 'zod';
import { requireAuth } from '../middleware/auth.js';
import { validateBody } from '../middleware/validate.js';
import { getBranding } from '../services/instance-settings.js';
import {
  instanceCurrency,
  instanceDefaultLocale,
  instanceRegion,
  setUserLocale,
  storedUserLocale,
} from '../services/locale.js';

export const brandingRouter = Router();

/**
 * GET /api/branding — the instance-wide branding (system logo + title) shown in the app-shell header.
 * Readable by **every** signed-in user (not admin-gated): the header renders it for everyone, while
 * editing lives admin-only under `/api/admin/instance-settings`.
 *
 * It also carries the language settings the shell needs at start (ADR 0589): the instance default
 * and the language the signed-in person chose — the shell loads this response once anyway — plus
 * region and currency of the instance (ADR 0590).
 */
brandingRouter.get('/', requireAuth, async (req, res) => {
  const [branding, userLocale] = await Promise.all([
    getBranding(),
    storedUserLocale(req.auth!.username),
  ]);
  res.json({
    data: {
      ...branding,
      locale: {
        default: instanceDefaultLocale(),
        user: userLocale,
        // Region and currency of the instance (ADR 0590): how dates, numbers and amounts look.
        region: instanceRegion(),
        currency: instanceCurrency(),
      },
    },
  });
});

const localeBodySchema = z.object({
  // ISO 639-1; `null` forgets the choice (then browser and instance default apply again). The set of
  // languages lives in the frontend (ADR 0026, G6) — the server checks the format only.
  locale: z
    .string()
    .regex(/^[a-z]{2}$/)
    .nullable(),
});

/**
 * PUT /api/branding/locale — store the signed-in person's own language choice (ADR 0589). Only ever
 * for oneself: the person comes from the authentication, never from the request.
 */
brandingRouter.put('/locale', requireAuth, validateBody(localeBodySchema), async (req, res) => {
  const { locale } = req.body as z.infer<typeof localeBodySchema>;
  await setUserLocale(req.auth!.username, locale);
  res.json({ data: { locale } });
});

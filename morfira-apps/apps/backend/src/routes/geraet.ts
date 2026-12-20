import { Router, type Request } from 'express';
import {
  geraetEntsperrenSchema,
  geraetPinAnmeldungSchema,
  type GeraetEntsperrenInput,
  type GeraetPinAnmeldungInput,
} from '@morfira/zod-schemas';

import { requireAuth, signToken } from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { validateBody } from '../middleware/validate.js';
import { audit } from '../services/audit-service.js';
import {
  PERSON_SITZUNG_STUNDEN,
  passwortEntsperren,
  personenDesGeraets,
  pinAnmelden,
} from '../services/auth/geraete.js';
import type { AuthIdentity } from '../services/auth/index.js';
import { identityToPayload } from './auth.js';

/**
 * The person picker of a shared device (ADR 0328), under `/api/auth/geraet`. All three paths
 * require a device session — `requireAuth` lets such a session only through to here
 * (`DEVICE_PATHS`).
 *
 * A router of its own, because it needs its own throttle (`geraetLimiter`, 60 per minute): under the
 * sign-in throttle (10), a few person switches with a mistyped PIN would lock the tablet for
 * everyone. The lock per device and person protects against trying PINs one after another.
 */
export const geraetRouter = Router();

function requireGeraet(req: Request): { id: number; login: string } {
  if (!req.auth?.geraet) throw new AppError(403, 'FORBIDDEN', 'Only a device session');
  return { id: req.auth.userId, login: req.auth.username };
}

/** The PIN session: the person, on the device, without admin level, at most twelve hours. */
function personToken(identity: AuthIdentity, geraet: { id: number; login: string }): string {
  return signToken(
    { ...identityToPayload(identity, 'konten'), dev: geraet },
    PERSON_SITZUNG_STUNDEN * 3600
  );
}

// GET /api/auth/geraet/personen — the tiles: who works on this device (without locked accounts).
geraetRouter.get('/personen', requireAuth, async (req, res) => {
  const geraet = requireGeraet(req);
  const personen = await personenDesGeraets(geraet.id, true);
  res.json({
    data: personen.map(({ id, displayName, hasPin, pinBlocked }) => ({
      id,
      displayName,
      hasPin,
      pinBlocked,
    })),
  });
});

// POST /api/auth/geraet/person — person + PIN → PIN session. Failed attempts count per device and person.
geraetRouter.post(
  '/person',
  requireAuth,
  validateBody(geraetPinAnmeldungSchema),
  async (req, res) => {
    const geraet = requireGeraet(req);
    const { personId, pin } = req.body as GeraetPinAnmeldungInput;
    try {
      const identity = await pinAnmelden(geraet.id, personId, pin);
      res.json({ token: personToken(identity, geraet) });
    } catch (err) {
      // Locking is an event the admin should see — a single failed attempt is not, and
      // neither is every further attempt on the already locked PIN.
      if (
        err instanceof AppError &&
        err.code === 'PIN_BLOCKED' &&
        (err.details as { justBlocked?: boolean } | undefined)?.justBlocked
      ) {
        await audit({
          username: geraet.login,
          action: 'pin_blocked',
          objectType: 'user_account',
          objectId: personId,
        });
      }
      throw err;
    }
  }
);

// POST /api/auth/geraet/entsperren — unlock a locked PIN with your own password.
geraetRouter.post(
  '/entsperren',
  requireAuth,
  validateBody(geraetEntsperrenSchema),
  async (req, res) => {
    const geraet = requireGeraet(req);
    const { personId, password } = req.body as GeraetEntsperrenInput;
    const identity = await passwortEntsperren(geraet.id, personId, password);
    await audit({
      username: identity.username,
      action: 'pin_unblocked',
      objectType: 'user_account',
      objectId: identity.username,
      after: { device: geraet.login },
    });
    res.json({ token: personToken(identity, geraet) });
  }
);

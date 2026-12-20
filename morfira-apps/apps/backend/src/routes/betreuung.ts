import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  WARTUNG_HANDLUNGEN,
  type BetreuerMeta,
  type BetreuerScope,
  type WartungHandlung,
} from '@morfira/zod-schemas';

import { AppError } from '../middleware/error-handler.js';
import { assertFeatureEnabled } from '../services/feature-flags.js';
import { betreuerZumToken, notiereAbruf } from '../services/betreuung/betreuer.js';
import { erzeugeStatusbericht } from '../services/betreuung/statusbericht.js';
import { alsPluginText } from '../services/betreuung/plugin-text.js';
import { bundleDateiname, erzeugeSupportBundle } from '../services/betreuung/support-bundle.js';
import { fuehreHandlungAus, WARTUNG_STATUS } from '../services/betreuung/wartung.js';
import { audit } from '../services/audit-service.js';

/**
 * **The entry point for caretakers** (ADR 0514) — `GET /api/betreuung/status`.
 *
 * No user JWT, but a caretaker's token (`mfb_…`, migration 293). Three hurdles, in this
 * order: the module switch `betreuung` (the master switch, ADR 0034), a valid token, the
 * permission `status:read`. An unknown, revoked or expired token gets the same
 * response — nobody learns here whether a caretaker exists.
 *
 * Exactly the report from ADR 0513 is delivered, the same producer as the "What does my
 * caretaker see?" page: as JSON or, with `?format=plugin`, as a line for a monitoring plugin (for the
 * check script of the RMM tools). The response is always 200 if the report was produced — the status
 * is in the report and in the `X-Morfira-Status-Code` header, not in the HTTP status: a tool should be able to tell "the
 * instance reports CRITICAL" from "the instance is unreachable".
 */
export const betreuungRouter = Router();

interface BetreuerAnfrage extends Request {
  betreuer?: BetreuerMeta;
}

/** The bearer token from the header; `null` if there is none. */
function bearer(header: string | undefined): string | null {
  if (!header || !header.toLowerCase().startsWith('bearer ')) return null;
  const token = header.slice(7).trim();
  return token.length > 0 ? token : null;
}

/** The three hurdles as middleware — per entry point with the permission it requires. */
function nurBetreuer(scope: BetreuerScope) {
  return async (req: BetreuerAnfrage, _res: Response, next: NextFunction) => {
    await assertFeatureEnabled('betreuung');
    const betreuer = await betreuerZumToken(bearer(req.headers.authorization));
    if (!betreuer) throw new AppError(401, 'INVALID_TOKEN', 'Invalid or expired caretaker token');
    if (!betreuer.scopes.includes(scope)) {
      throw new AppError(403, 'FORBIDDEN', `Caretaker token lacks ${scope}`);
    }
    req.betreuer = betreuer;
    next();
  };
}

betreuungRouter.get('/status', nurBetreuer('status:read'), async (req: BetreuerAnfrage, res) => {
  const bericht = await erzeugeStatusbericht();
  if (req.betreuer) notiereAbruf(req.betreuer.id);
  res.setHeader('X-Morfira-Status-Code', String(bericht.statusCode));
  res.setHeader('Cache-Control', 'no-store');
  if (req.query['format'] === 'plugin') {
    res.type('text/plain; charset=utf-8').send(alsPluginText(bericht));
    return;
  }
  res.json({ data: bericht });
});

/**
 * `GET /api/betreuung/bundle` — the **neutral** support bundle (ADR 0515) for a caretaker with
 * `bundle:read`. The tier with logs does not exist here: it can contain personal data
 * and is up to the customer (or a maintenance window, phase 5).
 */
betreuungRouter.get('/bundle', nurBetreuer('bundle:read'), async (req: BetreuerAnfrage, res) => {
  const bundle = await erzeugeSupportBundle('neutral');
  if (req.betreuer) notiereAbruf(req.betreuer.id);
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Disposition', `attachment; filename="${bundleDateiname(bundle)}"`);
  res.json(bundle);
});

/**
 * `POST /api/betreuung/wartung/:handlung` — an action in the maintenance window (ADR 0518). In addition to the
 * token comes the second factor in the `X-Morfira-Otp` header; without an open window with this action nothing works.
 * Every decision is in the log the customer sees, an executed one additionally in the audit log.
 */
betreuungRouter.post(
  '/wartung/:handlung',
  nurBetreuer('wartung:act'),
  async (req: BetreuerAnfrage, res) => {
    const roh = req.params['handlung'];
    const handlung = Array.isArray(roh) ? (roh[0] ?? '') : (roh ?? '');
    if (!(WARTUNG_HANDLUNGEN as readonly string[]).includes(handlung)) {
      throw new AppError(404, 'NOT_FOUND', 'Unknown maintenance action');
    }
    const b = req.betreuer!;
    const kopf = req.headers['x-morfira-otp'];
    const code = (Array.isArray(kopf) ? kopf[0] : kopf)?.trim() ?? '';
    const e = await fuehreHandlungAus(b, handlung as WartungHandlung, code);
    if (!e.ok) {
      const status = WARTUNG_STATUS[e.grund] ?? 403;
      throw new AppError(
        status,
        status === 401 ? 'UNAUTHORIZED' : status === 409 ? 'CONFLICT' : 'FORBIDDEN',
        `Maintenance action refused: ${e.grund}`
      );
    }
    await audit({
      username: `betreuer:${b.name}`,
      action: 'wartung',
      objectType: 'betreuer',
      objectId: b.id,
      after: { handlung },
    });
    res.setHeader('Cache-Control', 'no-store');
    res.json({ data: e.ergebnis });
  }
);

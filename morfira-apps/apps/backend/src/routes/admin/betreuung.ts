import { Router } from 'express';
import {
  BETREUER_HOECHSTENS_TAGE,
  SUPPORT_BUNDLE_STUFEN,
  betreuerPushSchema,
  createBetreuerSchema,
  wartungFensterSchema,
  type WartungFensterInput,
  type BetreuerPushInput,
  type CreateBetreuerInput,
  type SupportBundleStufe,
} from '@morfira/zod-schemas';

import { validateBody, AppError, audit, parseId } from './shared.js';
import { createBetreuer, listBetreuer, revokeBetreuer } from '../../services/betreuung/betreuer.js';
import { pushKopf, richtePushEin, sendePush } from '../../services/betreuung/push.js';
import { erzeugeStatusbericht } from '../../services/betreuung/statusbericht.js';
import {
  oeffneFenster,
  richteTotpEin,
  schliesseFenster,
  wartungProtokoll,
} from '../../services/betreuung/wartung.js';
import { bundleDateiname, erzeugeSupportBundle } from '../../services/betreuung/support-bundle.js';

/**
 * Administration of the caretakers (ADR 0514, migration 293) — admin-only like the whole `/api/admin` space.
 *
 * Who gives an IT service provider insight or withdraws it is in the audit log — with name and expiry,
 * never with the token. The token leaves the server exactly once, in the response to creating it.
 */
export const betreuungAdminRouter = Router();

betreuungAdminRouter.get('/betreuer', async (_req, res) => {
  res.json({ data: await listBetreuer() });
});

betreuungAdminRouter.post('/betreuer', validateBody(createBetreuerSchema), async (req, res) => {
  const input = req.body as CreateBetreuerInput;
  if (input.expiresAt) {
    const tage = (Date.parse(input.expiresAt) - Date.now()) / 86_400_000;
    if (!(tage > 0)) throw new AppError(400, 'VALIDATION_ERROR', 'Expiry must lie in the future.');
    if (tage > BETREUER_HOECHSTENS_TAGE) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `Expiry may lie at most ${BETREUER_HOECHSTENS_TAGE} days ahead.`
      );
    }
  }
  const { betreuer, token } = await createBetreuer(input, req.auth!.username);
  await audit({
    username: req.auth!.username,
    action: 'create',
    objectType: 'betreuer',
    objectId: betreuer.id,
    after: { name: betreuer.name, scopes: betreuer.scopes, expiresAt: betreuer.expiresAt },
  });
  res.status(201).json({ data: { ...betreuer, token } });
});

betreuungAdminRouter.delete('/betreuer/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const betreuer = await revokeBetreuer(id);
  if (!betreuer) throw new AppError(404, 'NOT_FOUND', 'Caretaker not found or already revoked.');
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'betreuer',
    objectId: id,
    before: { name: betreuer.name },
  });
  res.json({ data: betreuer });
});

/**
 * `GET /api/admin/support-bundle?stufe=neutral|protokolle` — the support bundle to download
 * (ADR 0515). The customer passes it on to whomever they want; the level “protokolle” (logs) can contain personal
 * data. Every retrieval is in the audit log — with the level, never with content.
 */
betreuungAdminRouter.get('/support-bundle', async (req, res) => {
  const roh = req.query['stufe'] ?? 'neutral';
  if (typeof roh !== 'string' || !(SUPPORT_BUNDLE_STUFEN as readonly string[]).includes(roh)) {
    throw new AppError(400, 'VALIDATION_ERROR', 'stufe must be neutral or protokolle');
  }
  const stufe = roh as SupportBundleStufe;
  const bundle = await erzeugeSupportBundle(stufe);
  await audit({
    username: req.auth!.username,
    action: 'support_bundle',
    objectType: 'instanz',
    objectId: bundle.bericht.instanz,
    after: { stufe },
  });
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('Content-Disposition', `attachment; filename="${bundleDateiname(bundle)}"`);
  res.json(bundle);
});

/** An active caretaker or 404 — revoked and expired ones no longer get a push. */
async function aktiverBetreuer(id: number) {
  const b = (await listBetreuer()).find((x) => x.id === id);
  if (!b || b.revokedAt || (b.expiresAt && Date.parse(b.expiresAt) <= Date.now())) {
    throw new AppError(404, 'NOT_FOUND', 'Caretaker not found, revoked or expired.');
  }
  return b;
}

/**
 * `PUT /api/admin/betreuer/:id/push` `{ url, privat }` — set up push or (with `url: null`)
 * switch it off (ADR 0516). Setting it up creates a new secret; it comes back exactly once.
 */
betreuungAdminRouter.put(
  '/betreuer/:id/push',
  validateBody(betreuerPushSchema),
  async (req, res) => {
    const id = parseId(req.params['id']);
    await aktiverBetreuer(id);
    const input = req.body as BetreuerPushInput;
    const { geheimnis } = await richtePushEin(
      id,
      input.url,
      input.privat,
      req.auth!.username,
      input.url ? input.geheimnis : undefined
    );
    await audit({
      username: req.auth!.username,
      action: 'update',
      objectType: 'betreuer',
      objectId: id,
      after: { push: input.url ? { url: input.url, privat: input.privat } : null },
    });
    const betreuer = (await listBetreuer()).find((x) => x.id === id);
    res.json({ data: { betreuer, ...(geheimnis ? { geheimnis } : {}) } });
  }
);

/** `POST /api/admin/betreuer/:id/push/test` — send a message immediately and show the outcome. */
betreuungAdminRouter.post('/betreuer/:id/push/test', async (req, res) => {
  const b = await aktiverBetreuer(parseId(req.params['id']));
  if (!b.push) throw new AppError(409, 'CONFLICT', 'No push address set up for this caretaker.');
  const bericht = await erzeugeStatusbericht();
  const ergebnis = await sendePush(b, { ...pushKopf(bericht.instanz), art: 'test', bericht });
  res.json({ data: ergebnis });
});

/** An active caretaker with `wartung:act` or a clear error. */
async function wartungsBetreuer(id: number) {
  const b = await aktiverBetreuer(id);
  if (!b.scopes.includes('wartung:act')) {
    throw new AppError(409, 'CONFLICT', 'Caretaker may not intervene (no wartung:act).');
  }
  return b;
}

/**
 * `POST /api/admin/betreuer/:id/totp` — set up a second factor (ADR 0518). Secret and
 * otpauth address come back exactly once; a new factor replaces the old one.
 */
betreuungAdminRouter.post('/betreuer/:id/totp', async (req, res) => {
  const b = await wartungsBetreuer(parseId(req.params['id']));
  const totp = await richteTotpEin(b, req.auth!.username);
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'betreuer',
    objectId: b.id,
    after: { zweiterFaktor: 'eingerichtet' },
  });
  res.json({ data: totp });
});

/** `POST /api/admin/betreuer/:id/fenster` — open a maintenance window (replaces an open one). */
betreuungAdminRouter.post(
  '/betreuer/:id/fenster',
  validateBody(wartungFensterSchema),
  async (req, res) => {
    const b = await wartungsBetreuer(parseId(req.params['id']));
    if (!b.wartung?.totpEingerichtet) {
      throw new AppError(409, 'CONFLICT', 'Set up the second factor first.');
    }
    const input = req.body as WartungFensterInput;
    await oeffneFenster(b.id, input, req.auth!.username);
    await audit({
      username: req.auth!.username,
      action: 'create',
      objectType: 'betreuer_fenster',
      objectId: b.id,
      after: { stunden: input.stunden, handlungen: input.handlungen },
    });
    res.status(201).json({ data: (await listBetreuer()).find((x) => x.id === b.id) });
  }
);

/** `DELETE /api/admin/betreuer/:id/fenster` — close the open window immediately. */
betreuungAdminRouter.delete('/betreuer/:id/fenster', async (req, res) => {
  const id = parseId(req.params['id']);
  const geschlossen = await schliesseFenster(id, req.auth!.username);
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'betreuer_fenster',
    objectId: id,
    after: { geschlossen },
  });
  res.json({ data: { geschlossen } });
});

/** `GET /api/admin/betreuer/:id/protokoll` — the latest actions, including the rejected ones. */
betreuungAdminRouter.get('/betreuer/:id/protokoll', async (req, res) => {
  res.json({ data: await wartungProtokoll(parseId(req.params['id'])) });
});

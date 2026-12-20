import { Router } from 'express';

import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { audit } from '../services/audit-service.js';
import {
  PUSH_KONTAKT_KEY,
  PUSH_KONTAKT_VORGABE,
  abbestelleEndpunkt,
  abbestelleId,
  abonniere,
  geraetAus,
  geraeteVon,
  pushErlaubt,
  sendeAn,
  setzePushEinstellungen,
  vapidSchluessel,
  type PushProtokoll,
} from '../services/push/push.js';
import { getInstanceSetting } from '../services/instance-settings.js';
import { datum, spracheVon, text } from '../services/texte/index.js';

/**
 * Web push (ADR 0576) — prototype for spike V6, off by default. Each person registers and unregisters their own devices
 * ; a test notification goes only to their own devices, delayed on request (so that it can be checked
 * whether it arrives with the app closed and the screen locked). The log shows what left the
 * house in the process.
 */
export const pushRouter = Router();

const VERZOEGERUNGEN = [0, 10, 30, 60] as const;
/** The latest log per person — in memory only, only for the check page. */
const letztesProtokoll = new Map<string, { am: string; geraete: PushProtokoll[] }>();

async function nurWennErlaubt(): Promise<void> {
  if (!(await pushErlaubt())) {
    throw new AppError(409, 'FEATURE_DISABLED', 'Web push is switched off on this instance');
  }
}

// GET /api/push/stand — switch, public key (only when on) and your own devices.
pushRouter.get('/stand', requireAuth, async (req, res) => {
  const erlaubt = await pushErlaubt();
  res.json({
    data: {
      erlaubt,
      schluessel: erlaubt ? (await vapidSchluessel()).oeffentlich : null,
      geraete: erlaubt ? await geraeteVon(req.auth!.username) : [],
      protokoll: letztesProtokoll.get(req.auth!.username) ?? null,
    },
  });
});

// POST /api/push/abo { endpoint, keys: { p256dh, auth } } — register this device.
pushRouter.post('/abo', requireAuth, async (req, res) => {
  await nurWennErlaubt();
  const b = (req.body ?? {}) as { endpoint?: unknown; keys?: { p256dh?: unknown; auth?: unknown } };
  if (
    typeof b.endpoint !== 'string' ||
    typeof b.keys?.p256dh !== 'string' ||
    typeof b.keys?.auth !== 'string'
  ) {
    throw new AppError(400, 'BAD_REQUEST', 'endpoint and keys.p256dh/keys.auth required');
  }
  await abonniere(
    req.auth!.username,
    { endpoint: b.endpoint, p256dh: b.keys.p256dh, auth: b.keys.auth },
    geraetAus(req.headers['user-agent'], await spracheVon(req.auth!.username))
  );
  res.status(201).json({ data: { geraete: await geraeteVon(req.auth!.username) } });
});

// POST /api/push/abmelden { endpoint } — unregister this device (the browser knows its endpoint).
pushRouter.post('/abmelden', requireAuth, async (req, res) => {
  const endpoint = (req.body as { endpoint?: unknown } | undefined)?.endpoint;
  if (typeof endpoint !== 'string') throw new AppError(400, 'BAD_REQUEST', 'endpoint required');
  await abbestelleEndpunkt(req.auth!.username, endpoint);
  res.json({ data: { geraete: await geraeteVon(req.auth!.username) } });
});

// DELETE /api/push/abo/:id — remove a device from the list (also one that is not at hand).
pushRouter.delete('/abo/:id', requireAuth, async (req, res) => {
  const id = Number(req.params['id']);
  if (!Number.isSafeInteger(id) || id <= 0) throw new AppError(400, 'BAD_REQUEST', 'id');
  if (!(await abbestelleId(req.auth!.username, id))) {
    throw new AppError(404, 'NOT_FOUND', 'No such device');
  }
  res.json({ data: { geraete: await geraeteVon(req.auth!.username) } });
});

// POST /api/push/test { verzoegerung: 0|10|30|60 } — a test notification to your own devices.
pushRouter.post('/test', requireAuth, async (req, res) => {
  await nurWennErlaubt();
  const person = req.auth!.username;
  const v = (req.body as { verzoegerung?: unknown } | undefined)?.verzoegerung ?? 0;
  if (!VERZOEGERUNGEN.includes(v as (typeof VERZOEGERUNGEN)[number])) {
    throw new AppError(400, 'BAD_REQUEST', `verzoegerung: ${VERZOEGERUNGEN.join(', ')}`);
  }
  if ((await geraeteVon(person)).length === 0) {
    throw new AppError(409, 'CONFLICT', 'No device registered');
  }
  const sekunden = v as number;
  const sprache = await spracheVon(person);
  const senden = async () => {
    const zeit = datum(sprache, new Date(), { timeStyle: 'medium', timeZone: 'Europe/Berlin' });
    const geraete = await sendeAn(
      person,
      {
        titel: text(sprache, 'heute.pushTestTitel'),
        text: text(sprache, sekunden ? 'heute.pushTestTextVerzoegert' : 'heute.pushTestText', {
          zeit,
          sekunden,
        }),
        url: '/heute',
        tag: `push-test-${Date.now()}`,
      },
      { urgency: 'high', ttl: 600, sprache }
    );
    letztesProtokoll.set(person, { am: new Date().toISOString(), geraete });
    return geraete;
  };
  if (sekunden === 0) {
    res.json({ data: { gesendet: true, geraete: await senden() } });
    return;
  }
  setTimeout(() => void senden().catch(() => undefined), sekunden * 1000).unref();
  res.status(202).json({ data: { gesendet: false, in: sekunden } });
});

// PUT /api/push/einstellungen { erlaubt?, kontakt? } — the operator's switch (admin).
pushRouter.put('/einstellungen', requireAuth, requireAdmin, async (req, res) => {
  const b = (req.body ?? {}) as { erlaubt?: unknown; kontakt?: unknown };
  if (b.erlaubt !== undefined && typeof b.erlaubt !== 'boolean') {
    throw new AppError(400, 'BAD_REQUEST', 'erlaubt: boolean');
  }
  if (b.kontakt !== undefined && b.kontakt !== null && typeof b.kontakt !== 'string') {
    throw new AppError(400, 'BAD_REQUEST', 'kontakt: string');
  }
  await setzePushEinstellungen(
    {
      ...(b.erlaubt !== undefined ? { erlaubt: b.erlaubt as boolean } : {}),
      ...(b.kontakt !== undefined ? { kontakt: b.kontakt as string | null } : {}),
    },
    req.auth!.username
  );
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'instance_setting',
    objectId: 'push',
    after: { erlaubt: b.erlaubt, kontakt: b.kontakt },
  });
  res.json({
    data: {
      erlaubt: await pushErlaubt(),
      kontakt: (await getInstanceSetting(PUSH_KONTAKT_KEY)) || PUSH_KONTAKT_VORGABE,
    },
  });
});

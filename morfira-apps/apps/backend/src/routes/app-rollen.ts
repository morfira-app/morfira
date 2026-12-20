import { Router, type NextFunction, type Request, type Response } from 'express';
import {
  createFachrolleSchema,
  setzePersonRollenSchema,
  setzeSeitenRechtSchema,
  updateFachrolleSchema,
  type CreateFachrolleInput,
  type SetzePersonRollenInput,
  type SetzeSeitenRechtInput,
  type UpdateFachrolleInput,
} from '@morfira/zod-schemas';

import { resolveLocale } from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { validateBody } from '../middleware/validate.js';
import { audit } from '../services/audit-service.js';
import { zeilenHinweiseDerApp, zeilenRechte } from '../services/seitenrecht/zeilen-hinweise.js';
import {
  aendereFachrolle,
  legeFachrolleAn,
  listeFachrollen,
  loescheFachrolle,
  personenMitRollen,
  setzeRollenDerPerson,
} from '../services/fachrollen.js';
import {
  elementeMitRecht,
  elementHinweise,
  rechteHinweise,
  seitenMitRecht,
  setzeElementRecht,
  setzeSeitenRecht,
} from '../services/seitenrecht/rechte.js';

/**
 * Manage the roles of an app (ADR 0329). Mounted under `/api/apps/:appId/rollen` behind
 * `requireRole('admin')`: decision E8b — **the app manager assigns the roles of their app**, not
 * only the instance admin. Accounts are still created only by the instance admin
 * (`/api/admin/konten`).
 *
 * Never on a shared device: a PIN session does not open the administration (ADR 0328), even if the
 * person is a manager in the app.
 */
export const appRollenRouter = Router({ mergeParams: true });

export function keineGeraetSitzung(req: Request, _res: Response, next: NextFunction): void {
  if (req.auth?.dev) {
    throw new AppError(
      403,
      'DEVICE_SESSION',
      'Roles are not managed on the shared device'
    ).withMessageKey('serverErrors.appRollen.sharedDevice');
  }
  next();
}

function zahl(raw: string | string[] | undefined, was: string): number {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  if (!Number.isInteger(n) || n <= 0) throw new AppError(400, 'BAD_REQUEST', `Invalid ${was}`);
  return n;
}

const appIdVon = (req: Request) => zahl(req.params['appId'], 'appId');

// GET /api/apps/:appId/rollen — roles together with members, the people with their level and the
// permissions overview of the pages with hints (ADR 0333).
appRollenRouter.get('/', async (req, res) => {
  const appId = appIdVon(req);
  const [rollen, personen, seiten, elemente, zeilenHinweise, zeilen] = await Promise.all([
    listeFachrollen(appId),
    personenMitRollen(appId),
    seitenMitRecht(appId, resolveLocale(req)),
    elementeMitRecht(appId),
    zeilenHinweiseDerApp(appId),
    zeilenRechte(appId),
  ]);
  // The row hints (ADR 0626/0627/0629) belong here too — until ADR 0629 only `check_app` named them.
  const hinweise = [
    ...rechteHinweise(rollen, seiten),
    ...elementHinweise(rollen, seiten, elemente),
    ...zeilenHinweise,
  ];
  res.json({ data: { rollen, personen, seiten, elemente, zeilen, hinweise } });
});

// PUT /api/apps/:appId/rollen/seiten/:pageId — the page permission of a page (ADR 0333), since
// ADR 0335 also the write permission. The app manager sets it without the page editor; before `/:roleId`.
appRollenRouter.put('/seiten/:pageId', validateBody(setzeSeitenRechtSchema), async (req, res) => {
  const appId = appIdVon(req);
  const pageId = zahl(req.params['pageId'], 'pageId');
  const eingabe = req.body as SetzeSeitenRechtInput;
  const before: Record<string, unknown> = {};
  const after: Record<string, unknown> = {};
  let slug = '';
  for (const feld of ['roles', 'writeRoles'] as const) {
    const liste = eingabe[feld];
    if (liste === undefined) continue;
    const r = await setzeSeitenRecht(appId, pageId, liste, feld);
    slug = r.slug;
    before[feld] = r.vorher;
    after[feld] = r.nachher;
  }
  await audit({
    appId,
    username: req.auth!.username,
    action: 'update',
    objectType: 'application_page',
    objectId: pageId,
    before: { slug, ...before },
    after: { slug, ...after },
  });
  res.json({ data: { pageId, ...after } });
});

// PUT /api/apps/:appId/rollen/elemente/:elementId — permission of an element (ADR 0336): who sees it,
// who writes through it. The same form as the page permission; before `/:roleId`.
appRollenRouter.put(
  '/elemente/:elementId',
  validateBody(setzeSeitenRechtSchema),
  async (req, res) => {
    const appId = appIdVon(req);
    const elementId = zahl(req.params['elementId'], 'elementId');
    const eingabe = req.body as SetzeSeitenRechtInput;
    const before: Record<string, unknown> = {};
    const after: Record<string, unknown> = {};
    let element = '';
    let pageId = 0;
    for (const feld of ['roles', 'writeRoles'] as const) {
      const liste = eingabe[feld];
      if (liste === undefined) continue;
      const r = await setzeElementRecht(appId, elementId, liste, feld);
      element = r.element;
      pageId = r.pageId;
      before[feld] = r.vorher;
      after[feld] = r.nachher;
    }
    await audit({
      appId,
      username: req.auth!.username,
      action: 'update',
      objectType: 'application_page_element',
      objectId: elementId,
      before: { pageId, element, ...before },
      after: { pageId, element, ...after },
    });
    res.json({ data: { elementId, ...after } });
  }
);

// POST /api/apps/:appId/rollen — eigene Fachrolle anlegen.
appRollenRouter.post('/', validateBody(createFachrolleSchema), async (req, res) => {
  const appId = appIdVon(req);
  const rolle = await legeFachrolleAn(appId, req.body as CreateFachrolleInput, req.auth!);
  await audit({
    appId,
    username: req.auth!.username,
    action: 'create',
    objectType: 'app_role',
    objectId: rolle.name,
    after: { name: rolle.name, label: rolle.label, level: rolle.level, startPage: rolle.startPage },
  });
  res.status(201).json({ data: rolle });
});

// PUT /api/apps/:appId/rollen/personen/:username — the roles of a person (whole list).
// Before `/:roleId`, so that `personen` is never read as an identifier.
appRollenRouter.put(
  '/personen/:username',
  validateBody(setzePersonRollenSchema),
  async (req, res) => {
    const appId = appIdVon(req);
    const raw = req.params['username'];
    const username = (Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '')).trim();
    if (!username || username.length > 255) {
      throw new AppError(400, 'BAD_REQUEST', 'username required');
    }
    const { rollen } = req.body as SetzePersonRollenInput;
    const { vorher, nachher } = await setzeRollenDerPerson(appId, username, rollen, req.auth!);
    await audit({
      appId,
      username: req.auth!.username,
      action: nachher.length ? 'grant_role' : 'revoke_role',
      objectType: 'application_user_role',
      objectId: username,
      before: { roles: vorher },
      after: { roles: nachher },
    });
    res.json({ data: { username, roles: nachher } });
  }
);

// PATCH /api/apps/:appId/rollen/:roleId — label, level (not for base roles).
appRollenRouter.patch('/:roleId', validateBody(updateFachrolleSchema), async (req, res) => {
  const appId = appIdVon(req);
  const roleId = zahl(req.params['roleId'], 'roleId');
  const { vorher, nachher } = await aendereFachrolle(
    appId,
    roleId,
    req.body as UpdateFachrolleInput
  );
  await audit({
    appId,
    username: req.auth!.username,
    action: 'update',
    objectType: 'app_role',
    objectId: nachher.name,
    before: { label: vorher.label, level: vorher.level, startPage: vorher.startPage },
    after: { label: nachher.label, level: nachher.level, startPage: nachher.startPage },
  });
  res.json({ data: nachher });
});

// DELETE /api/apps/:appId/rollen/:roleId — delete an own role; its members lose it.
appRollenRouter.delete('/:roleId', async (req, res) => {
  const appId = appIdVon(req);
  const roleId = zahl(req.params['roleId'], 'roleId');
  const rolle = await loescheFachrolle(appId, roleId);
  await audit({
    appId,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'app_role',
    objectId: rolle.name,
    before: { name: rolle.name, level: rolle.level, members: rolle.members },
  });
  res.json({ data: { id: rolle.id } });
});

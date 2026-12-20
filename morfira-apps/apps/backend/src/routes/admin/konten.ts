import { Router } from 'express';
import {
  AUSKUNFT_BEGRIFF_MIN,
  auskunftTreffer,
  personenAuskunft,
} from '../../services/personen-auskunft.js';
import { totpZuruecksetzen } from '../../services/auth/konto-totp.js';
import {
  createKontoSchema,
  geraetPersonenSchema,
  resetKontoPasswortSchema,
  setzePinSchema,
  updateKontoSchema,
  type CreateKontoInput,
  type GeraetPersonenInput,
  type ResetKontoPasswortInput,
  type SetzePinInput,
  type UpdateKontoInput,
} from '@morfira/zod-schemas';

import { audit, parseId, validateBody } from './shared.js';
import {
  aendereKonto,
  legeKontoAn,
  listeKonten,
  loescheKonto,
  setzePasswortZurueck,
  type Handelnder,
} from '../../services/auth/konten.js';
import {
  entsperrePin,
  loeschePin,
  ordnePersonenZu,
  personenDesGeraets,
  setzePin,
} from '../../services/auth/geraete.js';
import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { pruefliste, workflowUmhaengen, zugangUmhaengen } from '../../services/pruefliste.js';
import { raeumePersonAuf } from '../../services/assistent-aufraeumen.js';

/**
 * Manage local user accounts (ADR 0280) — instance-wide, global admins only (the admin router
 * puts `requireAuth, requireAdmin` in front of everything). The instance admin creates accounts;
 * which roles an account has in an app stays with the roles tab.
 *
 * Every change appears specifically in the audit log — **never** with password or hash: the responses and
 * entries carry the `Konto` without `password_hash`.
 */
export const kontenRouter = Router();

const handelnder = (auth: { username: string; isSuperAdmin: boolean }): Handelnder => ({
  username: auth.username,
  isSuperAdmin: auth.isSuperAdmin,
});

// GET /api/admin/konten — all accounts, without password hash.
kontenRouter.get('/konten', async (_req, res) => {
  res.json({ data: await listeKonten() });
});

// POST /api/admin/konten — create an account; the owner must change the first password.
kontenRouter.post('/konten', validateBody(createKontoSchema), async (req, res) => {
  const konto = await legeKontoAn(req.body as CreateKontoInput, handelnder(req.auth!));
  await audit({
    username: req.auth!.username,
    action: 'create',
    objectType: 'user_account',
    objectId: konto.login,
    after: konto,
  });
  res.status(201).json({ data: konto });
});

// PATCH /api/admin/konten/:id — Anzeigename, Admin-Stufe, Sperre (Stufe/Sperre beenden Sitzungen).
kontenRouter.patch('/konten/:id', validateBody(updateKontoSchema), async (req, res) => {
  const id = parseId(req.params['id']);
  const { vorher, nachher, sitzungenBeendet } = await aendereKonto(
    id,
    req.body as UpdateKontoInput,
    handelnder(req.auth!)
  );
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'user_account',
    objectId: nachher.login,
    before: vorher,
    after: { ...nachher, sitzungenBeendet },
  });
  res.json({ data: nachher });
});

// POST /api/admin/konten/:id/reset-password — neues Passwort setzen, Wechsel erzwingen.
kontenRouter.post(
  '/konten/:id/reset-password',
  validateBody(resetKontoPasswortSchema),
  async (req, res) => {
    const id = parseId(req.params['id']);
    const { password } = req.body as ResetKontoPasswortInput;
    const konto = await setzePasswortZurueck(id, password, handelnder(req.auth!));
    await audit({
      username: req.auth!.username,
      action: 'reset_password',
      objectType: 'user_account',
      objectId: konto.login,
    });
    res.json({ data: konto });
  }
);

// DELETE /api/admin/konten/:id — delete an account. The role assignments stay (they hang on the
// name); a new account with the same name takes them over again.
kontenRouter.delete('/konten/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const konto = await loescheKonto(id, handelnder(req.auth!));
  // With the account goes what the personal assistant holds about this person (ADR 0551, E17) —
  // a new account with the same name would otherwise find it. What was left behind appears in the log.
  const aufgeraeumt = await raeumePersonAuf(konto.login);
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'user_account',
    objectId: konto.login,
    before: konto,
    after: { assistent: aufgeraeumt },
  });
  res.json({ data: { deleted: konto.login, assistent: aufgeraeumt } });
});

// ── Checklist on departure (ADR 0573) ────────────────────────────────────────────────────────
// What hangs on the person — things, not contents. It does not bind: locking and deleting remain
// possible; the UI warns as long as something is left to reassign.

async function loginVon(id: number): Promise<string> {
  const { rows } = await pool.query<{ login: string }>(
    'SELECT login FROM app.user_account WHERE id = $1',
    [id]
  );
  if (!rows[0])
    throw new AppError(404, 'NOT_FOUND', 'Account not found').withMessageKey(
      'serverErrors.adminKonten.accountNotFound'
    );
  return rows[0].login;
}

// GET /api/admin/personen-auskunft?q=&login=[&download=1] — where is data about this person, across
// all apps (ADR 0617)? Places, not contents: per app and table the keys of the records whose text
// contains `q`, per fixed place the number of rows for `login`. Every request is in the audit log —
// the answer itself is personal data.
kontenRouter.get('/personen-auskunft', async (req, res) => {
  const begriff = typeof req.query['q'] === 'string' ? req.query['q'].trim() : '';
  const login = typeof req.query['login'] === 'string' ? req.query['login'].trim() : '';
  if (!begriff && !login) {
    throw new AppError(400, 'BAD_REQUEST', 'q or login is required');
  }
  if (begriff && begriff.length < AUSKUNFT_BEGRIFF_MIN) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `q must have at least ${AUSKUNFT_BEGRIFF_MIN} characters`
    ).withMessageKey('serverErrors.authKonten.auskunftTermTooShort');
  }
  if (begriff.length > 200 || login.length > 200) {
    throw new AppError(400, 'BAD_REQUEST', 'q and login must not exceed 200 characters');
  }
  const auskunft = await personenAuskunft({ begriff, login });
  await audit({
    username: req.auth!.username,
    action: 'read',
    objectType: 'personen_auskunft',
    objectId: login || begriff,
    after: {
      begriff: begriff || null,
      login: login || null,
      ...auskunftTreffer(auskunft),
      download: req.query['download'] === '1',
    },
  });
  if (req.query['download'] === '1') {
    res.setHeader('Content-Disposition', 'attachment; filename="personen-auskunft.json"');
  }
  res.json({ data: auskunft });
});

// GET /api/admin/konten/:id/pruefliste
kontenRouter.get('/konten/:id/pruefliste', async (req, res) => {
  res.json({ data: await pruefliste(await loginVon(parseId(req.params['id']))) });
});

// PUT /api/admin/konten/:id/pruefliste/workflows/:workflowId { verantwortlich } — reassign.
kontenRouter.put('/konten/:id/pruefliste/workflows/:workflowId', async (req, res) => {
  const login = await loginVon(parseId(req.params['id']));
  const neu = (req.body as { verantwortlich?: unknown } | undefined)?.verantwortlich;
  if (typeof neu !== 'string' || !neu.trim()) {
    throw new AppError(400, 'BAD_REQUEST', 'verantwortlich is missing').withMessageKey(
      'serverErrors.adminKonten.verantwortlichMissing'
    );
  }
  const r = await workflowUmhaengen(login, parseId(req.params['workflowId']), neu.trim());
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'workflow',
    objectId: String(r.id),
    before: { verantwortlich: login },
    after: { verantwortlich: r.verantwortlich },
  });
  res.json({ data: r });
});

// PUT /api/admin/konten/:id/pruefliste/zugaenge/:zugangId { verantwortlich } — reassign.
kontenRouter.put('/konten/:id/pruefliste/zugaenge/:zugangId', async (req, res) => {
  const login = await loginVon(parseId(req.params['id']));
  const neu = (req.body as { verantwortlich?: unknown } | undefined)?.verantwortlich;
  if (typeof neu !== 'string' || !neu.trim()) {
    throw new AppError(400, 'BAD_REQUEST', 'verantwortlich is missing').withMessageKey(
      'serverErrors.adminKonten.verantwortlichMissing'
    );
  }
  const r = await zugangUmhaengen(login, parseId(req.params['zugangId']), neu.trim());
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'mcp_client',
    objectId: String(r.id),
    before: { verantwortlich: login },
    after: { verantwortlich: r.verantwortlich },
  });
  res.json({ data: r });
});

// ── Shared devices and PINs (ADR 0328) ─────────────────────────────────────────────────────────
// The PIN itself is never in the audit log and never in a response — only that one is set.

// PUT /api/admin/konten/:id/pin — set the PIN of a person; their locks on devices are lifted.
kontenRouter.put('/konten/:id/pin', validateBody(setzePinSchema), async (req, res) => {
  const id = parseId(req.params['id']);
  const konto = await setzePin(id, (req.body as SetzePinInput).pin, handelnder(req.auth!));
  await audit({
    username: req.auth!.username,
    action: 'set_pin',
    objectType: 'user_account',
    objectId: konto.login,
  });
  res.json({ data: konto });
});

// DELETE /api/admin/konten/:id/pin — remove the PIN of a person (they can then no longer choose on any device).
kontenRouter.delete('/konten/:id/pin', async (req, res) => {
  const id = parseId(req.params['id']);
  const konto = await loeschePin(id);
  await audit({
    username: req.auth!.username,
    action: 'delete_pin',
    objectType: 'user_account',
    objectId: konto.login,
  });
  res.json({ data: konto });
});

// DELETE /api/admin/konten/:id/totp — clear a person's second factor (lost phone, ADR 0616). They
// sign in with the password alone afterwards and set up a new one themselves.
kontenRouter.delete('/konten/:id/totp', async (req, res) => {
  const konto = await totpZuruecksetzen(parseId(req.params['id']));
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'account_totp',
    objectId: konto.login,
  });
  res.json({ data: konto });
});

// GET /api/admin/konten/:id/personen — the people of a device, with locks and last use.
kontenRouter.get('/konten/:id/personen', async (req, res) => {
  res.json({ data: await personenDesGeraets(parseId(req.params['id'])) });
});

// PUT /api/admin/konten/:id/personen — which people a device offers (replaces the list).
kontenRouter.put('/konten/:id/personen', validateBody(geraetPersonenSchema), async (req, res) => {
  const id = parseId(req.params['id']);
  const { vorher, nachher } = await ordnePersonenZu(
    id,
    (req.body as GeraetPersonenInput).personIds,
    handelnder(req.auth!)
  );
  await audit({
    username: req.auth!.username,
    action: 'assign_persons',
    objectType: 'user_account',
    objectId: id,
    before: { personen: vorher },
    after: { personen: nachher.map((p) => p.login) },
  });
  res.json({ data: nachher });
});

// POST /api/admin/konten/:id/personen/:personId/entsperren — lift the PIN lock on this device.
kontenRouter.post('/konten/:id/personen/:personId/entsperren', async (req, res) => {
  const id = parseId(req.params['id']);
  const person = await entsperrePin(id, parseId(req.params['personId']));
  await audit({
    username: req.auth!.username,
    action: 'pin_unblocked',
    objectType: 'user_account',
    objectId: person.login,
    after: { deviceId: id },
  });
  res.json({ data: person });
});

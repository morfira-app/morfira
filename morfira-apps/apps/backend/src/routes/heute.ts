import { Router, type Request } from 'express';

import { buildContextTree, requireAuth } from '../middleware/auth.js';
import { aiLimiter } from '../middleware/rate-limit.js';
import { AppError } from '../middleware/error-handler.js';
import { applyAppVariables } from '../services/app-variables.js';
import { audit } from '../services/audit-service.js';
import { isEmailConfigured } from '../services/email.js';
import {
  einstellungen,
  emailDomains,
  merkeSitzung,
  mitAenderung,
  setzeEinstellungen,
} from '../services/heute/einstellungen.js';
import {
  erledige,
  legeAn,
  loesche,
  offene,
  uebernimm,
  entfallene,
} from '../services/heute/erinnerungen.js';
import { rueckkehrGelesen, rueckkehrMerken, rueckkehrVon } from '../services/heute/rueckkehr.js';
import {
  allePausieren,
  legeRoutineAn,
  loescheRoutine,
  obergrenze,
  probelauf,
  routinenDer,
  schalte,
  vorschauOhneModell,
  type RoutinenEingabe,
} from '../services/heute/routinen.js';
import { uebergabe } from '../services/heute/uebergabe.js';
import { sammle } from '../services/heute/sammler.js';
import { heuteText } from '../services/heute/text.js';
import {
  DAUERN,
  holeZurueck,
  istSchluessel,
  stelleZurueck,
  type Dauer,
} from '../services/heute/spaeter.js';
import { alsGesehen } from '../services/heute/stand.js';
import { kalendertag } from '../services/records/datums-ausdruecke.js';
import { AI_USAGE_TIMEZONE_KEY, validTimezone } from '../services/ai/ai-usage.js';
import { getInstanceSetting } from '../services/instance-settings.js';
import { assistentErlaubt } from '../services/instance-settings.js';
import { runWithRowScope } from '../db/row-scope.js';
import { personenZeilensicht } from '../services/zeilen-sicht.js';

/**
 * **Today** (ADR 0548): what is due, what is waiting for me, what has changed — across all apps,
 * computed, without a model.
 *
 * Every route acts for the signed-in person; there is no way to read someone else's "Today". The
 * page belongs to the personal assistant: it is there where the operator allows the assistant
 * (`assistent.erlaubt`) — and always for admins, like the bar (ADR 0547).
 */
export const heuteRouter = Router();

heuteRouter.use(requireAuth, async (req, _res, next) => {
  if (!req.auth!.isAdmin && !(await assistentErlaubt())) {
    throw new AppError(
      409,
      'FEATURE_DISABLED',
      'The "Today" page is not enabled on this instance'
    ).withMessageKey('serverErrors.heute.pageDisabled');
  }
  next();
});

// Across apps, without a request to one of them: every route here reads in the person's name, so
// each app with a protected table learns who the person is in it (ADR 0627).
heuteRouter.use(async (req, _res, next) => {
  const auth = req.auth!;
  const sicht = await personenZeilensicht(auth.username, {
    verwalterSiehtAlles: true,
    alle: auth.isAdmin,
  });
  runWithRowScope(sicht, next);
});

/** The collection of the signed-in person — with the context of their session for the notebooks. */
function sammlungFuer(req: Request) {
  return sammle({
    auth: req.auth!,
    kontext: async (appId) => {
      const context = buildContextTree(req, { appId, appName: '' });
      await applyAppVariables(context, appId);
      return context;
    },
  });
}

// GET /api/heute — the collection of the signed-in person.
heuteRouter.get('/', async (req, res) => {
  const person = req.auth!.username;
  // Return (ADR 0582): record the gap BEFORE the visit updates `zuletzt_da`.
  await rueckkehrMerken(person);
  // The person was here, with these groups — a run without a session computes with this (E12, ADR 0549).
  merkeSitzung(req.auth!);
  const [sammlung, rueckkehr] = await Promise.all([sammlungFuer(req), rueckkehrVon(person)]);
  res.json({ data: { ...sammlung, rueckkehr } });
});

// POST /api/heute/rueckkehr/gelesen — close the return briefing (ADR 0582).
heuteRouter.post('/rueckkehr/gelesen', async (req, res) => {
  await rueckkehrGelesen(req.auth!.username);
  res.json({ data: { ok: true } });
});

// POST /api/heute/text — the worded text for the collection (ADR 0550). A call of its own, so that the
// page does not wait for a model; for the same state of the collection the model is asked only once.
// The collection is recomputed here: the text applies to what the server sees, not to what
// a browser sends.
heuteRouter.post('/text', aiLimiter(), async (req, res) => {
  res.json({ data: await heuteText(req.auth!.username, await sammlungFuer(req)) });
});

// POST /api/heute/gesehen { bis } — "New" is read up to this state. `bis` is the `stand` of the
// collection the person had in front of them: what happened afterwards stays new.
heuteRouter.post('/gesehen', async (req, res) => {
  const roh = (req.body as { bis?: unknown } | undefined)?.bis;
  const bis = typeof roh === 'string' ? new Date(roh) : null;
  if (!bis || Number.isNaN(bis.getTime())) {
    throw new AppError(400, 'BAD_REQUEST', 'bis must be a point in time').withMessageKey(
      'serverErrors.heute.bisInvalid'
    );
  }
  const gesehenBis = await alsGesehen(req.auth!.username, bis);
  res.json({ data: { gesehenBis: gesehenBis.toISOString() } });
});

/** The calendar day of the instance — the same one on which the collector measures deadlines (ADR 0548). */
async function heutigerTag(): Promise<string> {
  return kalendertag(new Date(), validTimezone(await getInstanceSetting(AI_USAGE_TIMEZONE_KEY)));
}

// POST /api/heute/spaeter { schluessel, dauer: 'morgen' | 'woche' } — snooze a matter
// (ADR 0558). The route does not check whether the entry exists: a key the collector does not
// issue snoozes nothing, and other people's entries do not exist in your own collection.
heuteRouter.post('/spaeter', async (req, res) => {
  const body = (req.body ?? {}) as { schluessel?: unknown; dauer?: unknown };
  if (!istSchluessel(body.schluessel)) {
    throw new AppError(400, 'BAD_REQUEST', 'schluessel is not an entry of the page').withMessageKey(
      'serverErrors.heute.schluesselInvalid'
    );
  }
  if (typeof body.dauer !== 'string' || !(body.dauer in DAUERN)) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `dauer: ${Object.keys(DAUERN).join(' or ')}`
    ).withMessageKey('serverErrors.heute.dauerInvalid', {
      options: Object.keys(DAUERN).join(' / '),
    });
  }
  const bis = await stelleZurueck(
    req.auth!.username,
    body.schluessel,
    body.dauer as Dauer,
    await heutigerTag()
  );
  res.json({ data: { schluessel: body.schluessel, bis } });
});

// DELETE /api/heute/spaeter/:schluessel — sofort wieder zeigen.
heuteRouter.delete('/spaeter/:schluessel', async (req, res) => {
  const schluessel = req.params['schluessel'];
  if (!istSchluessel(schluessel) || !(await holeZurueck(req.auth!.username, schluessel))) {
    throw new AppError(404, 'NOT_FOUND', 'Nothing snoozed').withMessageKey(
      'serverErrors.heute.nothingSnoozed'
    );
  }
  res.status(204).end();
});

// GET /api/heute/einstellungen — how the person hears from "Today", and what the instance allows for it.
heuteRouter.get('/einstellungen', async (req, res) => {
  const [eigene, domains] = await Promise.all([einstellungen(req.auth!.username), emailDomains()]);
  res.json({
    data: { ...eigene, emailDomains: domains, emailVerfuegbar: isEmailConfigured() },
  });
});

// PUT /api/heute/einstellungen { regler?, stunde?, zeitzone?, ruheVon?, ruheBis?, email?, perEmail? }
// — only named fields change. Whoever switches delivery on has thereby also "been here".
heuteRouter.put('/einstellungen', async (req, res) => {
  const person = req.auth!.username;
  const body = (req.body ?? {}) as Record<string, unknown>;
  const neu = mitAenderung(await einstellungen(person), body, await emailDomains());
  await setzeEinstellungen(person, neu);
  merkeSitzung(req.auth!);
  await audit({
    username: person,
    action: 'update',
    objectType: 'heute_zustellung',
    objectId: person,
    // The address itself does not belong in the log — only that one is set.
    after: { ...neu, email: neu.email ? 'gesetzt' : null },
  });
  res.json({ data: neu });
});

// ── Reminders (ADR 0571) ─────────────────────────────────────────────────────────────────────
// Only your own: every route names the signed-in person, someone else's reminder answers like
// a missing one.

function erinnerungsId(req: Request): number {
  const id = Number(req.params['id']);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError(400, 'BAD_REQUEST', 'id is not a number').withMessageKey(
      'serverErrors.heute.idNotNumber'
    );
  }
  return id;
}

// GET /api/heute/erinnerungen — the open ones, earliest first (including suggestions from the assistant).
heuteRouter.get('/erinnerungen', async (req, res) => {
  res.json({ data: await offene(req.auth!.username) });
});

// GET /api/heute/erinnerungen/entfallen — conditional follow-ups whose condition no longer held
// (ADR 0581): the last seven days, with the reason.
heuteRouter.get('/erinnerungen/entfallen', async (req, res) => {
  res.json({ data: await entfallene(req.auth!.username) });
});

// POST /api/heute/erinnerungen { text, faellig: 'JJJJ-MM-TT' | 'JJJJ-MM-TT HH:MM' } — the person's local time.
heuteRouter.post('/erinnerungen', async (req, res) => {
  const body = (req.body ?? {}) as { text?: unknown; faellig?: unknown };
  const neu = await legeAn(req.auth!.username, {
    text: typeof body.text === 'string' ? body.text : '',
    faellig: typeof body.faellig === 'string' ? body.faellig : '',
    quelle: 'person',
  });
  res.status(201).json({ data: neu });
});

// POST /api/heute/erinnerungen/:id/erledigt — done; it disappears from "Due".
heuteRouter.post('/erinnerungen/:id/erledigt', async (req, res) => {
  res.json({ data: await erledige(req.auth!.username, erinnerungsId(req)) });
});

// POST /api/heute/erinnerungen/:id/uebernehmen — accept a suggestion from the assistant.
heuteRouter.post('/erinnerungen/:id/uebernehmen', async (req, res) => {
  const e = await uebernimm(req.auth!.username, erinnerungsId(req));
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'erinnerung',
    objectId: String(e.id),
    after: { vorschlag: 'uebernommen' },
  });
  res.json({ data: e });
});

// DELETE /api/heute/erinnerungen/:id — delete (also rejects a suggestion).
heuteRouter.delete('/erinnerungen/:id', async (req, res) => {
  await loesche(req.auth!.username, erinnerungsId(req));
  res.status(204).end();
});

// ── Routines (ADR 0572) ──────────────────────────────────────────────────────────────────────
// Only your own. Switching on only here, by the person — never by the assistant (ADR 0448).

function routinenId(req: Request): number {
  const id = Number(req.params['id']);
  if (!Number.isInteger(id) || id <= 0) {
    throw new AppError(400, 'BAD_REQUEST', 'id is not a number').withMessageKey(
      'serverErrors.heute.idNotNumber'
    );
  }
  return id;
}

// GET /api/heute/routinen — your own, with the maximum number.
heuteRouter.get('/routinen', async (req, res) => {
  res.json({
    data: { routinen: await routinenDer(req.auth!.username), max: await obergrenze() },
  });
});

// POST /api/heute/routinen { titel?, wortlaut, takt, wochentag?, monatstag?, stunde? } — off, without a trace.
heuteRouter.post('/routinen', async (req, res) => {
  const r = await legeRoutineAn(req.auth!.username, (req.body ?? {}) as RoutinenEingabe, {
    quelle: 'person',
  });
  res.status(201).json({ data: r });
});

// POST /api/heute/routinen/:id/probelauf — the assistant plans once; trace and preview.
heuteRouter.post('/routinen/:id/probelauf', aiLimiter(), async (req, res) => {
  res.json({ data: await probelauf(req.auth!.username, routinenId(req)) });
});

// GET /api/heute/routinen/:id/vorschau — what it reported today, from the trace, without a model.
heuteRouter.get('/routinen/:id/vorschau', async (req, res) => {
  res.json({ data: { text: await vorschauOhneModell(req.auth!.username, routinenId(req)) } });
});

// POST /api/heute/routinen/:id/einschalten | /ausschalten
heuteRouter.post('/routinen/:id/einschalten', async (req, res) => {
  const r = await schalte(req.auth!.username, routinenId(req), true);
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'routine',
    objectId: String(r.id),
    after: { stand: 'an', quelle: r.quelle },
  });
  res.json({ data: r });
});
heuteRouter.post('/routinen/:id/ausschalten', async (req, res) => {
  res.json({ data: await schalte(req.auth!.username, routinenId(req), false) });
});

// POST /api/heute/routinen/pausieren { pausieren: boolean } — all switched-on ones, for vacation.
heuteRouter.post('/routinen/pausieren', async (req, res) => {
  const pausieren = (req.body as { pausieren?: unknown } | undefined)?.pausieren === true;
  res.json({ data: { geaendert: await allePausieren(req.auth!.username, pausieren) } });
});

// DELETE /api/heute/routinen/:id — delete (also rejects a suggestion).
heuteRouter.delete('/routinen/:id', async (req, res) => {
  await loescheRoutine(req.auth!.username, routinenId(req));
  res.status(204).end();
});

// GET /api/heute/uebergabe — the text of a handover for the substitute (ADR 0573, E30), without a model,
// and the notebooks in which the person may create it as a private note.
heuteRouter.get('/uebergabe', async (req, res) => {
  const auth = req.auth!;
  res.json({
    data: await uebergabe(auth, await sammlungFuer(req), auth.displayName || auth.username),
  });
});

import { Router } from 'express';

import { requireAdmin, requireAuth } from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import {
  aendern,
  bestaetigen,
  ergaenzen,
  gedaechtnis,
  loescheAgentenEintrag,
  loeschen,
  umfang,
  vergessen,
  vergessenFuer,
  type Umfang,
} from '../services/assistent-gedaechtnis.js';
import { audit } from '../services/audit-service.js';

/**
 * **My memory** (ADR 0551; Core ADR-097), mounted under `/api/assistent/gedaechtnis`.
 *
 * Every route acts for the signed-in person: read, add, change, delete — one entry, one
 * conversation, or everything — and download. Nobody can read anyone else's memory, not even an
 * admin; an admin sees only **that** one exists and how large it is, and can delete it (E5).
 *
 * Not tied to `assistent.erlaubt`: access and deletion belong to the person, even when the
 * operator has switched the assistant off — and what specialist agents have remembered about them
 * exists regardless.
 */
export const assistentGedaechtnisRouter = Router();

assistentGedaechtnisRouter.use(requireAuth);

const INHALT_HOECHSTENS = 1000;
const UMFAENGE: readonly Umfang[] = ['eigene', 'agenten', 'alles', 'faden'];

function inhalt(body: unknown): string {
  const roh = (body as { content?: unknown } | undefined)?.content;
  const text = typeof roh === 'string' ? roh.trim() : '';
  if (!text)
    throw new AppError(400, 'BAD_REQUEST', 'The entry is empty').withMessageKey(
      'serverErrors.routesAssistentGedaechtnis.entryEmpty'
    );
  if (text.length > INHALT_HOECHSTENS) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `At most ${INHALT_HOECHSTENS} characters per entry`
    ).withMessageKey('serverErrors.routesAssistentGedaechtnis.entryTooLong', {
      max: INHALT_HOECHSTENS,
    });
  }
  return text;
}

const kennung = (roh: unknown): string => String(Array.isArray(roh) ? roh[0] : (roh ?? ''));

// GET /api/assistent/gedaechtnis — your own memory and what specialist agents have remembered about me.
assistentGedaechtnisRouter.get('/', async (req, res) => {
  res.json({ data: await gedaechtnis(req.auth!.username) });
});

// GET /api/assistent/gedaechtnis/download — the same as a file (access request).
assistentGedaechtnisRouter.get('/download', async (req, res) => {
  const person = req.auth!.username;
  const stand = await gedaechtnis(person);
  res.setHeader('Content-Type', 'application/json; charset=utf-8');
  res.setHeader('Content-Disposition', 'attachment; filename="mein-gedaechtnis.json"');
  res.send(
    JSON.stringify(
      {
        person,
        erstelltAm: new Date().toISOString(),
        eigene: stand.eigene,
        vonFachagenten: stand.agenten,
      },
      null,
      2
    )
  );
});

// ── For administration: scope and deletion — never the content (E5) ──────────────────────────

// GET /api/assistent/gedaechtnis/umfang — who has a memory and how large it is.
assistentGedaechtnisRouter.get('/umfang', requireAdmin, async (_req, res) => {
  res.json({ data: await umfang() });
});

// POST /api/assistent/gedaechtnis/von/:person/vergessen — delete everything of one person.
assistentGedaechtnisRouter.post('/von/:person/vergessen', requireAdmin, async (req, res) => {
  const person = kennung(req.params['person']).trim();
  if (!person)
    throw new AppError(400, 'BAD_REQUEST', 'person is missing').withMessageKey(
      'serverErrors.routesAssistentGedaechtnis.personMissing'
    );
  const geloescht = await vergessenFuer(person);
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'gedaechtnis',
    objectId: person,
    after: geloescht,
  });
  res.json({ data: geloescht });
});

// ── The person themselves ─────────────────────────────────────────────────────────────────────

// POST /api/assistent/gedaechtnis { content } — write an entry yourself.
assistentGedaechtnisRouter.post('/', async (req, res) => {
  res.status(201).json({ data: await ergaenzen(req.auth!.username, inhalt(req.body)) });
});

// POST /api/assistent/gedaechtnis/vergessen { umfang, fadenId? } — several at once:
// `eigene` · `agenten` · `alles` · `faden` (what was learned from this conversation).
assistentGedaechtnisRouter.post('/vergessen', async (req, res) => {
  const person = req.auth!.username;
  const body = (req.body ?? {}) as { umfang?: unknown; fadenId?: unknown };
  if (!UMFAENGE.includes(body.umfang as Umfang)) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `umfang must be one of ${UMFAENGE.join(', ')}`
    ).withMessageKey('serverErrors.routesAssistentGedaechtnis.umfangInvalid', {
      options: UMFAENGE.join(', '),
    });
  }
  const fadenId = typeof body.fadenId === 'number' ? body.fadenId : undefined;
  const geloescht = await vergessen(person, body.umfang as Umfang, fadenId);
  // The log records **that** and how much was deleted — never what it said.
  await audit({
    username: person,
    action: 'delete',
    objectType: 'gedaechtnis',
    objectId: person,
    after: { umfang: body.umfang, ...geloescht },
  });
  res.json({ data: geloescht });
});

// POST /api/assistent/gedaechtnis/:id/bestaetigen — accept a suggestion from the assistant.
// Rejecting is deleting.
assistentGedaechtnisRouter.post('/:id/bestaetigen', async (req, res) => {
  res.json({ data: await bestaetigen(req.auth!.username, kennung(req.params['id'])) });
});

// PUT /api/assistent/gedaechtnis/:id { content } — change the wording.
assistentGedaechtnisRouter.put('/:id', async (req, res) => {
  res.json({
    data: await aendern(req.auth!.username, kennung(req.params['id']), inhalt(req.body)),
  });
});

// DELETE /api/assistent/gedaechtnis/agenten/:id — what a specialist agent has remembered about me.
assistentGedaechtnisRouter.delete('/agenten/:id', async (req, res) => {
  await loescheAgentenEintrag(req.auth!.username, kennung(req.params['id']));
  res.status(204).end();
});

// DELETE /api/assistent/gedaechtnis/:id — delete one of your own entries.
assistentGedaechtnisRouter.delete('/:id', async (req, res) => {
  await loeschen(req.auth!.username, kennung(req.params['id']));
  res.status(204).end();
});

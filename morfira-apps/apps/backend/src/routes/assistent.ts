import { obergrenze, ROUTINEN_MAX_KEY, ROUTINEN_VORGABE } from '../services/heute/routinen.js';
import { einstellungen } from '../services/heute/einstellungen.js';
import { AI_USAGE_TIMEZONE_KEY, validTimezone } from '../services/ai/ai-usage.js';
import { Router, raw, type Request, type Response } from 'express';

import { aiLimiter, vorlesenLimiter } from '../middleware/rate-limit.js';
import {
  DIKTAT_MAX_BYTES,
  diktatSprache,
  diktatStatus,
  transkribiere,
} from '../services/transkription/diktat.js';
import { allesLoeschen, auskunft } from '../services/assistent-auskunft.js';
import { auswahlZumLauf } from '../services/assistent-auswahl.js';
import { berichtFakten, berichtMarkdown } from '../services/assistent-bericht.js';
import { assistentModell, letzteLaeufe, starte } from '../services/assistent-pruefstand.js';
import {
  VORLESEN_MAX_ZEICHEN,
  sprich,
  vorlesenStatus,
} from '../services/transkription/vorlesen.js';
import { pool } from '../db/pool.js';
import { buildContextTree, requireAdmin, requireAuth, resolveLocale } from '../middleware/auth.js';
import { applyAppVariables } from '../services/app-variables.js';
import { pruefeAppRolle } from '../middleware/rbac.js';
import { isAiConfigured } from '../services/ai/llm-client.js';
import { linkAiRunConversation } from '../services/ai/ai-runs.js';
import { frageAnDieApp, appKontext } from '../services/assistant/app-frage.js';
import { recordAssistantTurn } from '../services/assistant/usage.js';
import { sichtbareSeiten } from '../services/seitenrecht/sichtbar.js';
import { AppError } from '../middleware/error-handler.js';
import { coreAgenten } from '../services/ai/core-agenten.js';
import { streamWeiterreichen } from '../services/ai/agenten-strom.js';
import {
  appendTurn,
  deleteConversation,
  getConversation,
  listConversations,
} from '../services/ai/conversations.js';
import {
  anschliessen,
  einrichten,
  entfernen,
  fristErneuern,
  pausieren,
  stand,
} from '../services/assistent.js';
import {
  frageMitKontext,
  kontextDerPerson,
  verlaufFuerCore,
  verlaufSauber,
  type KontextAngabe,
} from '../services/assistent-gespraech.js';
import { namenDerAnderen } from '../services/assistent-namen.js';
import { assistentRuht, assistentZeile, lebenszeichen } from '../services/assistent-zugang.js';
import { audit } from '../services/audit-service.js';
import { EMAIL_DOMAINS_KEY, domainsAus, emailDomains } from '../services/heute/einstellungen.js';
import { HEUTE_MODELL_EXTERN_KEY, HEUTE_MODELL_KEY, pruefeModell } from '../services/heute/text.js';
import {
  ASSISTENT_KEY,
  assistentErlaubt,
  getInstanceSetting,
  setInstanceSetting,
} from '../services/instance-settings.js';
import { spracheVon } from '../services/texte/index.js';
import { evidenceOfRun } from '../services/heute/lauf-spur.js';
import { isEvidence, readEvidence, readViewEvidence } from '../services/assistant-evidence.js';

/**
 * **My assistant** (ADR 0546). Every route acts for the signed-in person — there is no way to see,
 * set up or remove someone else's assistant, not even for admins: it reads through the eyes of its
 * person.
 *
 * The admin decides only **whether** assistants exist (`/einstellungen`).
 */
export const assistentRouter = Router();

// GET /api/assistent — your own state. Counts as a sign of life: the person looks in on it.
assistentRouter.get('/', requireAuth, async (req, res) => {
  const person = req.auth!.username;
  const s = await stand(person);
  if (s.eingerichtet) {
    lebenszeichen(person);
    void fristErneuern(person);
  }
  res.json({ data: s });
});

// POST /api/assistent — set up (the person decides this themselves).
assistentRouter.post('/', requireAuth, async (req, res) => {
  const person = req.auth!.username;
  const zeile = await einrichten(person);
  await audit({
    username: person,
    action: 'create',
    objectType: 'assistent',
    objectId: zeile.agent,
  });
  res.status(201).json({ data: await stand(person) });
});

// PUT /api/assistent { pausiert?, anweisung? } — pause and your own instruction.
assistentRouter.put('/', requireAuth, async (req, res) => {
  const person = req.auth!.username;
  const body = (req.body ?? {}) as { pausiert?: unknown; anweisung?: unknown };
  const vorher = await stand(person);
  if (!vorher.eingerichtet || !vorher.agent) {
    throw new AppError(404, 'NOT_FOUND', 'No assistant set up').withMessageKey(
      'serverErrors.routesAssistent.noAssistant'
    );
  }
  if (typeof body.pausiert === 'boolean') await pausieren(person, body.pausiert);
  if (typeof body.anweisung === 'string') {
    // Through the same chokepoint as every personal agent (Core ADR-093): only what belongs to the person.
    await coreAgenten(`/agents/${encodeURIComponent(vorher.agent)}`, {
      method: 'PUT',
      body: { personal_instructions: body.anweisung.slice(0, 4000) },
      person,
    });
  }
  await audit({
    username: person,
    action: 'update',
    objectType: 'assistent',
    objectId: vorher.agent,
    after: {
      ...(typeof body.pausiert === 'boolean' ? { pausiert: body.pausiert } : {}),
      ...(typeof body.anweisung === 'string' ? { anweisung: 'geändert' } : {}),
    },
  });
  res.json({ data: await stand(person) });
});

// DELETE /api/assistent — entfernen.
assistentRouter.delete('/', requireAuth, async (req, res) => {
  const person = req.auth!.username;
  // `?gedaechtnis=loeschen`: the person does not want to keep their memory (ADR 0551, E15).
  const gedaechtnisLoeschen = req.query['gedaechtnis'] === 'loeschen';
  const weg = await entfernen(person, { gedaechtnisLoeschen });
  if (!weg)
    throw new AppError(404, 'NOT_FOUND', 'No assistant set up').withMessageKey(
      'serverErrors.routesAssistent.noAssistant'
    );
  await audit({
    username: person,
    action: 'delete',
    objectType: 'assistent',
    objectId: person,
    after: { gedaechtnis: gedaechtnisLoeschen ? 'gelöscht' : 'behalten' },
  });
  res.status(204).end();
});

// ── The conversation (ADR 0547) ─────────────────────────────────────────────────────────────

/** Kind of thread and of the booking — the conversation with the personal assistant. */
const ART = 'persoenlich' as const;
const FRAGE_HOECHSTENS = 8000;

/** Why the assistant is not answering right now — English message plus the key the UI translates. */
const RUHT_TEXT: Record<string, { text: string; key: string }> = {
  'nicht-eingerichtet': {
    text: 'You have not set up an assistant yet',
    key: 'serverErrors.assistent.restNotSetUp',
  },
  pausiert: { text: 'Your assistant is paused', key: 'serverErrors.assistent.restPaused' },
  gesperrt: { text: 'Your account is locked', key: 'serverErrors.assistent.restLocked' },
  'sitzungen-beendet': {
    text: 'Your sessions were ended — set up the assistant again',
    key: 'serverErrors.assistent.restSessionsEnded',
  },
  'kein-lebenszeichen': {
    text: 'Your assistant is resting because you have not used it for a while',
    key: 'serverErrors.assistent.restNoSignOfLife',
  },
};

/** The 409 for an assistant that is not answering — one place for text, key and reason. */
function ruhtFehler(ruht: string): AppError {
  const eintrag = RUHT_TEXT[ruht]!;
  return new AppError(409, 'FEATURE_DISABLED', eintrag.text, { grund: ruht }).withMessageKey(
    eintrag.key
  );
}

function fadenId(roh: unknown): number | null {
  const n = typeof roh === 'number' ? roh : Number.parseInt(String(roh ?? ''), 10);
  return Number.isSafeInteger(n) && n > 0 ? n : null;
}

/** The person's time zone (setting on "Today"), otherwise the instance's — for "today" in the run. */
async function zeitzoneDer(person: string): Promise<string> {
  const eigene = (await einstellungen(person)).zeitzone;
  return validTimezone(eigene ?? (await getInstanceSetting(AI_USAGE_TIMEZONE_KEY)));
}

// GET /api/assistent/diktat/status — whether dictation is possible in the bar (ADR 0574): only whether
// the bundle's transcription service is there. Administration sees the reason in the notebook.
assistentRouter.get('/diktat/status', requireAuth, async (_req, res) => {
  const status = await diktatStatus();
  res.json({ data: { available: status.available, maxSeconds: status.maxSeconds } });
});

// POST /api/assistent/diktat?language= — audio to text for the bar (ADR 0574). Without a
// usable `language`, the person's language (`resolveLocale`) is passed to the service. The audio
// goes to the bundle's service (no outbound network) and is stored nowhere; the text goes back
// into the input field, never as a question — sending is up to the human. Only for someone with an
// assistant that is allowed to work; booked like the conversation (`persoenlich`, no app).
assistentRouter.post(
  '/diktat',
  aiLimiter(),
  requireAuth,
  raw({ type: () => true, limit: DIKTAT_MAX_BYTES + 64 * 1024 }),
  async (req, res) => {
    const person = req.auth!.username;
    const ruht = await assistentRuht(person);
    if (ruht !== null) {
      throw ruhtFehler(ruht);
    }
    if (!Buffer.isBuffer(req.body)) {
      throw new AppError(400, 'BAD_REQUEST', 'The request body must be the recording');
    }
    res.json({
      data: await transkribiere({
        appId: null,
        kind: 'persoenlich',
        username: person,
        audio: req.body,
        mime: String(req.headers['content-type'] ?? ''),
        language: diktatSprache(req.query['language'], resolveLocale(req)),
      }),
    });
  }
);

// GET /api/assistent/auswahl/:runId — a run's follow-up question with its answers (ADR 0580), only
// your own. `null` without a follow-up question.
assistentRouter.get('/auswahl/:runId', requireAuth, async (req, res) => {
  const roh = req.params['runId'];
  const runId = String(Array.isArray(roh) ? roh[0] : (roh ?? ''));
  if (!/^[0-9a-f-]{8,64}$/i.test(runId)) throw new AppError(400, 'BAD_REQUEST', 'runId');
  res.json({ data: await auswahlZumLauf(req.auth!.username, runId.toLowerCase()) });
});

// GET /api/assistent/pruefstand — the latest test bench runs with traffic light (ADR 0579). Admins only.
assistentRouter.get('/pruefstand', requireAuth, requireAdmin, async (_req, res) => {
  const [laeufe, { modell }] = await Promise.all([letzteLaeufe(), assistentModell()]);
  res.json({ data: { modell, laeufe } });
});

// POST /api/assistent/pruefstand { modell? } — start a run (without a value: the template's
// model). Nothing is executed; booked as `probe`. The response does not wait for the model.
assistentRouter.post('/pruefstand', aiLimiter(), requireAuth, requireAdmin, async (req, res) => {
  const roh = (req.body as { modell?: unknown } | undefined)?.modell;
  const modell =
    typeof roh === 'string' && roh.trim()
      ? roh.trim().slice(0, 200)
      : (await assistentModell()).modell;
  if (!modell)
    throw new AppError(
      409,
      'CONFLICT',
      'No model — the template in the core names none'
    ).withMessageKey('serverErrors.routesAssistent.noModel');
  const id = await starte(modell, req.auth!.username);
  await audit({
    username: req.auth!.username,
    action: 'create',
    objectType: 'assistent_pruefung',
    objectId: id,
    after: { modell },
  });
  res.status(202).json({ data: { id, modell } });
});

// GET /api/assistent/bericht-mitbestimmung — report for the works council (ADR 0583): from the running
// setup, only settings and numbers without names, as a Markdown file. Admins only.
assistentRouter.get('/bericht-mitbestimmung', requireAuth, requireAdmin, async (req, res) => {
  const md = berichtMarkdown(await berichtFakten());
  await audit({
    username: req.auth!.username,
    action: 'read',
    objectType: 'assistent_bericht',
    objectId: 'mitbestimmung',
  });
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="assistent-bericht-mitbestimmung-${new Date().toISOString().slice(0, 10)}.md"`
  );
  res.setHeader('Cache-Control', 'no-store');
  res.type('text/markdown; charset=utf-8').send(md);
});

// GET /api/assistent/meine-daten[?download=1] — self-service access (ADR 0578, GDPR Art. 15): everything
// stored about the person at the assistant, only about themselves — no route for "whose".
assistentRouter.get('/meine-daten', requireAuth, async (req, res) => {
  const person = req.auth!.username;
  const daten = await auskunft(person);
  await audit({
    username: person,
    action: 'read',
    objectType: 'assistent_auskunft',
    objectId: person,
  });
  if (req.query['download'] === '1') {
    const tag = daten.erstelltAm.slice(0, 10);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="meine-daten-assistent-${tag}.json"`
    );
    res.setHeader('Cache-Control', 'no-store');
    res.type('application/json').send(JSON.stringify(daten, null, 2));
    return;
  }
  res.setHeader('Cache-Control', 'no-store');
  res.json({ data: daten });
});

// DELETE /api/assistent/meine-daten?bestaetigt=ja — delete everything (ADR 0578, E38): the assistant
// including memory and everything the access report names. Personal access of other agents' stays.
assistentRouter.delete('/meine-daten', requireAuth, async (req, res) => {
  const person = req.auth!.username;
  if (req.query['bestaetigt'] !== 'ja') {
    throw new AppError(400, 'BAD_REQUEST', 'Confirmation missing (?bestaetigt=ja)').withMessageKey(
      'serverErrors.routesAssistent.confirmationMissing'
    );
  }
  const ergebnis = await allesLoeschen(person);
  await audit({
    username: person,
    action: 'delete',
    objectType: 'assistent_auskunft',
    objectId: person,
    after: ergebnis,
  });
  res.json({ data: ergebnis });
});

// GET /api/assistent/vorlesen/status — whether the bar can read answers aloud (ADR 0575): the bundle's
// service is there and the voice of the person's language is installed. Administration does not see the
// reason here, but in the dictation script.
assistentRouter.get('/vorlesen/status', requireAuth, async (req, res) => {
  const status = await vorlesenStatus(resolveLocale(req));
  res.json({ data: { available: status.available } });
});

// POST /api/assistent/vorlesen { text, teil } — one part of an answer as MP3 (ADR 0575), in the voice of
// the person's language (`resolveLocale`; instance language as fallback). The server prepares the text
// and splits it; the response gives in `X-Vorlesen-Teile` how many there are. The
// text goes to the bundle's service (no outbound network) and is stored nowhere. Only for someone
// with an assistant that is allowed to work; booked like the conversation.
assistentRouter.post('/vorlesen', vorlesenLimiter(), requireAuth, async (req, res) => {
  const person = req.auth!.username;
  const ruht = await assistentRuht(person);
  if (ruht !== null) {
    throw ruhtFehler(ruht);
  }
  const body = (req.body ?? {}) as { text?: unknown; teil?: unknown };
  const text = typeof body.text === 'string' ? body.text : '';
  const teil = typeof body.teil === 'number' && Number.isSafeInteger(body.teil) ? body.teil : -1;
  if (!text.trim() || text.length > VORLESEN_MAX_ZEICHEN || teil < 0) {
    throw new AppError(400, 'BAD_REQUEST', `text: 1–${VORLESEN_MAX_ZEICHEN} Zeichen, teil: ab 0`);
  }
  const { audio, teile } = await sprich({
    username: person,
    text,
    teil,
    sprache: resolveLocale(req),
  });
  res.setHeader('Content-Type', 'audio/mpeg');
  res.setHeader('Cache-Control', 'no-store');
  res.setHeader('X-Vorlesen-Teile', String(teile));
  res.send(audio);
});

/**
 * The scope “this app”: the user assistant of the open app
 * answers, in the bar's own thread, and only proposes (ADR 0604). It needs neither Core nor a set-up
 * personal assistant — only the switch, access to the app and a configured model in Apps. The answer
 * goes out as the same events as a Core run (`done`, `faden`), so the bar knows one path.
 */
async function frageZurApp(
  req: Request,
  res: Response,
  frage: string,
  body: { fadenId?: unknown; kontext?: KontextAngabe }
): Promise<void> {
  const person = req.auth!.username;
  const app = await appKontext(body.kontext?.app);
  if (!app) {
    throw new AppError(404, 'NOT_FOUND', 'App not found');
  }
  await pruefeAppRolle(req.auth!, app.id, 'viewer');
  if (!(await isAiConfigured({ appId: app.id }))) {
    throw new AppError(
      503,
      'AI_NOT_CONFIGURED',
      'AI is not configured (no LLM provider available)'
    );
  }
  let faden = fadenId(body.fadenId);
  const bisher = faden !== null ? await getConversation(person, faden, ART) : null;
  if (!bisher) faden = null;
  // The history of the bar's thread, both machines (the same cut as for Core), then the question.
  const messages = [
    ...verlaufFuerCore(bisher?.messages ?? []),
    { role: 'user' as const, content: frage },
  ];
  // Run first, then the stream: an error before the first step (quota, model) stays a plain HTTP error.
  const { result, runId, belege, durationMs } = await frageAnDieApp(req, app.id, messages, {
    handeln: 'vorlegen',
    appSlug: app.slug,
  });
  const lauf = {
    runId: runId !== null ? String(runId) : null,
    ausgang: result.stopReason ?? 'stop',
  };
  // The calls in the bar's form (`tool`, `error`): `verlaufSauber` then sees that this answer read
  // third-party text, and a following question to Core counts as tainted (ADR 0559, Core ADR-102).
  const calls = result.calls.map((c) => ({
    tool: c.name,
    error: !!c.error,
    ...(c.proposalId ? { proposalId: c.proposalId } : {}),
  }));
  const id = await appendTurn(
    person,
    null,
    faden,
    [
      { role: 'user', content: frage },
      {
        role: 'assistant',
        content: result.reply,
        calls,
        lauf,
        maschine: 'app',
        app: { id: app.id, slug: app.slug },
        ...(belege.length > 0 ? { belege } : {}),
      },
    ],
    ART
  );
  await linkAiRunConversation(runId, id);
  // The record of the user assistant (ADR 0102) — the same as from its own panel.
  await recordAssistantTurn({
    appId: app.id,
    username: person,
    question: frage,
    calls: result.calls,
    iterations: result.iterations,
    durationMs,
    ...(result.usage ? { usage: result.usage } : {}),
    conversationId: id,
    runId,
  });
  res.status(200);
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('X-Accel-Buffering', 'no');
  res.flushHeaders();
  const senden = (ev: Record<string, unknown>) => res.write(`data: ${JSON.stringify(ev)}\n\n`);
  senden({
    type: 'done',
    answer: result.reply,
    tool_calls: calls,
    run_id: lauf.runId,
    finish_reason: lauf.ausgang,
    maschine: 'app',
    app: app.slug,
    appId: app.id,
  });
  senden({ type: 'faden', fadenId: id, ...(belege.length > 0 ? { belege } : {}) });
  res.end();
}

/**
 * The scope “this app” runs model calls in Apps (the user assistant's loop), not in Core — so it gets
 * the limit of the AI routes, like the panel's own chat. The scope “all apps” stays as before.
 */
const appFrageLimiter = aiLimiter();

// POST /api/assistent/chat { frage, fadenId?, kontext?, bezug? } — a question, the answer as an event
// stream. `bezug`: `app` — the user assistant of
// the open app answers and only proposes (ADR 0604); `alle` (default) — the personal assistant in Core.
assistentRouter.post(
  '/chat',
  (req, res, next) =>
    (req.body as { bezug?: unknown } | undefined)?.bezug === 'app'
      ? appFrageLimiter(req, res, next)
      : next(),
  requireAuth,
  async (req, res) => {
    const person = req.auth!.username;
    const body = (req.body ?? {}) as {
      frage?: unknown;
      fadenId?: unknown;
      kontext?: KontextAngabe;
      bezug?: unknown;
    };
    const frage = typeof body.frage === 'string' ? body.frage.trim() : '';
    if (!frage || frage.length > FRAGE_HOECHSTENS) {
      throw new AppError(400, 'BAD_REQUEST', `Frage: 1–${FRAGE_HOECHSTENS} Zeichen`);
    }
    if (!(await assistentErlaubt())) {
      throw new AppError(
        403,
        'FEATURE_DISABLED',
        'The personal assistant is not enabled'
      ).withMessageKey('serverErrors.routesAssistent.notEnabled');
    }
    if (body.bezug === 'app') {
      await frageZurApp(req, res, frage, body);
      return;
    }
    // Whoever asks shows that they exist: first the sign of life, then the check — otherwise nothing
    // would wake the dormant assistant any more, not even the person themselves. Pause, lock and ended
    // sessions are not lifted by this.
    const zeile = await assistentZeile(person);
    if (zeile) {
      await pool.query('UPDATE app.assistent SET zuletzt_gesehen = now() WHERE person = $1', [
        person,
      ]);
      void fristErneuern(person);
    }
    const ruht = await assistentRuht(person);
    if (ruht !== null || !zeile) {
      throw ruhtFehler(ruht ?? 'nicht-eingerichtet');
    }
    let faden = fadenId(body.fadenId);
    const bisher = faden !== null ? await getConversation(person, faden, ART) : null;
    if (!bisher) faden = null; // someone else's or vanished: a new thread, not an error
    const kontext = await kontextDerPerson(person, body.kontext);
    await streamWeiterreichen(
      req,
      res,
      zeile.agent,
      {
        question: frageMitKontext(
          frage,
          kontext,
          { jetzt: new Date(), zone: await zeitzoneDer(person) },
          await spracheVon(person)
        ),
        variables: {},
        history: verlaufFuerCore(bisher?.messages ?? []),
        // ADR 0559: if no earlier answer has read data, the history is clean — otherwise
        // the Core treats the run as tainted (Core ADR-102).
        history_clean: verlaufSauber(bisher?.messages ?? []),
        // ADR 0555: the memory's content rule uses this to recognize a bare first name as
        // a human. Only for this run; the Core stores it nowhere.
        people: await namenDerAnderen(person),
      },
      null,
      {
        kind: ART,
        onDone: async (a) => {
          // What the run read, as evidence below the answer (ADR 0600): arguments, hit count,
          // fingerprint, day of the call — no rows. The day in the time zone the tools used.
          const belege = a.run_id
            ? await evidenceOfRun(
                a.run_id,
                person,
                validTimezone(await getInstanceSetting(AI_USAGE_TIMEZONE_KEY))
              )
            : [];
          // The thread shows what the person wrote — without the Morfira note underneath — and as
          // evidence which tools the run called.
          const id = await appendTurn(
            person,
            null,
            faden,
            [
              { role: 'user', content: frage },
              {
                role: 'assistant',
                content: a.answer ?? '',
                calls: (a.tool_calls ?? []).map((c) => ({ tool: c.tool, error: c.error })),
                lauf: { runId: a.run_id ?? null, ausgang: a.finish_reason ?? null },
                ...(belege.length > 0 ? { belege } : {}),
              },
            ],
            ART
          );
          // The evidence goes to the browser with the thread (arguments and counts, no rows), so
          // that the bar below the fresh answer appears without reloading the thread.
          return { type: 'faden', fadenId: id, ...(belege.length > 0 ? { belege } : {}) };
        },
      }
    );
  }
);

// GET /api/assistent/faeden — your own threads, newest first.
assistentRouter.get('/faeden', requireAuth, async (req, res) => {
  res.json({ data: await listConversations(req.auth!.username, null, ART) });
});

// GET /api/assistent/faeden/:id — one of your own threads. Someone else's answers like a nonexistent one.
assistentRouter.get('/faeden/:id', requireAuth, async (req, res) => {
  const id = fadenId(req.params['id']);
  const f = id !== null ? await getConversation(req.auth!.username, id, ART) : null;
  if (!f)
    throw new AppError(404, 'NOT_FOUND', 'Thread not found').withMessageKey(
      'serverErrors.routesAssistent.threadNotFound'
    );
  res.json({ data: f });
});

// GET /api/assistent/faeden/:id/belege/:lauf/:n — read one piece of evidence of an answer again
// (ADR 0600): only in your own thread, on your behalf, with today's
// permissions and against the day of the answer. The answer is named by its run, not by its
// position — a thread is cut at the front once it is long, and positions would shift. A reading
// that fails today answers 200 with `ok: false` and the reason — a state of the evidence, not an
// error of the request.
assistentRouter.get('/faeden/:id/belege/:lauf/:n', requireAuth, async (req, res) => {
  const person = req.auth!.username;
  const id = fadenId(req.params['id']);
  const f = id !== null ? await getConversation(person, id, ART) : null;
  const lauf = String(req.params['lauf'] ?? '');
  const n = Number.parseInt(String(req.params['n'] ?? ''), 10);
  const nachricht = f?.messages.find(
    (m) =>
      m.role === 'assistant' &&
      lauf !== '' &&
      (m.lauf as { runId?: unknown } | undefined)?.runId === lauf
  );
  const belege = (nachricht as { belege?: unknown } | undefined)?.belege;
  const beleg = Array.isArray(belege) && Number.isSafeInteger(n) ? belege[n] : undefined;
  if (!isEvidence(beleg)) {
    throw new AppError(404, 'NOT_FOUND', 'Evidence not found').withMessageKey(
      'serverErrors.routesAssistent.evidenceNotFound'
    );
  }
  // An answer of the user assistant (scope “this app”, § 8h U2) is read again the way its own panel
  // does — with the person's context and page view in that app, today. That needs no access on
  // behalf of the person, which someone without a set-up personal assistant does not have.
  const zurApp =
    (nachricht as { maschine?: unknown; app?: { id?: unknown; slug?: unknown } }).maschine === 'app'
      ? (nachricht as { app?: { id?: unknown; slug?: unknown } }).app
      : undefined;
  if (zurApp && typeof zurApp.id === 'number' && typeof zurApp.slug === 'string') {
    await pruefeAppRolle(req.auth!, zurApp.id, 'viewer');
    const context = buildContextTree(req, { appId: zurApp.id, appName: '' });
    await applyAppVariables(context, zurApp.id);
    res.json({
      data: await readViewEvidence(
        zurApp.id,
        zurApp.slug,
        beleg,
        context,
        await sichtbareSeiten(zurApp.id, req.auth!)
      ),
    });
    return;
  }
  res.json({
    data: await readEvidence(person, req.auth!.roles ?? [], await spracheVon(person), beleg),
  });
});

assistentRouter.delete('/faeden/:id', requireAuth, async (req, res) => {
  const id = fadenId(req.params['id']);
  if (id === null || !(await deleteConversation(req.auth!.username, id, ART))) {
    throw new AppError(404, 'NOT_FOUND', 'Thread not found').withMessageKey(
      'serverErrors.routesAssistent.threadNotFound'
    );
  }
  res.status(204).end();
});

// GET|PUT /api/assistent/einstellungen — allow assistants (admins only).
assistentRouter.get('/einstellungen', requireAuth, async (_req, res) => {
  res.json({
    data: {
      erlaubt: await assistentErlaubt(),
      emailDomains: await emailDomains(),
      heuteModell: (await getInstanceSetting(HEUTE_MODELL_KEY)) ?? '',
      heuteModellExtern: (await getInstanceSetting(HEUTE_MODELL_EXTERN_KEY)) === 'true',
      routinenMax: await obergrenze(),
      routinenVorgabe: ROUTINEN_VORGABE,
    },
  });
});

// PUT /api/assistent/einstellungen/routinen-max { max } — at most this many routines per person
// (ADR 0572, E29): 0 up to the default 10; the operator can only lower it. 0 = no routines.
assistentRouter.put('/einstellungen/routinen-max', requireAuth, requireAdmin, async (req, res) => {
  const max = (req.body as { max?: unknown } | undefined)?.max;
  if (typeof max !== 'number' || !Number.isInteger(max) || max < 0 || max > ROUTINEN_VORGABE) {
    throw new AppError(400, 'BAD_REQUEST', `max: 0 to ${ROUTINEN_VORGABE}`).withMessageKey(
      'serverErrors.routesAssistent.maxRange',
      { limit: ROUTINEN_VORGABE }
    );
  }
  await setInstanceSetting(ROUTINEN_MAX_KEY, String(max), req.auth!.username);
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'instance_setting',
    objectId: ROUTINEN_MAX_KEY,
    after: { value: max },
  });
  res.json({ data: { routinenMax: max } });
});

// PUT /api/assistent/einstellungen/heute-modell { modell, extern? } — which model writes the text above
// the "Today" page (ADR 0550, E7). Empty: none. A model whose connection leaves the house
// needs the explicit approval `extern: true` — the collection contains titles from
// notes.
assistentRouter.put('/einstellungen/heute-modell', requireAuth, requireAdmin, async (req, res) => {
  const body = (req.body ?? {}) as { modell?: unknown; extern?: unknown };
  const modell = typeof body.modell === 'string' ? body.modell.trim() : '';
  const extern = body.extern === true;
  if (modell) {
    const { lokal } = await pruefeModell(modell);
    if (!lokal && !extern) {
      throw new AppError(
        409,
        'CONFLICT',
        'This model leaves the house. It needs explicit approval.'
      ).withMessageKey('serverErrors.routesAssistent.modelLeavesHouse');
    }
  }
  const admin = req.auth!.username;
  await setInstanceSetting(HEUTE_MODELL_KEY, modell, admin);
  await setInstanceSetting(HEUTE_MODELL_EXTERN_KEY, modell && extern ? 'true' : 'false', admin);
  await audit({
    username: admin,
    action: 'update',
    objectType: 'instance_setting',
    objectId: HEUTE_MODELL_KEY,
    after: { value: modell, extern: Boolean(modell) && extern },
  });
  res.json({ data: { heuteModell: modell, heuteModellExtern: Boolean(modell) && extern } });
});

// PUT /api/assistent/einstellungen/email-domains { domains } — which domains the summary may be
// emailed to (E13, ADR 0549). Empty: to none. An address already entered outside
// stays but gets nothing any more — the check happens on every send.
assistentRouter.put('/einstellungen/email-domains', requireAuth, requireAdmin, async (req, res) => {
  const roh = (req.body as { domains?: unknown } | undefined)?.domains;
  const liste = Array.isArray(roh) ? roh.map(String) : typeof roh === 'string' ? [roh] : [];
  const domains = domainsAus(liste.join(','));
  if (domains.length !== liste.filter((d) => d.trim() !== '').length) {
    throw new AppError(400, 'BAD_REQUEST', 'Every domain must look like firma.de').withMessageKey(
      'serverErrors.routesAssistent.domainFormat'
    );
  }
  await setInstanceSetting(EMAIL_DOMAINS_KEY, domains.join(','), req.auth!.username);
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'instance_setting',
    objectId: EMAIL_DOMAINS_KEY,
    after: { value: domains },
  });
  res.json({ data: { emailDomains: domains } });
});

assistentRouter.put('/einstellungen', requireAuth, requireAdmin, async (req, res) => {
  const an = (req.body as { erlaubt?: unknown } | undefined)?.erlaubt === true;
  const admin = req.auth!.username;
  // The switch is set **before** Morfira connects: the Core asks for the tool list when
  // connecting, and access on behalf applies only with the switch on
  // (`mcp/client.ts`) — in the reverse order Morfira turned away its own Core, and the
  // switch could never be turned on (acceptance 2026-11-29). If the Core fails, the switch
  // afterwards is as it was: an assistant that is switched on but has no tools would otherwise answer without
  // seeing anything.
  const vorher = await assistentErlaubt();
  let angeschlossen: Awaited<ReturnType<typeof anschliessen>> | null = null;
  if (an) {
    await setInstanceSetting(ASSISTENT_KEY, 'true', admin);
    try {
      angeschlossen = await anschliessen(admin);
    } catch (err) {
      await setInstanceSetting(ASSISTENT_KEY, vorher ? 'true' : 'false', admin);
      throw err;
    }
  } else {
    await setInstanceSetting(ASSISTENT_KEY, 'false', admin);
  }
  await audit({
    username: admin,
    action: 'update',
    objectType: 'instance_setting',
    objectId: ASSISTENT_KEY,
    after: { value: an, ...(angeschlossen ? { werkzeuge: angeschlossen.werkzeuge } : {}) },
  });
  res.json({ data: { erlaubt: an, ...(angeschlossen ?? {}) } });
});

import { Router, type Request } from 'express';
import {
  createKnowledgeContextNoteSchema,
  interviewAnswerSchema,
  interviewQuestionsSchema,
  retargetKnowledgeAnchorSchema,
  type CreateKnowledgeContextNoteInput,
  type InterviewAnswerInput,
  type InterviewQuestionsInput,
  type RetargetKnowledgeAnchorInput,
} from '@morfira/zod-schemas';
import { resolveTokens } from '@morfira/token-resolver';
import { buildContextTree, requireAdmin, resolveLocale } from '../middleware/auth.js';
import { AppError } from '../middleware/error-handler.js';
import { aiLimiter } from '../middleware/rate-limit.js';
import { validateBody } from '../middleware/validate.js';
import { withAiBudgetNotice } from '../services/ai/ai-budget.js';
import { recordRuntimeAiRun } from '../services/ai/ai-runs.js';
import { runtimeAiElement } from '../services/ai/element-context-sources.js';
import { isAiConfigured } from '../services/ai/llm-client.js';
import { applyAppVariables } from '../services/app-variables.js';
import {
  contextNotes,
  createContextNote,
  readContextNote,
  resolveTarget,
} from '../services/knowledge/context.js';
import { knowledgeCoverage, retargetAnchor } from '../services/knowledge/coverage.js';
import {
  interviewQuestions,
  interviewTables,
  resolveInterviewTarget,
  saveInterviewAnswer,
} from '../services/knowledge/interview.js';
import {
  knowledgeContextAllowed,
  knowledgeCoverageAllowed,
} from '../services/records/mask-scope.js';
import { sichtbareSeiten } from '../services/seitenrecht/sichtbar.js';

/**
 * Knowledge at the place of work (Knowledge expansion M4, ADR 0349): mounted under `/api/apps/:appId/knowledge`
 * behind `requireAuth` + `requireAppAccess`. Questions may only be asked about tables that a
 * `knowledge-context` element shows on a visible page (the mask is the permission,
 * ADR 0166); what the human sees of it is decided by Core. The coverage (M4b, ADR 0350) shows only
 * where a `knowledge-coverage` element is; only the global admin may re-anchor. The interview
 * (M8, ADR 0351) names its element: only on a visible page that the person may not merely read,
 * and only over tables they see.
 */
export const knowledgeContextRouter = Router({ mergeParams: true });

function appIdVon(req: Request): number {
  const raw = req.params['appId'];
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  if (!Number.isInteger(n) || n <= 0) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  return n;
}

function text(raw: unknown): string | undefined {
  const v = Array.isArray(raw) ? raw[0] : raw;
  return typeof v === 'string' && v.trim() ? v.trim() : undefined;
}

async function vorbereiten(req: Request, collection: string, opts: { create?: boolean } = {}) {
  const appId = appIdVon(req);
  if (
    !req.auth?.isAdmin &&
    !(await knowledgeContextAllowed(
      appId,
      collection,
      await sichtbareSeiten(appId, req.auth!),
      opts
    ))
  ) {
    throw new AppError(403, 'FORBIDDEN', 'No knowledge element of this app shows this table');
  }
  const context = buildContextTree(req, { appId, appName: '' });
  await applyAppVariables(context, appId);
  return { appId, context };
}

// GET /api/apps/:appId/knowledge/context?collection=&field=&recordKey= — the notes for it.
knowledgeContextRouter.get('/context', async (req, res) => {
  const collection = text(req.query['collection']);
  if (!collection) throw new AppError(400, 'BAD_REQUEST', 'collection is required');
  const { appId, context } = await vorbereiten(req, collection);
  const target = await resolveTarget(
    appId,
    collection,
    text(req.query['field']),
    text(req.query['recordKey'])
  );
  res.json({ data: await contextNotes(appId, context, target) });
});

// GET /api/apps/:appId/knowledge/context/notes/:noteId?collection=… — one of them, for reading.
knowledgeContextRouter.get('/context/notes/:noteId', async (req, res) => {
  const collection = text(req.query['collection']);
  if (!collection) throw new AppError(400, 'BAD_REQUEST', 'collection is required');
  const { appId, context } = await vorbereiten(req, collection);
  const target = await resolveTarget(
    appId,
    collection,
    text(req.query['field']),
    text(req.query['recordKey'])
  );
  const noteId = text(req.params['noteId']) ?? '';
  res.json({ data: await readContextNote(appId, context, target, noteId) });
});

// POST /api/apps/:appId/knowledge/context/notes — a new note, anchored to the context.
knowledgeContextRouter.post(
  '/context/notes',
  validateBody(createKnowledgeContextNoteSchema),
  async (req, res) => {
    const body = req.body as CreateKnowledgeContextNoteInput;
    const { appId, context } = await vorbereiten(req, body.collection, { create: true });
    const target = await resolveTarget(appId, body.collection, body.field, body.recordKey);
    res.status(201).json({ data: await createContextNote(appId, context, target, body.title) });
  }
);

// GET /api/apps/:appId/knowledge/coverage — knowledge per table and anchors without a target (M4b, ADR 0350).
knowledgeContextRouter.get('/coverage', async (req, res) => {
  const appId = appIdVon(req);
  const auth = req.auth!;
  if (
    !auth.isAdmin &&
    !(await knowledgeCoverageAllowed(appId, await sichtbareSeiten(appId, auth)))
  ) {
    throw new AppError(403, 'FORBIDDEN', 'No knowledge coverage element of this app is visible');
  }
  const context = buildContextTree(req, { appId, appName: '' });
  await applyAppVariables(context, appId);
  res.json({ data: await knowledgeCoverage(appId, context, auth) });
});

// POST /api/apps/:appId/knowledge/coverage/retarget — re-anchor a dead anchor, admin only.
// Re-anchoring writes into **every** note, including private ones: that is maintenance of the instance, like
// renaming itself, not editing — and therefore the administrator's business.
knowledgeContextRouter.post(
  '/coverage/retarget',
  requireAdmin,
  validateBody(retargetKnowledgeAnchorSchema),
  async (req, res) => {
    appIdVon(req);
    const body = req.body as RetargetKnowledgeAnchorInput;
    res.json({ data: await retargetAnchor(body.from, body.to) });
  }
);

// ── Interview (M8, ADR 0351) ─────────────────────────────────────────────────────────────────

const INTERVIEW: ReadonlySet<string> = new Set(['knowledge-interview']);
const interviewLimiter = aiLimiter();

/** The interview element of this request — on a visible page that is not read-only. */
async function interviewElement(req: Request, pageId: number, elementId: number) {
  const appId = appIdVon(req);
  const sicht = await sichtbareSeiten(appId, req.auth!);
  const element = await runtimeAiElement(appId, pageId, elementId, INTERVIEW, sicht);
  // Whoever may only read the page (ADR 0335) creates no notes there — and also uses no
  // AI quota there.
  const nurLesen = sicht !== 'alle' && (sicht.nurLesen?.has(pageId) ?? false);
  if (!element || nurLesen) {
    throw new AppError(403, 'FORBIDDEN', 'This page does not offer an interview');
  }
  const context = buildContextTree(req, { appId, appName: '' });
  await applyAppVariables(context, appId);
  return { appId, context, config: (element.config ?? {}) as Record<string, unknown> };
}

/**
 * If the element has a fixed table (in a domain app), it asks only about that one. A token
 * (`${params.table}`, in the Knowledge app) leaves the choice open — as in the mask (ADR 0166).
 */
function pruefeFesteTabelle(
  config: Record<string, unknown>,
  app: string | undefined,
  table: string
) {
  const fest = (k: string) => {
    const v = typeof config[k] === 'string' ? (config[k] as string).trim() : '';
    return v && !v.includes('${') ? v : '';
  };
  const tabelle = fest('collection');
  const kuerzel = fest('app');
  if ((tabelle && tabelle !== table) || (kuerzel && app !== undefined && kuerzel !== app)) {
    throw new AppError(403, 'FORBIDDEN', 'This interview element asks about another table');
  }
  return kuerzel || app;
}

function zahlParam(raw: unknown): number {
  const n = Number(Array.isArray(raw) ? raw[0] : raw);
  if (!Number.isInteger(n))
    throw new AppError(400, 'BAD_REQUEST', 'pageId and elementId are required');
  return n;
}

// GET /api/apps/:appId/knowledge/interview/tables?pageId=&elementId= — the tables to choose from.
knowledgeContextRouter.get('/interview/tables', async (req, res) => {
  await interviewElement(req, zahlParam(req.query['pageId']), zahlParam(req.query['elementId']));
  res.json({ data: await interviewTables(req.auth!) });
});

// POST /api/apps/:appId/knowledge/interview/questions — findings and one question per finding.
knowledgeContextRouter.post(
  '/interview/questions',
  interviewLimiter,
  validateBody(interviewQuestionsSchema),
  async (req, res) => {
    const body = req.body as InterviewQuestionsInput;
    const { appId, context, config } = await interviewElement(req, body.pageId, body.elementId);
    const app = pruefeFesteTabelle(config, body.app, body.table);
    const ziel = await resolveInterviewTarget(appId, req.auth!, app, body.table);
    if (!(await isAiConfigured({ appId }))) {
      throw new AppError(
        503,
        'AI_NOT_CONFIGURED',
        'AI is not configured (no LLM provider available)'
      );
    }
    const vorlage = config['aiModel'];
    const model =
      typeof vorlage === 'string' && vorlage.trim() !== ''
        ? resolveTokens(vorlage, context).trim() || undefined
        : undefined;
    const { result, notice } = await withAiBudgetNotice(() =>
      recordRuntimeAiRun(
        { appId, username: req.auth!.username, kind: 'interview', budget: 1, model },
        () => interviewQuestions({ appId, context, ziel, model, sprache: resolveLocale(req) }),
        () => ({ iterations: 1 })
      )
    );
    res.json({ data: { ...result, ...(notice ? { budgetNotice: notice } : {}) } });
  }
);

// POST /api/apps/:appId/knowledge/interview/answers — record an answer as a note.
knowledgeContextRouter.post(
  '/interview/answers',
  validateBody(interviewAnswerSchema),
  async (req, res) => {
    const body = req.body as InterviewAnswerInput;
    const { appId, context, config } = await interviewElement(req, body.pageId, body.elementId);
    const app = pruefeFesteTabelle(config, body.app, body.table);
    const ziel = await resolveInterviewTarget(appId, req.auth!, app, body.table);
    const note = await saveInterviewAnswer({
      appId,
      context,
      ziel,
      key: body.key,
      title: body.title,
      question: body.question,
      answer: body.answer,
      interviewer: req.auth!.displayName || req.auth!.username,
      sprache: resolveLocale(req),
    });
    res.status(201).json({ data: note });
  }
);

import { Router, raw, type Request } from 'express';
import {
  offeneVorlagen,
  vorlageEntscheiden,
  vorlageKlaeren,
  vorlageKorrigieren,
  vorlagenDesLaufsFreigeben,
  vorlageVorschau,
} from '../services/vorlagen.js';
import { recordSource, resolveCollectionTable } from '../services/records/collection-table.js';
import { requireAuth, requireAdmin, buildContextTree, resolveLocale } from '../middleware/auth.js';
import {
  fehlerFuer,
  schrittFehlerInfo,
  type SchrittFehlerInfo,
} from '../services/schritt-fehler.js';
import {
  requireAppAccess,
  requireRole,
  assertActionRunnable,
  stufeIn,
  nurInstanzAdminsSperre,
} from '../middleware/rbac.js';
import {
  writeResource,
  resourceUrl,
  safeAttachmentName,
  attachmentMimeFor,
  MAX_RESOURCE_BYTES,
  resourceSha256,
} from '../services/resource-storage.js';
import { aiLimiter } from '../middleware/rate-limit.js';
import { assertFeatureEnabled } from '../services/feature-flags.js';
import { imZugang, zugaenglicheAppIds } from '../services/app-access.js';
import { pool } from '../db/pool.js';
import {
  appWorkflowIds,
  assertConnectorViaSqlElement,
  assertWorkflowInApp,
  scopedElement,
  scopedPageElements,
} from '../services/app-scope.js';
import { loadPage } from '../services/page-service.js';
import { applyPageInitialValues } from '../services/element-initial-values.js';
import {
  connectorIdByName,
  fetchHttpConnectorBytes,
  fetchHttpConnectorJson,
  postHttpConnectorBytes,
  sendWithAuthRenewal,
} from '../services/http-connectors/index.js';
import { endUserHeaders } from '../services/ai/end-user-context.js';
import { AppError } from '../middleware/error-handler.js';
import {
  runActionInputSchema,
  reportPreviewInputSchema,
  runWorkflowInputSchema,
  aiRuntimeChatSchema,
  aiNoteAssistSchema,
  type AiNoteAssistInput,
  assistantChatSchema,
  assistantViewRowsSchema,
  type AssistantViewRowsInput,
  aiRuntimeCouncilSchema,
  aiAgentRunSchema,
  createAccessRequestSchema,
  writeRecordSchema,
  createSavedViewSchema,
} from '@morfira/zod-schemas';
import type {
  RunActionInput,
  ReportPreviewInput,
  RunWorkflowInput,
  AiRuntimeChatInput,
  AssistantChatInput,
  AiRuntimeCouncilInput,
  AiAgentRunInput,
  CreateAccessRequestInput,
  WriteRecordInput,
  CreateSavedViewInput,
  WorkflowAssignTo,
  WorkflowInteractionColumn,
} from '@morfira/zod-schemas';
import {
  listSavedViews,
  createSavedView,
  deleteSavedView,
  getSavedView,
} from '../services/saved-view-service.js';
import {
  writeRecord,
  removeRecord,
  loadCollectionSchema,
} from '../services/records/record-store.js';
import { RecordValidationError } from '../services/records/record-schema.js';
import { getRecordHistory } from '../services/records/record-history.js';
import { findIncomingReferences } from '../services/records/reference-integrity.js';
import { getFileParser, parseFile } from '../services/file-parsers/index.js';
import { searchRecords } from '../services/records/record-search.js';
import type { ContextTree, ElementValue, ElementDebug, DataSourceError } from '@morfira/types';
import {
  hasTaskContract,
  LEGACY_ROWS_FIELD,
  markInteractionRows,
  taskFieldsOf,
} from '@morfira/builder-shared';
import { validateBody } from '../middleware/validate.js';
import { runAction } from '../services/actions/index.js';
import { runDataSourceQuery } from '../services/data-source.js';
import { visibleRangeFor } from '../services/data-sources/visible-range.js';
import {
  agentenQuelle,
  mitAppSlug,
  ohneCore,
} from '../services/data-sources/sources/agent-runs.js';
import { agentenZeilen } from '../services/ai/agenten-kennzahlen.js';
import { reportsTruncation } from '../services/data-sources/truncation.js';
import { computeNavCounts } from '../services/nav-counts.js';
import { localizedPageMeta } from '../services/localized-text.js';
import { listShareTargets } from '../services/share-targets.js';
import {
  inMeinemNamen,
  ruecknahmeErlaubt,
  wartetAufMich,
  zugewieseneFreigabeEntscheiden,
  zumStandVorher,
} from '../services/aufsicht.js';
import { coreAgenten, listeAgenten } from '../services/ai/core-agenten.js';
import { streamWeiterreichen } from '../services/ai/agenten-strom.js';
import {
  agentenAufsicht,
  agentenFreigabeEntscheiden,
  agentenRueckfrageBeantworten,
  agentenFreigabeKlaeren,
  agentenLaufAbbrechen,
  agentenNotAus,
  offeneAgentenFreigaben,
} from '../services/aufsicht-agenten.js';
import { aufrufeFuerAufsicht, filterAus } from '../services/http-connectors/aufruf-sicht.js';
import {
  gegenstellenAusfall,
  describeDataSourceError,
  describeDataSourceFailure,
} from '../services/data-sources/error-report.js';
import { meldeLangsameQuelle } from '../services/diagnostics/thresholds.js';
import { logger } from '../logger.js';
import { buildXlsx, ExportTooLargeError, type XlsxColumn } from '../services/xlsx-export.js';
import {
  clearElementLayout,
  loadElementLayout,
  mergeElementLayout,
  saveElementLayout,
  LayoutTooLargeError,
  applyPageLayouts,
} from '../services/element-layout-service.js';
import { applyFunctionColumns } from '../services/table-function-columns.js';
import {
  isAggregateKind,
  runDistinctValuesQuery,
  runPagedDataSourceQuery,
  type ServerAggregate,
  type ServerFilter,
  type ServerSort,
} from '../services/data-source-page.js';
import { runPagedApiQuery } from '../services/data-source-api-page.js';
import {
  runPagedRecordQuery,
  runRecordDistinctValues,
} from '../services/data-source-record-page.js';
import { buildApiRequest } from '../services/data-sources/sources/api-request.js';
import {
  checkImagePath,
  isImageMime,
  dateinameFuerDownload,
} from '../services/http-connectors/image-path.js';
import { assertPublicHttpUrl } from '../services/actions/url-guard.js';
import { guardedFetch } from '../services/http-fetch.js';
import { applyAppVariables } from '../services/app-variables.js';
import { resolveReportData, renderReport } from '../services/report-service.js';
import { introspectSchema } from '../services/schema-introspect.js';
import { startWorkflow, resumeWorkflowRun } from '../services/workflows/engine.js';
import { getSolverModel } from '../services/solver/models.js';
import {
  buildInteractionColumns,
  checkInteractionReturn,
  interactionInputRows,
} from '../services/workflows/interaction.js';
import {
  canWorkOnTask,
  checkTaskReturn,
  loadWaitingTask,
  requireWaitingTask,
  taskView,
  taskVisibleFiles,
  type WaitingTask,
} from '../services/workflows/aufgabe.js';
import {
  actingUserInApp,
  laufProtokoll,
  meineAufgaben,
} from '../services/workflows/meine-aufgaben.js';
import {
  laufDateiHochladen,
  laufDateiLesen,
  RUN_FILE_MAX_BYTES,
} from '../services/workflows/lauf-dateien.js';
import { canActOnStep, type ActingUser } from '../services/workflows/assignment.js';
import { emitWorkflowEvent } from '../services/workflows/event-bus.js';
import { audit } from '../services/audit-service.js';
import { appRollenRouter, keineGeraetSitzung } from './app-rollen.js';
import { papierkorbRouter } from './papierkorb.js';
import { knowledgeContextRouter } from './knowledge-context.js';
import { knowledgeNotebookRouter } from './knowledge-notebook.js';
import { knowledgeNotebookCommentsRouter } from './knowledge-notebook-comments.js';
import { runChat, runChatStream } from '../services/ai/chat.js';
import { elementContextSources, runtimeAiElement } from '../services/ai/element-context-sources.js';
import { config } from '../config.js';
import { assistNote } from '../services/ai/note-assist.js';
import {
  DIKTAT_MAX_BYTES,
  diktatSprache,
  diktatStatus,
  transkribiere,
} from '../services/transkription/diktat.js';
import { resolveTokens } from '@morfira/token-resolver';
import {
  pruefeGezeigt,
  pruefeSchreiben,
  tabellenDerSeiten,
} from '../services/seitenrecht/tabellen.js';
import {
  assertAnhangConnectorAufSeite,
  assertBerichtAufSeite,
  assertBildConnectorAufSeite,
} from '../services/seitenrecht/angebote.js';
import {
  menueFuer,
  pruefeSeite,
  sichtbareSeiten,
  startseiteFuer,
} from '../services/seitenrecht/sichtbar.js';
import { allowedModel, CHAT_ELEMENTE, COUNCIL_ELEMENTE } from '../services/ai/element-model.js';
import { runtimeSystemPrompt } from '../services/ai/element-system-prompt.js';
import { SchemaLossError, schemaLossConflict } from '../services/records/ddl.js';
import {
  historyAllowed,
  referenceDisplayAllowed,
  searchableCollections,
} from '../services/records/mask-scope.js';
import { runCouncil } from '../services/ai/council.js';
import { isAiConfigured } from '../services/ai/llm-client.js';
import { buildSkillTools } from '../services/ai/skill-tools.js';
import { RUNTIME_AGENT_MAX_ITERATIONS, runSkillAgent } from '../services/ai/runtime-agent.js';
import { linkAiRunConversation, recordRuntimeAiRun } from '../services/ai/ai-runs.js';
import { laufRuecknehmen } from '../services/records/lauf-ruecknahme.js';
import { assertWithinAiBudget, withAiBudgetNotice } from '../services/ai/ai-budget.js';
import { knowledgeConfig } from '../services/assistant/knowledge-search.js';
import { listReleasedViews } from '../services/assistant/view-registry.js';
import { QueryViewError, queryView } from '../services/assistant/query-view.js';
import { aktionenFuer, frageAnDieApp } from '../services/assistant/app-frage.js';
import {
  assertAktionAufSeite,
  assertVertragErfuellt,
} from '../services/actions/seiten-aktionen.js';
import { recordAssistantTurn } from '../services/assistant/usage.js';
import {
  appendTurn,
  deleteConversation,
  getConversation,
  listConversations,
} from '../services/ai/conversations.js';
import { isEvidence, readViewEvidence } from '../services/assistant-evidence.js';

const aiChatLimiter = aiLimiter();

/**
 * Upper limit of the selection of a reference field. A dropdown with tens of thousands of entries helps
 * nobody — if the limit becomes a problem, a searching field is the answer, not a bigger number.
 */
const REFERENCE_OPTION_LIMIT = 500;

/**
 * Limits of the filter values query: at most this many columns per call, this many
 * values per column. A selection list with thousands of entries is no longer a selection — and the limit
 * also keeps the number of queries (one per column) together.
 */
const MAX_FILTER_FIELDS = 20;
const MAX_FILTER_VALUES = 500;
/** Upper limit of a selection list — beyond it, it is no longer usable but a wall. */
const MAX_FIELD_OPTIONS = 500;

export const appsRouter = Router();

/** The three identifiers of an element route, checked. Saves the always identical unpacking stretch. */
function elementRouteIds(req: { params: Record<string, string | string[] | undefined> }): {
  appId: number;
  pageId: number;
  elementId: number;
} {
  const appId = parseIntParam(req.params['appId']);
  const pageId = parseIntParam(req.params['pageId']);
  const elementId = parseIntParam(req.params['elementId']);
  if (isNaN(appId) || isNaN(pageId) || isNaN(elementId)) {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid appId, pageId or elementId');
  }
  return { appId, pageId, elementId };
}

/** Express 5 params return `string | string[]`; normalize then parse to a positive int. */
function parseIntParam(raw: string | string[] | undefined): number {
  return parseInt(Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? ''), 10);
}

// GET /api/apps — the active apps the user may open (ADR 0299; global admins: all)
appsRouter.get('/', requireAuth, async (req, res) => {
  // `former_slugs`: slugs the app used to carry and that no other carries today (ADR 0269) —
  // the UI redirects them to the new one, the seed scripts find their bundle app through them.
  const result = await pool.query(
    `SELECT a.id, a.slug, a.name, a.meta, a.is_active, a.created_at, a.system_key,
            ARRAY(SELECT DISTINCT r.old_name FROM app.application_rename r
                   WHERE r.app_id = a.id AND r.kind = 'slug'
                     AND NOT EXISTS (SELECT 1 FROM app.application b WHERE b.slug = r.old_name)
                   ORDER BY r.old_name) AS former_slugs
       FROM app.application a WHERE a.is_active = true ORDER BY a.name`
  );

  const zugaenglich = await zugaenglicheAppIds(req.auth!);
  const apps = result.rows
    .filter((row) => imZugang(zugaenglich, row['id'] as number))
    .map((row) => ({
      id: row['id'] as number,
      slug: row['slug'] as string,
      name: row['name'] as string,
      meta: row['meta'] as Record<string, unknown>,
      isActive: row['is_active'] as boolean,
      createdAt: (row['created_at'] as Date).toISOString(),
      formerSlugs: (row['former_slugs'] as string[] | null) ?? [],
      // Built-in part of Morfira (ADR 0450) — set only if the app is one.
      ...(row['system_key'] ? { systemKey: row['system_key'] as string } : {}),
    }));

  res.json({ data: apps });
});

// GET /api/apps/share-targets — pages that accept “Share” from the phone (ADR 0193). Before the
// '/:appId/…' routes, like `element-types`.
appsRouter.get('/share-targets', requireAuth, async (req, res) => {
  const auth = req.auth;
  if (!auth) throw new AppError(401, 'UNAUTHORIZED', 'Authentication required');
  res.json({
    data: await listShareTargets(
      { username: auth.username, isAdmin: auth.isAdmin },
      resolveLocale(req)
    ),
  });
});

// ── Joint oversight (ADR 0424) ──────────────────────────────────────────────────────────────────
// “What is waiting for me, what have agents done in my name?” — across all apps in which the
// person has a role. No new permission rule: every row has the limit of its previous path
// (`services/aufsicht.ts`). Before the '/:appId/…' routes, like `share-targets`.

// GET /api/apps/aufsicht?tage=7&alle=1 — both halves; `alle` only for global admins.
appsRouter.get('/aufsicht', requireAuth, async (req, res) => {
  const auth = req.auth!;
  const tageRaw = Number(strParam(req.query['tage'] as string | string[] | undefined));
  const [wartet, laeufe, agenten] = await Promise.all([
    wartetAufMich(auth),
    inMeinemNamen(auth, {
      ...(Number.isFinite(tageRaw) && tageRaw > 0 ? { tage: tageRaw } : {}),
      alle: req.query['alle'] === '1',
    }),
    // The agents of Core (ADR 0510): approvals waiting for me, and what is currently running.
    agentenAufsicht(auth),
  ]);
  res.json({ data: { wartet, inMeinemNamen: laeufe, agenten } });
});

// POST /api/apps/aufsicht/agenten-freigaben/:id/klaeren { geschehen } — the outcome of an
// uncertain Core approval (Core ADR-106, ADR 0569): whoever granted it has checked.
appsRouter.post('/aufsicht/agenten-freigaben/:id/klaeren', requireAuth, async (req, res) => {
  const id = strParam(req.params['id'] as string | string[] | undefined);
  const geschehen = (req.body as { geschehen?: unknown } | undefined)?.geschehen;
  if (typeof geschehen !== 'boolean') {
    throw new AppError(400, 'BAD_REQUEST', '`geschehen` (true/false) is missing').withMessageKey(
      'serverErrors.apps.geschehenMissing'
    );
  }
  const ergebnis = await agentenFreigabeKlaeren(id, geschehen, req.auth!);
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'core_approval',
    objectId: id,
    after: { nachgeprueft: geschehen ? 'geschehen' : 'nicht_geschehen' },
  });
  res.json({ data: ergebnis });
});

// POST /api/apps/aufsicht/agenten-freigaben/:id/entscheiden { genehmigen } — an approval of a
// Core agent (ADR 0510). The responsible person of the agent or an admin may decide; once granted,
// Core executes it immediately (E12). Core writes the person into its audit trail, Morfira into
// its own.
appsRouter.post('/aufsicht/agenten-freigaben/:id/entscheiden', requireAuth, async (req, res) => {
  const id = strParam(req.params['id'] as string | string[] | undefined);
  const body = (req.body ?? {}) as { genehmigen?: unknown; argumente?: unknown };
  const genehmigen = body.genehmigen;
  if (typeof genehmigen !== 'boolean') {
    throw new AppError(400, 'BAD_REQUEST', '`genehmigen` (true/false) is missing').withMessageKey(
      'serverErrors.apps.genehmigenMissing'
    );
  }
  // Core ADR-116: approve with corrected arguments — an object, checked by Core against the tool.
  const argumente =
    body.argumente !== undefined &&
    body.argumente !== null &&
    typeof body.argumente === 'object' &&
    !Array.isArray(body.argumente)
      ? (body.argumente as Record<string, unknown>)
      : undefined;
  if (body.argumente !== undefined && argumente === undefined) {
    throw new AppError(400, 'BAD_REQUEST', '`argumente` must be an object').withMessageKey(
      'serverErrors.aufsichtAgenten.argumenteNoObject'
    );
  }
  const ergebnis = await agentenFreigabeEntscheiden(id, genehmigen, req.auth!, argumente);
  await audit({
    username: req.auth!.username,
    action: genehmigen ? 'approve' : 'reject',
    objectType: 'core_approval',
    objectId: id,
    after: {
      status: ergebnis.status,
      aktion: ergebnis.action_type,
      ueber: 'aufsicht',
      ...(argumente ? { korrigiert: true } : {}),
    },
  });
  res.json({ data: ergebnis });
});

// POST /api/apps/aufsicht/agenten-rueckfragen/:id/antworten { antwort } — answer a question of a
// Core agent (Core ADR-117, ADR 0596). The responsible person or an admin; the answer continues
// the agent's work in a follow-up run on behalf of whoever answered.
appsRouter.post('/aufsicht/agenten-rueckfragen/:id/antworten', requireAuth, async (req, res) => {
  const id = strParam(req.params['id'] as string | string[] | undefined) ?? '';
  const antwort = (req.body as { antwort?: unknown } | undefined)?.antwort;
  if (typeof antwort !== 'string' || !antwort.trim()) {
    throw new AppError(400, 'BAD_REQUEST', '`antwort` is missing').withMessageKey(
      'serverErrors.aufsichtAgenten.answerMissing'
    );
  }
  const ergebnis = await agentenRueckfrageBeantworten(id, antwort.trim().slice(0, 2000), req.auth!);
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'core_agent_question',
    objectId: id,
    after: { agent: ergebnis.agent, folgelauf: ergebnis.followup_run_id, ueber: 'aufsicht' },
  });
  res.json({ data: ergebnis });
});

// POST /api/apps/aufsicht/agenten-laeufe/:runId/abbrechen — a running Core agent that the
// person answers for or has started (ADR 0510); an admin any.
appsRouter.post('/aufsicht/agenten-laeufe/:runId/abbrechen', requireAuth, async (req, res) => {
  const runId = strParam(req.params['runId'] as string | string[] | undefined);
  await agentenLaufAbbrechen(runId, req.auth!);
  await audit({
    username: req.auth!.username,
    action: 'cancel',
    objectType: 'core_agent_run',
    objectId: runId,
    after: { ueber: 'aufsicht' },
  });
  res.json({ data: { runId, abgebrochen: true } });
});

// POST /api/apps/aufsicht/agenten/not-aus | /wieder-zulassen — stop all Core agents (and cancel all
// running ones) or allow them again. Administrators only.
appsRouter.post('/aufsicht/agenten/not-aus', requireAuth, async (req, res) => {
  const r = await agentenNotAus(false, req.auth!);
  await audit({
    username: req.auth!.username,
    action: 'emergency_stop',
    objectType: 'core_agents',
    objectId: 0,
    after: r,
  });
  res.json({ data: r });
});

appsRouter.post('/aufsicht/agenten/wieder-zulassen', requireAuth, async (req, res) => {
  const r = await agentenNotAus(true, req.auth!);
  await audit({
    username: req.auth!.username,
    action: 'resume',
    objectType: 'core_agents',
    objectId: 0,
    after: r,
  });
  res.json({ data: r });
});

// GET /api/apps/aufsicht/connector-aufrufe?tage=7&alle=1&connector=&operation=&wirkung=&ausloeser=
// — calls of connector operations (ADR 0446): by agents that the person answers for; an
// admin with `alle` additionally every writing and deleting one. Only names and numbers, never values.
appsRouter.get('/aufsicht/connector-aufrufe', requireAuth, async (req, res) => {
  const tageRaw = Number(strParam(req.query['tage'] as string | string[] | undefined));
  res.json({
    data: await aufrufeFuerAufsicht(req.auth!, {
      ...(Number.isFinite(tageRaw) && tageRaw > 0 ? { tage: tageRaw } : {}),
      alle: req.query['alle'] === '1',
      filter: filterAus(req.query as Record<string, unknown>),
    }),
  });
});

// GET /api/apps/aufsicht/zaehler — the number on the header entry (E23).
appsRouter.get('/aufsicht/zaehler', requireAuth, async (req, res) => {
  const [wartet, agentenFreigaben] = await Promise.all([
    wartetAufMich(req.auth!),
    offeneAgentenFreigaben(req.auth!),
  ]);
  res.json({ data: { offen: wartet.anzahl + agentenFreigaben } });
});

// GET|POST /api/apps/aufsicht/laeufe/:runId/ruecknahme — view or roll back the data changes of an
// agent run that the person answers for (E22); an admin any. The same rollback
// as in the user chat and in the access administration (`laufRuecknehmen`), conflicts stay.
async function aufsichtLauf(req: Request): Promise<number> {
  const runId = parseIntParam(req.params['runId']);
  if (isNaN(runId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid runId');
  if (!(await ruecknahmeErlaubt(runId, req.auth!))) {
    throw new AppError(404, 'NOT_FOUND', 'Run not found');
  }
  return runId;
}

appsRouter.get('/aufsicht/laeufe/:runId/ruecknahme', requireAuth, async (req, res) => {
  const runId = await aufsichtLauf(req);
  res.json({
    data: await laufRuecknehmen(runId, { ausfuehren: false, username: req.auth!.username }),
  });
});

appsRouter.post('/aufsicht/laeufe/:runId/ruecknahme', requireAuth, async (req, res) => {
  const runId = await aufsichtLauf(req);
  const posten = await laufRuecknehmen(runId, { ausfuehren: true, username: req.auth!.username });
  await audit({
    username: req.auth!.username,
    runId,
    action: 'restore',
    objectType: 'ai_run_data',
    objectId: runId,
    after: {
      zurueckgenommen: posten.filter(
        (p) => p.ergebnis === 'loeschen' || p.ergebnis === 'wiederherstellen'
      ).length,
      offen: posten.filter((p) => !['loeschen', 'wiederherstellen', 'bereits'].includes(p.ergebnis))
        .length,
      ueber: 'aufsicht',
    },
  });
  res.json({ data: posten });
});

// POST /api/apps/aufsicht/laeufe/:runId/zurueck { keepTitle?, confirmLoss? } — a build run as a whole
// back: the app to its checkpoint (ADR 0427, E34). Admin only; the current state is saved beforehand.
// If it costs values, the server answers with 409 and the bill (ADR 0212).
appsRouter.post('/aufsicht/laeufe/:runId/zurueck', requireAuth, async (req, res) => {
  const runId = await aufsichtLauf(req);
  const body = (req.body ?? {}) as { keepTitle?: unknown; confirmLoss?: unknown };
  const keepTitle =
    typeof body.keepTitle === 'string' && body.keepTitle.trim()
      ? body.keepTitle.trim().slice(0, 200)
      : `Vor dem Rücksprung aus „Aufsicht“ (Lauf ${runId})`;
  let erg;
  try {
    erg = await zumStandVorher(runId, req.auth!, {
      keepTitle,
      confirmLoss: body.confirmLoss === true,
    });
  } catch (err) {
    if (err instanceof SchemaLossError) throw schemaLossConflict(err);
    throw err;
  }
  await audit({
    appId: erg.appId,
    username: req.auth!.username,
    runId,
    action: 'restore',
    objectType: 'application',
    objectId: erg.appId,
    after: { ...erg, ueber: 'aufsicht' },
  });
  res.json({ data: erg });
});

// POST /api/apps/aufsicht/aufgaben/:runId/entscheiden { decision, comment? } — an approval that is
// assigned to the person by name but appears in none of their apps (S6).
appsRouter.post('/aufsicht/aufgaben/:runId/entscheiden', requireAuth, async (req, res) => {
  const runId = parseIntParam(req.params['runId']);
  if (isNaN(runId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid runId');
  const body = (req.body ?? {}) as { decision?: unknown; comment?: unknown };
  if (body.decision !== 'approved' && body.decision !== 'rejected') {
    throw new AppError(400, 'BAD_REQUEST', "decision must be 'approved' or 'rejected'");
  }
  const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, 2000) : '';
  const result = await zugewieseneFreigabeEntscheiden(runId, req.auth!, body.decision, comment);
  await audit({
    username: req.auth!.username,
    action: 'resume_workflow',
    objectType: 'workflow_run',
    objectId: runId,
    after: {
      decision: body.decision,
      status: result.status,
      ueber: 'aufsicht',
      ...(comment ? { comment } : {}),
    },
  });
  res.json({ data: result });
});

// GET /api/apps/element-types — active runtime element type manifests (G7, global).
// Deliberately registered BEFORE the '/:appId/…' routes (fixed first path segment).
appsRouter.get('/element-types', requireAuth, async (_req, res) => {
  const result = await pool.query(
    `SELECT type_key, base_type, label, category, description, default_config
     FROM app.element_type_manifest WHERE is_active = true ORDER BY type_key`
  );
  res.json({
    data: result.rows.map((row) => ({
      typeKey: row['type_key'] as string,
      baseType: row['base_type'] as string,
      label: row['label'] as string,
      category: row['category'] as string,
      description: (row['description'] as string | null) ?? undefined,
      defaultConfig: row['default_config'] as Record<string, unknown>,
    })),
  });
});

// GET /api/apps/:appId/knowledge/notes/:noteId/attachments/:filename?connector=<name>
// Pass through the attachment of a Core note — the path by which `![[bild.png]]` becomes visible.
//
// Why a detour via the server at all: the Core key must never reach a browser,
// and an `<img src>` cannot send an Authorization header. So the server fetches the bytes.
//
// Two things make this safe instead of convenient:
//   1. The path to Core is built **here**, never taken from the request — otherwise this would be an
//      open proxy to everything Core's API can do.
//   2. The **end-user identity** travels along (ADR-018). Without it Core would see only public
//      documents; with it Core decides as with any other access — a foreign private
//      attachment thus stays unreachable via this path too.
appsRouter.get(
  '/:appId/knowledge/notes/:noteId/attachments/:filename',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    const noteId = strParam(req.params['noteId']);
    const filename = strParam(req.params['filename']);
    const connectorName = strParam(req.query['connector'] as string | string[] | undefined);
    if (!noteId || !filename || !connectorName) {
      throw new AppError(400, 'BAD_REQUEST', 'noteId, filename and connector are required');
    }

    // Page permission (ADR 0331): only via a note editor of a page the user may see.
    if (!req.auth!.isAdmin) {
      await assertAnhangConnectorAufSeite(
        appId,
        connectorName,
        await sichtbareSeiten(appId, req.auth!)
      );
    }
    const connectorId = await connectorIdByName(appId, connectorName);
    const headers = endUserHeaders();

    // First list the attachments of the note: the client knows the file name from `![[…]]`, not the
    // identifier — and the resolution belongs on the server so that it checks visibility too.
    const listed = await fetchHttpConnectorJson(
      appId,
      connectorId,
      `/api/v1/notes/${encodeURIComponent(noteId)}/attachments`,
      headers
    );
    const match = (Array.isArray(listed) ? listed : []).find(
      (entry) =>
        entry !== null &&
        typeof entry === 'object' &&
        (entry as Record<string, unknown>)['filename'] === filename
    ) as Record<string, unknown> | undefined;
    if (!match) throw new AppError(404, 'NOT_FOUND', 'Attachment not found');

    const { bytes, mimeType } = await fetchHttpConnectorBytes(
      appId,
      connectorId,
      `/api/v1/notes/attachments/${encodeURIComponent(String(match['id']))}/content`,
      headers
    );
    res.setHeader('Content-Type', mimeType);
    // `private`: the response depends on the signed-in user — a shared cache must not keep it for
    // the next one (the same lesson as with audit finding S-03).
    res.setHeader('Cache-Control', 'private, max-age=300');
    res.send(bytes);
  }
);

/** Transport upper limit for a note attachment — the same as Core's `MAX_ATTACHMENT_BYTES` (25 MB). */
const MAX_NOTE_ATTACHMENT_BYTES = 25 * 1024 * 1024;

// POST /api/apps/:appId/knowledge/notes/:noteId/attachments?connector=<name>&filename=<name>
// Attach a file to a Core note (ADR 0226) — the write sibling of the path above.
//
// Raw bytes in the body, MIME in the `Content-Type`, exactly like Core's own endpoint. The same three
// rules as for reading: the Core path is built **here** (no open proxy to Core's API), the
// key stays with the connector, and the **end-user identity** travels along — Core checks the
// write permission on the note as with any save; a foreign private note stays unreachable.
// Type and size are decided by Core (a list in two places would drift apart); here only the
// transport upper limit applies, so that Express does not accept without limit.
appsRouter.post(
  '/:appId/knowledge/notes/:noteId/attachments',
  requireAuth,
  requireRole('editor'),
  raw({ type: () => true, limit: MAX_NOTE_ATTACHMENT_BYTES }),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    await assertFeatureEnabled('fileUploads'); // the same switch as every end-user upload
    const noteId = strParam(req.params['noteId']);
    const connectorName = strParam(req.query['connector'] as string | string[] | undefined);
    const filename = strParam(req.query['filename'] as string | string[] | undefined).trim();
    if (!noteId || !connectorName || !filename) {
      throw new AppError(400, 'BAD_REQUEST', 'noteId, connector and filename are required');
    }
    const bytes = req.body as Buffer;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      throw new AppError(400, 'EMPTY_UPLOAD', 'Empty upload body');
    }
    const mime = (req.headers['content-type'] ?? 'application/octet-stream').split(';')[0]!.trim();

    if (!req.auth!.isAdmin) {
      await assertAnhangConnectorAufSeite(
        appId,
        connectorName,
        await sichtbareSeiten(appId, req.auth!)
      );
    }
    const connectorId = await connectorIdByName(appId, connectorName);
    const saved = await postHttpConnectorBytes(
      appId,
      connectorId,
      `/api/v1/notes/${encodeURIComponent(noteId)}/attachments`,
      { filename },
      bytes,
      mime,
      endUserHeaders()
    );
    res.status(201).json({ data: saved });
  }
);

// GET /api/apps/:appId/images/:connectorId?path=/abc.jpg — deliver an image from a foreign service
// under our own origin (ADR 0118).
//
// Why at all: the CSP allows images only from `self`, `data:` and `blob:` (ADR 0096). A
// movie poster from `image.tmdb.org` is blocked by the browser — and opening the CSP for it would mean opening it
// again for every further service. The server fetches the bytes itself instead.
//
// Three things make this safe instead of convenient:
//   1. The **host** comes from the admin-set connector, never from the request. The client may
//      name only the path on this base — `checkImagePath` lets neither an absolute address
//      (which would let `joinUrl` replace the base) nor a `..` segment through.
//   2. **Only what is an image** is delivered. Otherwise it would be a proxy for arbitrary content;
//      SVG stays out because it can carry scripts.
//   3. Permissions: signed in, access to this app — and since ADR 0331 an `image` element of a page
//      the user may see that names exactly this connector. Before, every member fetched
//      images through every HTTP connector of the app.
appsRouter.get('/:appId/images/:connectorId', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  const connectorId = parseIntParam(req.params['connectorId']);
  if (isNaN(appId) || isNaN(connectorId)) {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or connectorId');
  }
  if (!req.auth!.isAdmin) {
    await assertBildConnectorAufSeite(appId, connectorId, await sichtbareSeiten(appId, req.auth!));
  }

  const pfad = strParam(req.query['path'] as string | string[] | undefined);
  const geprueft = checkImagePath(pfad);
  if (!geprueft.ok) throw new AppError(400, 'BAD_REQUEST', `image path: ${geprueft.grund}`);

  const { bytes, mimeType } = await fetchHttpConnectorBytes(appId, connectorId, pfad);
  if (!isImageMime(mimeType)) {
    throw new AppError(415, 'BAD_MIME', `Upstream returned ${mimeType}, expected an image`);
  }

  res.setHeader('Content-Type', mimeType);
  // `private`: the response depends on the signed-in user — a shared cache must not keep it for
  // the next one. One hour, because a poster does not change; this way the
  // browser handles the repeat without us having to store images permanently.
  res.setHeader('Cache-Control', 'private, max-age=3600');
  res.send(bytes);
});

// GET /api/apps/:appId/downloads/:connectorId?path=…&filename=… — a **file** from a
// foreign service, as a download (A2).
//
// Why at all: Core's CSV paths (`/admin/runs.csv`, `/admin/logs.csv`) require the
// admin key in the request header. An `<a href>` in the browser cannot send a header along,
// and the key must not lie there either — it is on the server side as a secret. Thus
// every export from a bundle app was impossible, although the remote end offers it.
//
// The image proxy next to it (ADR 0118) solves the same problem for images and protects itself by
// delivering **only images** — otherwise it would be a proxy for arbitrary content. That does not work
// for files; the protection here is a different one:
//
//   1. The **host** comes from the admin-set connector, never from the request — the same
//      `checkImagePath`, which lets neither absolute addresses nor `..` through.
//   2. **Always as an attachment, never rendered in the browser** (`Content-Disposition: attachment` +
//      `nosniff`). That removes the dangerous part: HTML or SVG from the remote end cannot
//      execute code in the origin of this application, because the browser does not open it at all.
//   3. The **file name is sanitized**, never written raw into the header: a name with a
//      line break would be a header injection.
//   4. Permissions: **only global admins** (ADR 0331). No element offers this path — a page
//      at most links it by hand —, so no permission follows from any page. Before, every
//      member downloaded every file behind every connector of the app, with its key.
appsRouter.get('/:appId/downloads/:connectorId', requireAuth, requireAdmin, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  const connectorId = parseIntParam(req.params['connectorId']);
  if (isNaN(appId) || isNaN(connectorId)) {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or connectorId');
  }

  const pfad = strParam(req.query['path'] as string | string[] | undefined);
  const geprueft = checkImagePath(pfad);
  if (!geprueft.ok) throw new AppError(400, 'BAD_REQUEST', `download path: ${geprueft.grund}`);

  const { bytes, mimeType } = await fetchHttpConnectorBytes(appId, connectorId, pfad);
  const name = dateinameFuerDownload(
    strParam(req.query['filename'] as string | string[] | undefined),
    pfad
  );

  // The Content-Type of the remote end is **not** adopted: as an attachment the browser does not need it,
  // and a `text/html` from there would have nothing to gain but quite something to lose.
  res.setHeader('Content-Type', 'application/octet-stream');
  res.setHeader('X-Content-Type-Options', 'nosniff');
  res.setHeader('Content-Disposition', `attachment; filename="${name}"`);
  res.setHeader('Cache-Control', 'private, no-store');
  logger.info(
    { route: 'downloads', appId, connectorId, mimeType, bytes: bytes.length },
    'download'
  );
  res.send(bytes);
});

// POST /api/apps/:appId/resources?filename=foo.pdf — end-user attachment upload (A2, file-upload
// element). Raw bytes in the body (Content-Type = its MIME); RBAC `editor` mirrors the data-write
// path (a viewer cannot capture data). Persists into application_resource and returns the public URL.
// express.raw runs only on this route → bypasses the global 1mb express.json without changing it.
appsRouter.post(
  '/:appId/resources',
  requireAuth,
  requireRole('editor'),
  raw({ type: () => true, limit: MAX_RESOURCE_BYTES }),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    await assertFeatureEnabled('fileUploads'); // instance-wide module switch for end-user uploads
    // Write mask (ADR 0332): upload via an element of a page the user may see.
    if (
      !req.auth!.isAdmin &&
      !(await tabellenDerSeiten(appId, await sichtbareSeiten(appId, req.auth!))).uploads
    ) {
      throw new AppError(403, 'FORBIDDEN', 'No page you can see offers uploading').withMessageKey(
        'serverErrors.apps.uploadNoPage'
      );
    }

    const sentMime = (req.headers['content-type'] ?? '').split(';')[0]!.trim();
    const filenameRaw = req.query['filename'];
    const filename = (Array.isArray(filenameRaw) ? filenameRaw[0] : filenameRaw) ?? 'upload';

    // A browser sends a file of unknown type as `application/octet-stream` — then
    // the extension decides (ADR 0312), otherwise an `.xml` would fail at exactly this point.
    const mime = attachmentMimeFor(sentMime, String(filename));
    if (!mime) {
      throw new AppError(400, 'BAD_MIME', `Unsupported type '${sentMime}'`);
    }
    const bytes = req.body as Buffer;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      throw new AppError(400, 'EMPTY_UPLOAD', 'Empty upload body');
    }
    if (bytes.length > MAX_RESOURCE_BYTES) {
      throw new AppError(413, 'TOO_LARGE', 'Resource exceeds the size limit');
    }

    const storedName = safeAttachmentName(mime);
    await writeResource(appId, storedName, bytes);
    const result = await pool.query<{ id: number }>(
      `INSERT INTO app.application_resource (app_id, filename, stored_name, mime_type, size_bytes, created_by, sha256)
       VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
      [
        appId,
        String(filename),
        storedName,
        mime,
        bytes.length,
        req.auth!.username,
        resourceSha256(bytes),
      ]
    );
    const id = result.rows[0]!.id;
    // Trigger seam: workflows can react to uploaded scans (document processing,
    // ADR 0033). Emitted after the COMMIT (the INSERT here is an autonomous pool.query) — a
    // subscribed workflow can load the resource directly via `resourceId` (ocr_extract/ai_vision_extract).
    emitWorkflowEvent('resource:uploaded', {
      appId,
      resourceId: id,
      filename: String(filename),
      mimeType: mime,
    });
    res
      .status(201)
      .json({ data: { id, url: resourceUrl(appId, storedName), filename: String(filename) } });
  }
);

/** Express 5 string param → normalized string (mirrors parseIntParam for non-numeric params). */
function strParam(raw: string | string[] | undefined): string {
  return Array.isArray(raw) ? (raw[0] ?? '') : (raw ?? '');
}

// POST /api/apps/:appId/parse-table?format=xlsx — translate a table file into rows (ADR 0051):
// raw bytes in the body → parser registry (csv/json/xlsx; binary formats decode base64 convention) →
// row objects for the spreadsheet element. Deliberately WITHOUT DB writing (unlike the admin
// record import) — what happens to the rows is decided by the element/the save action.
// RBAC `editor` + `fileUploads` gate like the attachment upload; raw() bypasses the 1 MB JSON limit.
appsRouter.post(
  '/:appId/parse-table',
  requireAuth,
  requireRole('editor'),
  raw({ type: () => true, limit: MAX_RESOURCE_BYTES }),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    await assertFeatureEnabled('fileUploads');

    const format = strParam(req.query['format'] as string | string[] | undefined);
    const parser = getFileParser(format);
    if (!parser) throw new AppError(400, 'BAD_REQUEST', `Unknown table format '${format}'`);

    const bytes = req.body as Buffer;
    if (!Buffer.isBuffer(bytes) || bytes.length === 0) {
      throw new AppError(400, 'EMPTY_UPLOAD', 'Empty upload body');
    }
    try {
      const text = parser.binary ? bytes.toString('base64') : bytes.toString('utf8');
      const records = await parseFile(format, text);
      res.json({ data: { rows: records.map((r) => r.data), count: records.length } });
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err);
      throw new AppError(400, 'IMPORT_FAILED', message);
    }
  }
);

// GET /api/apps/:appId/records/:collection/schema — field definitions for the record-form element
// (A1). Read-only metadata from application_record_schema; lets a form generate itself from the
// collection's typed schema (JSON-First/Schema-Driven). Empty list when no schema is defined.
appsRouter.get(
  '/:appId/records/:collection/schema',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const collection = strParam(req.params['collection']);
    if (isNaN(appId) || !collection)
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or collection');
    // Write mask (ADR 0332): field names only of the tables that a visible page shows.
    if (!req.auth!.isAdmin) {
      pruefeGezeigt(
        await tabellenDerSeiten(appId, await sichtbareSeiten(appId, req.auth!)),
        collection
      );
    }
    const schema = await loadCollectionSchema(pool, appId, collection);
    res.json({ data: schema ?? { collection, fields: [] } });
  }
);

// GET /api/apps/:appId/records/:collection/options?display=<field> — selectable records of a
// collection for a reference field: { key, label }. This is the runtime side of the `reference` type —
// the form thereby offers existing records instead of having an ID typed in.
// Read-only, RBAC like the schema endpoint; `label` falls back to the key if `display`
// is missing or the record does not carry the field.
appsRouter.get(
  '/:appId/records/:collection/options',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const collection = strParam(req.params['collection']);
    if (isNaN(appId) || !collection)
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or collection');
    const display = strParam(req.query['display'] as string | string[] | undefined).trim();
    // ADR 0166: only tables and display fields that a reference field of the app provides for — otherwise
    // `display=<any field>` read every column of every table in up to 500 rows.
    if (
      !req.auth?.isAdmin &&
      !(await referenceDisplayAllowed(
        appId,
        collection,
        display,
        await sichtbareSeiten(appId, req.auth!)
      ))
    ) {
      throw new AppError(403, 'FORBIDDEN', 'No reference field of this app offers these options');
    }
    const table = await resolveCollectionTable(pool, appId, collection, 'read');
    const rows = table
      ? await pool.query<{ record_key: string; label: string | null }>(
          `SELECT record_key, ${display ? 'data->>$1' : 'NULL'} AS label
           FROM ${recordSource(table)} r
           ORDER BY 2 NULLS LAST, record_key LIMIT $${display ? 2 : 1}`,
          display ? [display, REFERENCE_OPTION_LIMIT] : [REFERENCE_OPTION_LIMIT]
        )
      : { rows: [] as Array<{ record_key: string; label: string | null }> };
    res.json({
      data: rows.rows.map((r) => ({ key: r.record_key, label: r.label ?? r.record_key })),
    });
  }
);

// GET /api/apps/:appId/records/:collection/:recordKey/references — who points to this record?
// Basis for the delete warning (ADR 0030): **advisory**, not blocking — the record store
// enforces no referential integrity, and a cleanup deletion must remain possible.
appsRouter.get(
  '/:appId/records/:collection/:recordKey/references',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const collection = strParam(req.params['collection']);
    const recordKey = strParam(req.params['recordKey']);
    if (isNaN(appId) || !collection || !recordKey) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId, collection or recordKey');
    }
    // The information serves the delete warning (ADR 0030) — it exists where a visible page offers
    // deleting in this table (ADR 0332). It names keys of foreign tables.
    if (!req.auth!.isAdmin) {
      const angebot = await tabellenDerSeiten(appId, await sichtbareSeiten(appId, req.auth!));
      pruefeSchreiben(angebot, collection, 'loeschen');
    }
    res.json({ data: await findIncomingReferences(appId, collection, recordKey) });
  }
);

/** Does this record already exist? Decides “change” versus “create” (ADR 0332). */
async function datensatzVorhanden(
  appId: number,
  collection: string,
  recordKey: string
): Promise<boolean> {
  const table = await resolveCollectionTable(pool, appId, collection, 'read');
  if (!table) return false;
  const r = await pool.query(`SELECT 1 FROM ${table.ident} WHERE record_key = $1`, [recordKey]);
  return r.rows.length > 0;
}

// POST /api/apps/:appId/records/:collection — direct, action-less record upsert (record-form, A1).
// RBAC `editor` (mirrors the data-write path). Body { recordKey?, data }; the server validates/coerces
// against the collection schema (required/unique). Missing recordKey → insert, otherwise patch-update.
appsRouter.post(
  '/:appId/records/:collection',
  requireAuth,
  requireRole('editor'),
  validateBody(writeRecordSchema),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const collection = strParam(req.params['collection']);
    if (isNaN(appId) || !collection)
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or collection');
    const body = req.body as WriteRecordInput;
    // Write mask (ADR 0332, E4a): only what an element of a visible page offers — by kind.
    // A `recordKey` for a record that does not exist creates anew (upsert): the kind therefore
    // follows from the existing data, not from the body.
    if (!req.auth!.isAdmin) {
      const angebot = await tabellenDerSeiten(appId, await sichtbareSeiten(appId, req.auth!));
      const art =
        body.recordKey && (await datensatzVorhanden(appId, collection, body.recordKey))
          ? 'aendern'
          : 'anlegen';
      pruefeSchreiben(angebot, collection, art);
    }
    try {
      const result = await writeRecord(
        appId,
        collection,
        body.recordKey,
        body.data,
        req.auth!.username
      );
      await audit({
        appId,
        username: req.auth!.username,
        action: result.created ? 'create' : 'update',
        objectType: 'application_record',
        objectId: result.recordKey,
        after: { collection, data: body.data },
      });
      res.status(result.created ? 201 : 200).json({ data: result });
    } catch (err) {
      // The findings travel along (ADR 0266): field, translatable code and — for a selection list —
      // the allowed values. Only the English sentence left the UI at “Saving
      // failed” without saying why and what works instead.
      if (err instanceof RecordValidationError) {
        throw new AppError(400, 'VALIDATION_FAILED', err.errors.join('; '), {
          record: { issues: err.issues },
        });
      }
      throw err;
    }
  }
);

// DELETE /api/apps/:appId/records/:collection/:recordKey — delete a record (record-form, A1).
appsRouter.delete(
  '/:appId/records/:collection/:recordKey',
  requireAuth,
  requireRole('editor'),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const collection = strParam(req.params['collection']);
    const recordKey = strParam(req.params['recordKey']);
    if (isNaN(appId) || !collection || !recordKey) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId, collection or recordKey');
    }
    if (!req.auth!.isAdmin) {
      const angebot = await tabellenDerSeiten(appId, await sichtbareSeiten(appId, req.auth!));
      pruefeSchreiben(angebot, collection, 'loeschen');
    }
    let count: number;
    try {
      count = await removeRecord(appId, collection, recordKey, req.auth!.username);
    } catch (err) {
      // A reference with ON DELETE RESTRICT holds the record (O2) — a conflict, not a server error.
      // Locked or to be retained (ADR 0320) likewise; the findings travel along so that the
      // UI shows the reason (and the deadline) in the user's language.
      if (err instanceof RecordValidationError) {
        const geschuetzt = err.issues.some((i) =>
          ['locked', 'locked_record', 'retained'].includes(i.code ?? '')
        );
        throw new AppError(
          409,
          geschuetzt ? 'RECORD_PROTECTED' : 'CONFLICT',
          err.errors.join('; '),
          {
            record: { issues: err.issues },
          }
        );
      }
      throw err;
    }
    if (count === 0) throw new AppError(404, 'RECORD_NOT_FOUND', 'Record not found');
    await audit({
      appId,
      username: req.auth!.username,
      action: 'delete',
      objectType: 'application_record',
      objectId: recordKey,
      before: { collection },
    });
    res.json({ data: { deleted: count } });
  }
);

// ── Saved Views (B2): named param snapshots per use-case (viewKey) ────────────
// GET /api/apps/:appId/saved-views?viewKey=… — own + shared views for this key.
/**
 * The **parameters** of an optimization model for the runtime (ADR 0150).
 *
 * Unlike the admin route, this version returns only the parameter declaration —
 * no variables, no constraints, no objective. This is the same narrowing as with the generated
 * prompt (ADR 0149) and for the same reason: whoever fills in the form should supply values, not
 * learn how the calculation works. A user endpoint that returned the whole structure would be a
 * silent disclosure of the business logic.
 */
appsRouter.get(
  '/:appId/solver-models/:name/fields',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const name = Array.isArray(req.params['name'])
      ? (req.params['name'][0] ?? '')
      : (req.params['name'] ?? '');
    const model = await getSolverModel(appId, name);
    if (!model) throw new AppError(404, 'NOT_FOUND', `solver model '${name}' not found`);
    if (!model.is_active) {
      throw new AppError(400, 'VALIDATION_ERROR', `solver model '${name}' is inactive`);
    }
    res.json({
      data: {
        name: model.name,
        label: model.label,
        description: model.description,
        parameters: model.structure.parameters,
      },
    });
  }
);

appsRouter.get('/:appId/saved-views', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  const viewKey = typeof req.query['viewKey'] === 'string' ? req.query['viewKey'] : '';
  if (isNaN(appId) || !viewKey) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or viewKey');
  const views = await listSavedViews(appId, viewKey, req.auth!.username);
  res.json({ data: views });
});

// POST /api/apps/:appId/saved-views — save the current param state as a named view.
appsRouter.post(
  '/:appId/saved-views',
  requireAuth,
  requireAppAccess,
  validateBody(createSavedViewSchema),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    const view = await createSavedView(appId, req.body as CreateSavedViewInput, req.auth!.username);
    res.status(201).json({ data: view });
  }
);

// POST /api/apps/:appId/saved-views/:id/apply — sets the column layout of the view as one's
// own (ADR 0080). Deliberately a separate step and not a side effect of loading: loading is
// a navigation with parameters, applying a write operation in one's own stock.
appsRouter.post(
  '/:appId/saved-views/:id/apply',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const id = parseIntParam(req.params['id']);
    const body = req.body as { pageId?: number };
    const pageId = Number(body?.pageId);
    if (isNaN(appId) || isNaN(id) || !Number.isFinite(pageId)) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId, id or pageId');
    }
    const view = await getSavedView(appId, id, req.auth!.username);
    if (!view) throw new AppError(404, 'NOT_FOUND', 'View not found');
    const applied = await applyPageLayouts(appId, pageId, req.auth!.username, view.layouts);
    res.json({ data: { applied } });
  }
);

// DELETE /api/apps/:appId/saved-views/:id — delete one's own view.
appsRouter.delete('/:appId/saved-views/:id', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  const id = parseIntParam(req.params['id']);
  if (isNaN(appId) || isNaN(id)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or id');
  const removed = await deleteSavedView(appId, id, req.auth!.username);
  if (!removed) throw new AppError(404, 'NOT_FOUND', 'View not found or not owned by you');
  res.json({ data: { deleted: true } });
});

// GET /api/apps/:appId/search?q=…&collections=a,b&limit=25 — app-wide record search (B1).
appsRouter.get('/:appId/search', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  const q = typeof req.query['q'] === 'string' ? req.query['q'] : '';
  const collectionsRaw = req.query['collections'];
  const collections =
    typeof collectionsRaw === 'string' && collectionsRaw.length > 0
      ? collectionsRaw
          .split(',')
          .map((s) => s.trim())
          .filter(Boolean)
      : undefined;
  const limitRaw = Number(req.query['limit']);
  const opts: { collections?: string[]; limit?: number } = {};
  if (collections) opts.collections = collections;
  // ADR 0166: the search shows what the search elements of the app release — not every table.
  if (!req.auth?.isAdmin) {
    const allowed = await searchableCollections(appId, await sichtbareSeiten(appId, req.auth!));
    if (allowed !== 'all') {
      const wanted = collections ?? allowed;
      if (wanted.length === 0 || wanted.some((c) => !allowed.includes(c))) {
        throw new AppError(403, 'FORBIDDEN', 'No search element of this app covers these tables');
      }
      opts.collections = wanted;
    }
  }
  if (Number.isFinite(limitRaw) && limitRaw > 0) opts.limit = limitRaw;
  const hits = await searchRecords(appId, q, opts);
  res.json({ data: hits });
});

// GET /api/apps/:appId/records/:collection/:recordKey/history — change history of one record (A3).
appsRouter.get(
  '/:appId/records/:collection/:recordKey/history',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const collection = strParam(req.params['collection']);
    const recordKey = strParam(req.params['recordKey']);
    if (isNaN(appId) || !collection || !recordKey) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId, collection or recordKey');
    }
    // ADR 0166: old states only for tables whose history an element of the app shows.
    if (
      !req.auth?.isAdmin &&
      !(await historyAllowed(appId, collection, await sichtbareSeiten(appId, req.auth!)))
    ) {
      throw new AppError(403, 'FORBIDDEN', 'No history element of this app shows this table');
    }
    const entries = await getRecordHistory(appId, collection, recordKey);
    res.json({ data: entries });
  }
);

// GET /api/apps/:appId/nav — list pages for sidebar navigation
// Roles of the app (ADR 0329): app managers and global admins, never on a shared device.
appsRouter.use(
  '/:appId/rollen',
  requireAuth,
  keineGeraetSitzung,
  requireRole('admin'),
  appRollenRouter
);

// Recycle bin of the app (ADR 0612): app managers and global admins, never on a shared device.
appsRouter.use(
  '/:appId/papierkorb',
  requireAuth,
  keineGeraetSitzung,
  requireRole('admin'),
  papierkorbRouter
);

// Knowledge at the place of work (ADR 0349): notes on table, field and record of this app.
appsRouter.use(
  '/:appId/knowledge/notebook',
  requireAuth,
  requireAppAccess,
  knowledgeNotebookRouter
);
// Comments on text passages (ADR 0521): the same prefix, a router of its own — reading suffices.
appsRouter.use(
  '/:appId/knowledge/notebook',
  requireAuth,
  requireAppAccess,
  knowledgeNotebookCommentsRouter
);
appsRouter.use('/:appId/knowledge', requireAuth, requireAppAccess, knowledgeContextRouter);

appsRouter.get('/:appId/nav', requireAuth, requireAppAccess, async (req, res) => {
  const appIdRaw = req.params['appId'];
  const appId = parseInt(Array.isArray(appIdRaw) ? (appIdRaw[0] ?? '') : (appIdRaw ?? ''), 10);

  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');

  // `showInMenu === false` hides a page in the menu (reachable only via link); missing/true = visible.
  const result = await pool.query(
    `SELECT id, slug, parent_id, meta, sort_order
     FROM app.application_page
     WHERE app_id = $1 AND is_active = true
       AND COALESCE((meta->>'showInMenu')::boolean, true) = true
     ORDER BY sort_order`,
    [appId]
  );

  // A non-existent app yields zero pages — distinguish it from a real but empty app with a 404
  // (consistent with the page-load path's APP_NOT_FOUND); the extra query runs only in the empty case.
  if (result.rows.length === 0) {
    const exists = await pool.query('SELECT 1 FROM app.application WHERE id = $1', [appId]);
    if (exists.rowCount === 0) throw new AppError(404, 'APP_NOT_FOUND', `App ${appId} not found`);
  }

  // Page permission (ADR 0330): only the pages the user may see. If a parent page is no longer
  // in the menu, the subpage moves up under the next visible ancestor.
  const sicht = await sichtbareSeiten(appId, req.auth!);
  // The menu shows titles in the reader's language (`$i18n`, ADR 0026), like the page load does.
  const locale = resolveLocale(req);
  const pages = menueFuer(
    result.rows.map((row) => ({
      id: row['id'] as number,
      slug: row['slug'] as string,
      parentId: row['parent_id'] as number | null,
      meta: localizedPageMeta(row['meta'], locale),
      sortOrder: row['sort_order'] as number,
    })),
    sicht
  );

  // Whether the user may manage roles and page permissions of this app (ADR 0333) — the browser then
  // shows the “Rollen & Rechte” (roles & permissions) entry; checking happens at the roles route itself.
  const verwalten =
    !req.auth!.dev && (req.auth!.isAdmin || (await stufeIn(appId, req.auth!)) === 'admin');
  res.json({
    data: pages,
    startPage: await startseiteFuer(appId, req.auth!, sicht),
    verwalten,
    // The role as which the browser is currently viewing the app (ADR 0334) — the banner shows it.
    ansicht: req.auth!.ansicht?.rolle ?? null,
  });
});

// GET /api/apps/:appId/nav-counts — counters on the menu entry (ADR 0192). The source of each counter
// is the saved one of an element of the page; the request names nothing of it.
appsRouter.get('/:appId/nav-counts', requireAuth, requireAppAccess, async (req, res) => {
  const appIdRaw = req.params['appId'];
  const appId = parseInt(Array.isArray(appIdRaw) ? (appIdRaw[0] ?? '') : (appIdRaw ?? ''), 10);
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  const context = buildContextTree(req, { appId, appName: '' });
  // A counter hangs on no address — request parameters do not flow in.
  context.params = {};
  await applyAppVariables(context, appId);
  res.json({
    data: await computeNavCounts(
      appId,
      context,
      req.auth?.isAdmin ?? false,
      await sichtbareSeiten(appId, req.auth!)
    ),
  });
});

// POST /api/apps/:appId/pages/:pageId/resolve — re-execute SQL for affected elements (CP-3.9)
appsRouter.post(
  '/:appId/pages/:pageId/resolve',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appIdRaw = req.params['appId'];
    const pageIdRaw = req.params['pageId'];
    const appId = parseInt(Array.isArray(appIdRaw) ? (appIdRaw[0] ?? '') : (appIdRaw ?? ''), 10);
    const pageId = parseInt(
      Array.isArray(pageIdRaw) ? (pageIdRaw[0] ?? '') : (pageIdRaw ?? ''),
      10
    );

    if (isNaN(appId) || isNaN(pageId)) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or pageId');
    }

    const body = req.body as {
      elementIds?: number[];
      elements?: Record<string, ElementValue>;
      params?: Record<string, string>;
      flow?: Record<string, string>;
    };

    // Page permission first (ADR 0330): even the defaults of the input elements below read the page.
    const sicht = await sichtbareSeiten(appId, req.auth!);
    pruefeSeite(sicht, pageId);

    const context = buildContextTree(req, { appId, appName: '' });
    context.page.PAGE_ID = pageId;
    await applyAppVariables(context, appId);

    // Merge client-side element values, params and flow state into context
    if (body.elements) Object.assign(context.page.elements, body.elements);
    if (body.params) Object.assign(context.params, body.params);
    if (body.flow) Object.assign(context.flow, body.flow);
    // Fill missing values with the defaults of the input elements (ADR 0161).
    await applyPageInitialValues(context, appId, pageId, sicht);

    const isAdmin = req.auth?.isAdmin ?? false;

    // Only the requested elements (or all) — of **this** app. The lookup used to run solely via
    // the global page_id: whoever had access to any app could thereby have foreign pages
    // resolved (audit S-04).
    const elemResult = { rows: await scopedPageElements(appId, pageId, sicht, body.elementIds) };

    const collectDebug = isAdmin && req.query['debug'] === '1';
    // “Fetch fresh” (ADR 0143): bypass the cache because someone wants to see the remote end
    // — not because they switched on inspection mode.
    const bypassCache = isAdmin && req.query['fresh'] === '1';
    const resolvedData: Record<number, unknown[]> = {};
    const errors: Record<number, DataSourceError> = {};
    const truncated: Record<number, number> = {};
    const waiting: Record<number, true> = {};
    const debug: ElementDebug[] = [];

    await Promise.all(
      elemResult.rows.map(async (el) => {
        const begonnen = Date.now();
        try {
          const {
            rows,
            debug: dbg,
            truncatedAt,
            wartet,
          } = await runDataSourceQuery(
            el.data_source,
            context,
            isAdmin,
            collectDebug,
            true,
            bypassCache,
            visibleRangeFor(el, context),
            !reportsTruncation(el)
          );
          if (truncatedAt && reportsTruncation(el)) truncated[el.id] = truncatedAt;
          if (wartet) waiting[el.id] = true;
          if (rows) {
            await applyFunctionColumns(el.config, rows, appId);
            resolvedData[el.id] = rows;
          }
          // The reload path also measures (ADR 0144) — it is the more frequent one.
          void meldeLangsameQuelle({
            elementId: el.id,
            elementType: el.element_type,
            sourceType: String((el.data_source as Record<string, unknown> | null)?.['type'] ?? '—'),
            durationMs: Date.now() - begonnen,
            appId,
          });
          if (dbg) {
            debug.push({ elementId: el.id, elementType: el.element_type, ...dbg });
            // As with the page load: the debug path catches the error itself — the banner on the
            // element stays anyway (B1).
            if (dbg.error) {
              errors[el.id] = describeDataSourceFailure(
                dbg.errorKind ?? 'failed',
                dbg.error,
                isAdmin
              );
            }
          }
        } catch (err) {
          // No longer swallow into an empty list (ADR 0112) — the viewer shows the error.
          logger.warn({ err, elementId: el.id, appId }, 'resolve: data source failed');
          errors[el.id] = describeDataSourceError(err, isAdmin);
        }
      })
    );

    res.json({
      data: resolvedData,
      ...(Object.keys(errors).length > 0 ? { errors } : {}),
      // “No longer truncated” is also a message: the browser resets the notice per requested
      // element, which is why the field always travels along (ADR 0307).
      truncated,
      // Like `truncated`: always included — “no longer waiting” is also a message.
      waiting,
      ...(collectDebug ? { debug } : {}),
    });
  }
);

// POST /api/apps/:appId/pages/:pageId/elements/:elementId/page — server-side paging for a table
// element (T6): wraps the element's local SQL data source into a LIMIT/OFFSET slice + total count,
// with sort/filter pushed down on whitelisted columns. Bound params only; local SQL sources only.
appsRouter.post(
  '/:appId/pages/:pageId/elements/:elementId/page',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appIdRaw = req.params['appId'];
    const pageIdRaw = req.params['pageId'];
    const elementIdRaw = req.params['elementId'];
    const appId = parseInt(Array.isArray(appIdRaw) ? (appIdRaw[0] ?? '') : (appIdRaw ?? ''), 10);
    const pageId = parseInt(
      Array.isArray(pageIdRaw) ? (pageIdRaw[0] ?? '') : (pageIdRaw ?? ''),
      10
    );
    const elementId = parseInt(
      Array.isArray(elementIdRaw) ? (elementIdRaw[0] ?? '') : (elementIdRaw ?? ''),
      10
    );
    if (isNaN(appId) || isNaN(pageId) || isNaN(elementId)) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId, pageId or elementId');
    }

    const body = req.body as {
      pageIndex?: number;
      pageSize?: number;
      sort?: { field?: string; dir?: string };
      filters?: { field?: string; value?: string }[];
      /** Footer aggregates that should run over the filtered total (not over the page). */
      aggregates?: { field?: string; kind?: string }[];
      params?: Record<string, string>;
      elements?: Record<string, ElementValue>;
      flow?: Record<string, string>;
    };

    const context = buildContextTree(req, { appId, appName: '' });
    context.page.PAGE_ID = pageId;
    await applyAppVariables(context, appId);
    if (body.elements) Object.assign(context.page.elements, body.elements);
    if (body.params) Object.assign(context.params, body.params);
    if (body.flow) Object.assign(context.flow, body.flow);
    // Fill missing values with the defaults of the input elements (ADR 0161).
    const sicht = await sichtbareSeiten(appId, req.auth!);
    await applyPageInitialValues(context, appId, pageId, sicht);

    // The same class as S-04: two global identifiers without an app reference (audit S-05).
    const element = await scopedElement(appId, pageId, sicht, elementId);

    // Whitelist sort/filter fields to the element's configured column fields (injection guard).
    const columns = (element.config?.['columns'] ?? []) as { field?: unknown }[];
    const allowedFields = Array.isArray(columns)
      ? columns.map((c) => c?.field).filter((f): f is string => typeof f === 'string')
      : [];

    const pageSize = Math.min(500, Math.max(1, Math.floor(Number(body.pageSize) || 25)));
    const pageIndex = Math.max(0, Math.floor(Number(body.pageIndex) || 0));

    const sort: ServerSort | undefined =
      typeof body.sort?.field === 'string' && (body.sort.dir === 'asc' || body.sort.dir === 'desc')
        ? { field: body.sort.field, dir: body.sort.dir }
        : undefined;
    const filters = parseServerFilters(body.filters);
    // The kind is one of the five metric kinds (ADR 0623); the whitelist against the columns is
    // done by the SQL builder.
    const aggregates: ServerAggregate[] = Array.isArray(body.aggregates)
      ? body.aggregates
          .filter(
            (a): a is { field: string; kind: ServerAggregate['kind'] } =>
              typeof a?.field === 'string' && isAggregateKind(a?.kind)
          )
          .map((a) => ({ field: a.field, kind: a.kind }))
      : [];

    const isAdmin = req.auth?.isAdmin ?? false;
    // B3: `api` sources page via the REST counterpart (limit/offset as query, total from the response);
    // SQL/`external` stay with the LIMIT/OFFSET wrapper. Sort/filter are pushed down only on the
    // SQL path — for `api` the respective API decides on sorting/filtering.
    //
    // `record` was added as a third branch (ADR 0078): it previously fell through and answered with a
    // 400 — of all things the data source holding imported Excel stocks thus had
    // no scaling read path.
    const dsType = (element.data_source as Record<string, unknown> | null)?.['type'];
    const result =
      dsType === 'api'
        ? await mitGegenstelleFuerAdmins(
            runPagedApiQuery(element.data_source, context, isAdmin, {
              limit: pageSize,
              offset: pageIndex * pageSize,
            }),
            isAdmin
          )
        : dsType === 'record'
          ? await runPagedRecordQuery(element.data_source, context, isAdmin, appId, {
              allowedFields,
              limit: pageSize,
              offset: pageIndex * pageSize,
              ...(sort ? { sort } : {}),
              filters,
              aggregates,
            })
          : await runPagedDataSourceQuery(element.data_source, context, isAdmin, {
              allowedFields,
              limit: pageSize,
              offset: pageIndex * pageSize,
              ...(sort ? { sort } : {}),
              filters,
              aggregates,
            });
    if (!result) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        'Server-side paging requires a local SQL, api or record data source on the element'
      );
    }

    // The server-side fetched page also gets its function columns — otherwise the column
    // would be there on first load and empty from the first scroll on.
    await applyFunctionColumns(element.config, result.rows, appId);

    res.json({ data: result });
  }
);

/**
 * An error of the `api` source carries a neutral message, the text of the remote end is in the parts
 * (ADR 0443) — viewers get the neutral one, admins the one with the remote end appended (like
 * `describeDataSourceError` on loading).
 */
async function mitGegenstelleFuerAdmins<T>(lauf: Promise<T>, isAdmin: boolean): Promise<T> {
  try {
    return await lauf;
  } catch (err) {
    // Timeout and network error are a failure state of the remote end, not a server error
    // (acceptance A-M1: before, 500 “Internal server error” including a stack in the log after 20 s).
    // Only an outage of the remote end (time, network) is reinterpreted; an error in our own code stays
    // a 500 and lands in the error buffer (second round, reviewer N5).
    const ausfall = err instanceof AppError ? null : gegenstellenAusfall(err);
    if (ausfall) {
      // A log line without a stack — kind and message suffice for an outage of the remote end (A-M1).
      logger.warn(
        { ausfall, fehler: err instanceof Error ? `${err.name}: ${err.message}` : String(err) },
        'page: data source failed'
      );
      const zeit = ausfall === 'timeout';
      throw new AppError(
        zeit ? 504 : 502,
        'DATA_SOURCE_ERROR',
        zeit
          ? 'the service did not answer in time'
          : isAdmin && err instanceof Error
            ? err.message
            : 'the service could not be reached',
        { kind: zeit ? 'timeout' : 'failed' }
      );
    }
    if (!(err instanceof AppError)) throw err;
    const info = schrittFehlerInfo(err);
    if (!isAdmin || !info?.gegenstelle) throw err;
    throw new AppError(err.statusCode, err.code, fehlerFuer(err.message, info, true).error ?? '');
  }
}

/** Header filters from the request body: only pairs of field and non-empty text. */
function parseServerFilters(raw: unknown): ServerFilter[] {
  if (!Array.isArray(raw)) return [];
  return (raw as { field?: unknown; value?: unknown }[])
    .filter(
      (f): f is { field: string; value: string } =>
        typeof f?.field === 'string' && typeof f?.value === 'string' && f.value !== ''
    )
    .map((f) => ({ field: f.field, value: f.value }));
}

// POST /api/apps/:appId/pages/:pageId/elements/:elementId/filter-values — value pool of the
// `select` filters of a server-side loaded table (S3). A route of its own instead of part of `/page`:
// the values depend on the element and the context, **not** on page or sorting — as part of the
// page response they would be fetched again on every scroll. Active filters are sent by the client only
// for dependent filters (ADR 0260); then per field the pool under the **other** filters applies.
appsRouter.post(
  '/:appId/pages/:pageId/elements/:elementId/filter-values',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appIdRaw = req.params['appId'];
    const pageIdRaw = req.params['pageId'];
    const elementIdRaw = req.params['elementId'];
    const appId = parseInt(Array.isArray(appIdRaw) ? (appIdRaw[0] ?? '') : (appIdRaw ?? ''), 10);
    const pageId = parseInt(
      Array.isArray(pageIdRaw) ? (pageIdRaw[0] ?? '') : (pageIdRaw ?? ''),
      10
    );
    const elementId = parseInt(
      Array.isArray(elementIdRaw) ? (elementIdRaw[0] ?? '') : (elementIdRaw ?? ''),
      10
    );
    if (isNaN(appId) || isNaN(pageId) || isNaN(elementId)) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId, pageId or elementId');
    }

    const body = req.body as {
      fields?: string[];
      /** Set header filters — only for dependent filters (ADR 0260). */
      filters?: { field?: string; value?: string }[];
      params?: Record<string, string>;
      elements?: Record<string, ElementValue>;
      flow?: Record<string, string>;
    };

    const context = buildContextTree(req, { appId, appName: '' });
    context.page.PAGE_ID = pageId;
    await applyAppVariables(context, appId);
    if (body.elements) Object.assign(context.page.elements, body.elements);
    if (body.params) Object.assign(context.params, body.params);
    if (body.flow) Object.assign(context.flow, body.flow);
    // Fill missing values with the defaults of the input elements (ADR 0161).
    const sicht = await sichtbareSeiten(appId, req.auth!);
    await applyPageInitialValues(context, appId, pageId, sicht);

    const element = await scopedElement(appId, pageId, sicht, elementId);
    const columns = (element.config?.['columns'] ?? []) as { field?: unknown }[];
    const allowedFields = Array.isArray(columns)
      ? columns.map((c) => c?.field).filter((f): f is string => typeof f === 'string')
      : [];

    const fields = Array.isArray(body.fields)
      ? body.fields.filter((f): f is string => typeof f === 'string').slice(0, MAX_FILTER_FIELDS)
      : [];

    const isAdminHere = req.auth?.isAdmin ?? false;
    // The SQL builder checks the fields against the same column whitelist as when scrolling.
    const valueOpts = {
      fields,
      allowedFields,
      limit: MAX_FILTER_VALUES,
      filters: parseServerFilters(body.filters),
    };
    const dsTypeHere = (element.data_source as Record<string, unknown> | null)?.['type'];
    const values =
      dsTypeHere === 'record'
        ? await runRecordDistinctValues(element.data_source, context, isAdminHere, appId, valueOpts)
        : await runDistinctValuesQuery(element.data_source, context, isAdminHere, valueOpts);
    if (!values) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        'Server-side filter values require a local SQL or record data source on the element'
      );
    }

    res.json({ data: { values } });
  }
);

// POST /api/apps/:appId/pages/:pageId/elements/:elementId/field-options — selection values of a
// form field from an **own** data source (A7).
//
// Why a route and not the path via a second element: `optionsSource.ref` reads the
// rows of another element — and that must be **rendered** for this. In an
// administration form that would mean placing the model list on the agent page just so that a
// selection field can read it. There is no invisible data element, a window renders its
// children only when open, and a `dropdown` publishes its value, not its rows.
//
// **The source comes from the stored configuration, never from the request.** A route that
// accepts an arbitrary data source from the client would be an open SQL/HTTP access with the
// permissions of the server; the client names only *which field* it means. `runDataSourceQuery`
// additionally enforces read-only (rule 21a).
appsRouter.post(
  '/:appId/pages/:pageId/elements/:elementId/field-options',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const einzeln = (v: unknown) => (Array.isArray(v) ? (v[0] ?? '') : ((v as string) ?? ''));
    const appId = parseInt(einzeln(req.params['appId']), 10);
    const pageId = parseInt(einzeln(req.params['pageId']), 10);
    const elementId = parseInt(einzeln(req.params['elementId']), 10);
    if (isNaN(appId) || isNaN(pageId) || isNaN(elementId)) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId, pageId or elementId');
    }

    const body = req.body as {
      field?: string;
      params?: Record<string, string>;
      elements?: Record<string, ElementValue>;
      flow?: Record<string, string>;
    };
    const feldName = typeof body.field === 'string' ? body.field : '';
    if (!feldName) throw new AppError(400, 'BAD_REQUEST', 'field is required');

    const context = buildContextTree(req, { appId, appName: '' });
    context.page.PAGE_ID = pageId;
    await applyAppVariables(context, appId);
    if (body.elements) Object.assign(context.page.elements, body.elements);
    if (body.params) Object.assign(context.params, body.params);
    if (body.flow) Object.assign(context.flow, body.flow);
    // The source may refer to input fields of the same page (dependent selection).
    const sicht = await sichtbareSeiten(appId, req.auth!);
    await applyPageInitialValues(context, appId, pageId, sicht);

    const element = await scopedElement(appId, pageId, sicht, elementId);
    const felder = (element.config?.['fields'] ?? []) as Record<string, unknown>[];
    const feld = Array.isArray(felder) ? felder.find((f) => f?.['name'] === feldName) : undefined;
    const quelle = (feld?.['optionsSource'] ?? null) as Record<string, unknown> | null;
    const source = (quelle?.['source'] ?? null) as Record<string, unknown> | null;
    if (!source) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        `Field '${feldName}' has no optionsSource.source on this element`
      );
    }

    const { rows } = await runDataSourceQuery(source, context, req.auth?.isAdmin ?? false);
    const valueField = String(quelle?.['valueField'] ?? '');
    const labelField = quelle?.['labelField'] ? String(quelle['labelField']) : '';
    const gesehen = new Set<string>();
    const options: { value: string; label: string }[] = [];
    for (const row of rows ?? []) {
      if (!row || typeof row !== 'object') continue;
      const rec = row as Record<string, unknown>;
      const roh = rec[valueField];
      if (roh === null || roh === undefined) continue;
      const value = String(roh);
      if (gesehen.has(value)) continue;
      gesehen.add(value);
      const beschriftung = labelField ? rec[labelField] : undefined;
      options.push({
        value,
        label: beschriftung === null || beschriftung === undefined ? value : String(beschriftung),
      });
      // A selection list is for selecting; beyond that it is no longer usable.
      if (options.length >= MAX_FIELD_OPTIONS) break;
    }

    res.json({ data: { options, truncated: options.length >= MAX_FIELD_OPTIONS } });
  }
);

// POST /api/apps/:appId/export/xlsx — spreadsheet from the **displayed** rows (E4).
//
// The client sends columns and rows along instead of making the server reload them: what is to be exported
// is what the user sees — filtered, sorted, in their column selection. The browser writes CSV and JSON
// itself; for XLSX the library lives in the backend (ExcelJS, like the
// `excel_export` step) and should not go into the frontend bundle a second time.
appsRouter.post('/:appId/export/xlsx', requireAuth, requireAppAccess, async (req, res) => {
  const body = req.body as {
    columns?: XlsxColumn[];
    rows?: Record<string, unknown>[];
    sheetName?: string;
    filename?: string;
  };
  if (!Array.isArray(body.columns) || !Array.isArray(body.rows)) {
    throw new AppError(400, 'BAD_REQUEST', 'columns and rows are required');
  }

  let buffer: Buffer;
  try {
    buffer = await buildXlsx(body.columns, body.rows, body.sheetName ?? 'Export');
  } catch (err) {
    if (err instanceof ExportTooLargeError) throw new AppError(400, 'BAD_REQUEST', err.message);
    throw err;
  }

  // The file name comes from the configuration and ends up in a header: everything except harmless
  // characters is dropped, otherwise the header could be split via a line break.
  const safeName = (body.filename ?? 'export').replace(/[^\w.-]+/g, '_').slice(0, 100);
  res.setHeader(
    'Content-Type',
    'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet'
  );
  res.setHeader('Content-Disposition', `attachment; filename="${safeName}.xlsx"`);
  res.send(buffer);
});

// ── Personal element layout (ADR 0075) ───────────────────────────────────────
// GET/PUT/DELETE /api/apps/:appId/pages/:pageId/elements/:elementId/layout
//
// The state belongs to **the signed-in user** — the username comes from authentication,
// never from the request. A layout is harmless, but it is still the working state of a
// particular person; making it addressable via a body parameter would be an unnecessary door.
// `scopedElement` keeps the same app boundary as the other element routes (audit S-04).

appsRouter.get(
  '/:appId/pages/:pageId/elements/:elementId/layout',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const { appId, pageId, elementId } = elementRouteIds(req);
    await scopedElement(appId, pageId, await sichtbareSeiten(appId, req.auth!), elementId);
    const state = await loadElementLayout(elementId, req.auth!.username);
    res.json({ data: { state } });
  }
);

appsRouter.put(
  '/:appId/pages/:pageId/elements/:elementId/layout',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const { appId, pageId, elementId } = elementRouteIds(req);
    await scopedElement(appId, pageId, await sichtbareSeiten(appId, req.auth!), elementId);
    const body = req.body as { state?: unknown; merge?: unknown };
    if (typeof body.state !== 'object' || body.state === null || Array.isArray(body.state)) {
      throw new AppError(400, 'BAD_REQUEST', 'state must be an object');
    }
    if (body.merge !== undefined && typeof body.merge !== 'boolean') {
      throw new AppError(400, 'BAD_REQUEST', 'merge must be a boolean');
    }
    try {
      // `merge: true` introduces the keys sent along without touching the others (ADR 0535);
      // without it, the replacement from ADR 0075 remains.
      await (body.merge === true ? mergeElementLayout : saveElementLayout)(
        appId,
        elementId,
        req.auth!.username,
        body.state as Record<string, unknown>
      );
    } catch (err) {
      if (err instanceof LayoutTooLargeError) {
        throw new AppError(400, 'BAD_REQUEST', err.message);
      }
      throw err;
    }
    res.status(204).end();
  }
);

appsRouter.delete(
  '/:appId/pages/:pageId/elements/:elementId/layout',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const { appId, pageId, elementId } = elementRouteIds(req);
    await scopedElement(appId, pageId, await sichtbareSeiten(appId, req.auth!), elementId);
    await clearElementLayout(elementId, req.auth!.username);
    res.status(204).end();
  }
);

// GET /api/apps/:appId/pages/:pageId/elements/:elementId/stream — SSE proxy for an `sse` data source
// (B6): builds the upstream request via the element's connector/endpoint (secret resolved server-side),
// SSRF-guards it, opens the upstream event-stream and forwards each frame to the client. Auth stays
// Bearer (fetch-based reader on the client). Client disconnect aborts the upstream.
appsRouter.get(
  '/:appId/pages/:pageId/elements/:elementId/stream',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const pageId = parseIntParam(req.params['pageId']);
    const elementId = parseIntParam(req.params['elementId']);
    if (isNaN(appId) || isNaN(pageId) || isNaN(elementId)) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId, pageId or elementId');
    }

    const dataSource = (
      await scopedElement(appId, pageId, await sichtbareSeiten(appId, req.auth!), elementId)
    ).data_source;
    if (!dataSource || dataSource['type'] !== 'sse') {
      throw new AppError(400, 'BAD_REQUEST', 'Element has no sse data source');
    }

    const context = buildContextTree(req, { appId, appName: '' });
    context.page.PAGE_ID = pageId;
    await applyAppVariables(context, appId);
    const sicht = await sichtbareSeiten(appId, req.auth!);
    await applyPageInitialValues(context, appId, pageId, sicht);
    const built = await buildApiRequest(dataSource, context, req.auth?.isAdmin ?? false);
    if (built === null) throw new AppError(400, 'BAD_REQUEST', 'sse data source has no endpoint');
    await assertPublicHttpUrl(built.url, { allowHosts: built.allowHosts });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const controller = new AbortController();
    req.on('close', () => controller.abort());
    try {
      // Via the one fetch path (ADR 0170): a redirect runs through the guard again,
      // and the source's credentials do not travel to a foreign origin. No time limit —
      // an event stream lives as long as the client's connection.
      // A 401 with a fetched token (OAuth2): retry once with a fresh one (ADR 0435).
      const { response: upstream } = await sendWithAuthRenewal(
        built,
        async (headers) => {
          const r = await guardedFetch(
            built.url,
            {
              method: 'GET',
              headers: { ...headers, Accept: 'text/event-stream' },
              signal: controller.signal,
            },
            { kind: 'public', allowHosts: built.allowHosts }
          );
          return { ...r, status: r.response.status };
        },
        async (r) => {
          await r.response.body?.cancel();
        }
      );
      if (!upstream.ok || !upstream.body) {
        res.write(`data: ${JSON.stringify({ error: `upstream ${upstream.status}` })}\n\n`);
        res.end();
        return;
      }
      const reader = upstream.body.getReader();
      // Forward raw upstream frames verbatim (they are already SSE-formatted `data: …\n\n`).
      const decoder = new TextDecoder();
      while (!controller.signal.aborted) {
        const { value, done } = await reader.read();
        if (done) break;
        res.write(decoder.decode(value, { stream: true }));
      }
    } catch (errRoh) {
      if (!controller.signal.aborted) {
        // Like the `api` source (ADR 0112): non-admins get the kind, not the plain text — which
        // would name host and message of the authorization server on a failed OAuth2 token fetch.
        // And the plain text for admins carries no secrets of the request (ADR 0437).
        const err = built.secrets.redactError(errRoh);
        const sicht = describeDataSourceError(err, req.auth?.isAdmin ?? false);
        res.write(`data: ${JSON.stringify({ error: sicht.detail ?? sicht.kind })}\n\n`);
      }
    } finally {
      res.end();
    }
  }
);

// POST /api/apps/:appId/actions/:actionId/run — execute an action (Phase 8)
appsRouter.post(
  '/:appId/actions/:actionId/run',
  requireAuth,
  requireRole('editor'), // running an action mutates data — viewers may not
  validateBody(runActionInputSchema),
  async (req, res) => {
    const appIdRaw = req.params['appId'];
    const actionIdRaw = req.params['actionId'];
    const appId = parseInt(Array.isArray(appIdRaw) ? (appIdRaw[0] ?? '') : (appIdRaw ?? ''), 10);
    const actionId = parseInt(
      Array.isArray(actionIdRaw) ? (actionIdRaw[0] ?? '') : (actionIdRaw ?? ''),
      10
    );

    if (isNaN(appId) || isNaN(actionId)) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or actionId');
    }

    // B7: the route floors at `editor`; an action's own `config.minRole` can raise that
    // (e.g. `admin` for destructive operations). Enforced at the boundary, before any run.
    await assertActionRunnable(appId, actionId, req.auth!);
    // ADR 0253: the button is the permission — whoever is not admin triggers only what a page
    // of this app offers; and the action's parameter contract applies to every caller.
    await assertAktionAufSeite(appId, actionId, req.auth!);
    const body = req.body as RunActionInput;
    await assertVertragErfuellt(appId, actionId, body.params ?? {});

    const context = buildContextTree(req, { appId, appName: '' });
    await applyAppVariables(context, appId);
    if (body.pageId) context.page.PAGE_ID = body.pageId;
    if (body.elements) Object.assign(context.page.elements, body.elements);
    if (body.params) Object.assign(context.params, body.params);
    if (body.flow) Object.assign(context.flow, body.flow);

    // Dry-run (R4): side-effect steps describe their effect, the run rolls back. Opt-in via ?dryRun=1.
    const dryRun = req.query['dryRun'] === '1';

    const result = await runAction(appId, actionId, {
      context,
      isAdmin: req.auth?.isAdmin ?? false,
      username: req.auth!.username,
      input: body,
      dryRun,
    });

    res.json({ data: result });
  }
);

// POST /api/apps/:appId/access-requests — request access to an app (R6). Authenticated but NOT
// access-gated: the whole point is that the user does not have access yet. Admins resolve it
// (admin.ts). Upsert-on-pending so a user can't spam duplicate open requests.
appsRouter.post(
  '/:appId/access-requests',
  requireAuth,
  validateBody(createAccessRequestSchema),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    // A role does not open the Core administration (ADR 0452) — a request for it would lead nowhere,
    // even one by an instance admin (they have access without a role; ADR 0453 closes this remainder).
    const sperre = await nurInstanzAdminsSperre(appId);
    if (sperre) throw sperre;
    const { requestedRole, message } = req.body as CreateAccessRequestInput;
    const username = req.auth!.username;

    const result = await pool.query<{ id: number }>(
      `INSERT INTO app.application_access_request (app_id, username, requested_role, message)
       VALUES ($1, $2, $3, $4)
       ON CONFLICT (app_id, username) WHERE status = 'pending'
       DO UPDATE SET requested_role = EXCLUDED.requested_role, message = EXCLUDED.message, created_at = NOW()
       RETURNING id`,
      [appId, username, requestedRole, message ?? null]
    );
    res.status(201).json({ data: { id: result.rows[0]!.id, status: 'pending' } });
  }
);

// GET /api/apps/:appId/schema — list tables/columns of the local pool or an external connector.
// RBAC: editor — feeds the SQL-builder + textual autocomplete in the page viewer and admin.
appsRouter.get('/:appId/schema', requireAuth, requireRole('editor'), async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');

  const connectorRaw = req.query['connectorId'];
  const connectorId =
    typeof connectorRaw === 'string' && connectorRaw ? parseInt(connectorRaw, 10) : undefined;
  if (connectorId !== undefined && isNaN(connectorId)) {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid connectorId');
  }
  // ADR 0204: the catalog of the platform database (`app.*`, `core.*`) is the same information as the
  // admin DB console — whoever may not query locally (`/query` below, audit S-15) does not get it
  // as a list either. The frontend then falls back to an empty completion.
  if (connectorId === undefined && !(req.auth?.isAdmin ?? false)) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'The platform database catalog is restricted to administrators'
    ).withMessageKey('serverErrors.apps.platformCatalogAdminOnly');
  }
  // ADR 0279: a non-admin sees the catalog of a connector only via the SQL element that
  // offers it — the same boundary as `/query`, otherwise the table list would lie open.
  if (connectorId !== undefined && !(req.auth?.isAdmin ?? false)) {
    const num = (v: unknown) => (typeof v === 'string' && v ? parseInt(v, 10) : undefined);
    await assertConnectorViaSqlElement(
      appId,
      connectorId,
      num(req.query['pageId']),
      num(req.query['elementId']),
      await sichtbareSeiten(appId, req.auth!)
    );
  }

  const schema = await introspectSchema(appId, connectorId);
  res.json({ data: schema });
});

// POST /api/apps/:appId/query — run an ad-hoc, read-only SQL query (SQL-editor/builder elements).
// RBAC: editor; without a connector only global admin, with a connector only via the SQL element that
// offers it (`pageId` + `elementId`, ADR 0279). Read-only enforced via assertReadOnly.
appsRouter.post('/:appId/query', requireAuth, requireRole('editor'), async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');

  const body = req.body as {
    query?: string;
    connectionId?: number;
    pageId?: number;
    elementId?: number;
    params?: Record<string, string>;
    elements?: Record<string, ElementValue>;
    flow?: Record<string, string>;
    limit?: number;
  };

  if (!body.query || !body.query.trim()) {
    throw new AppError(400, 'BAD_REQUEST', 'query is required');
  }

  const context = buildContextTree(req, { appId, appName: '' });
  await applyAppVariables(context, appId);
  if (body.pageId) context.page.PAGE_ID = body.pageId;
  if (body.elements) Object.assign(context.page.elements, body.elements);
  if (body.params) Object.assign(context.params, body.params);
  if (body.flow) Object.assign(context.flow, body.flow);

  const isAdmin = req.auth?.isAdmin ?? false;
  // Audit S-15: without `connectionId` the query runs against the **own** `app` schema — thus across
  // records of all apps, role assignments, the audit log and the secret ciphertexts. That is exactly the
  // capability of the admin DB console (ADR 0036), which is deliberately admin-only there; via this path
  // it stood open to every editor. Connector queries run for non-admins only via the
  // SQL element that offers the connector (ADR 0279) — the connector is enforced read-only, but
  // a free SQL without a page would bypass every boundary that a page draws.
  if (!body.connectionId && !isAdmin) {
    throw new AppError(
      403,
      'FORBIDDEN',
      'Ad-hoc SQL against the platform database is restricted to administrators — for app data use the record source or a connector'
    ).withMessageKey('serverErrors.apps.platformSqlAdminOnly');
  }
  if (body.connectionId && !isAdmin) {
    await assertConnectorViaSqlElement(
      appId,
      body.connectionId,
      body.pageId,
      body.elementId,
      await sichtbareSeiten(appId, req.auth!)
    );
  }

  const dataSource: Record<string, unknown> = { type: 'sql', query: body.query };
  if (body.connectionId) dataSource['connectionId'] = body.connectionId;

  const { rows } = await runDataSourceQuery(dataSource, context, isAdmin, false, true);
  const allRows = (rows ?? []) as Record<string, unknown>[];

  const limit = Math.min(Math.max(body.limit ?? 200, 1), 1000);
  const capped = allRows.slice(0, limit);
  const columns = capped.length > 0 ? Object.keys(capped[0] as Record<string, unknown>) : [];

  res.json({
    data: { columns, rows: capped, rowCount: allRows.length, truncated: allRows.length > limit },
  });
});

// POST /api/apps/:appId/reports/preview-data — resolve a report template's table data for the editor
// live preview. RBAC: globaler Admin (ADR 0167). Returns the data map + context so the browser
// renders the PDF locally via the shared @morfira/report-renderer.
appsRouter.post(
  '/:appId/reports/preview-data',
  requireAuth,
  // ADR 0167: the preview runs the data sources from the **request body** — local SQL
  // included, against the whole platform database. With `editor` of any app this was an
  // open SQL access (S-15 at a third entry point). It is called only by the report builder,
  // and that belongs to the administration: the same boundary as there.
  requireAdmin,
  validateBody(reportPreviewInputSchema),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');

    const { config, vars } = req.body as ReportPreviewInput;
    const context = buildContextTree(req, { appId, appName: '' });
    await applyAppVariables(context, appId);
    if (vars) context.vars = vars;

    const data = await resolveReportData(config, context, vars ?? {});
    res.json({ data: { data, context } });
  }
);

// POST /api/apps/:appId/reports/:reportId/render — render a saved report template to a PDF artifact
// for the `pdf-preview` page element. RBAC: viewer (read-only data sources). Page params/elements/
// flow flow into the context so the PDF reacts to user selection (same pass-through as /resolve).
appsRouter.post(
  '/:appId/reports/:reportId/render',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const reportId = parseIntParam(req.params['reportId']);
    if (isNaN(appId) || isNaN(reportId)) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or reportId');
    }

    // Page permission (ADR 0331): a report is rendered by whoever sees a page that shows it
    // (`pdf-preview`). Before, every report of the app for every member, with parameters from the client.
    if (!req.auth!.isAdmin) {
      await assertBerichtAufSeite(appId, reportId, await sichtbareSeiten(appId, req.auth!));
    }

    const body = req.body as {
      params?: Record<string, string>;
      elements?: Record<string, ElementValue>;
      flow?: Record<string, string>;
    };
    const context = buildContextTree(req, { appId, appName: '' });
    await applyAppVariables(context, appId);
    if (body.elements) Object.assign(context.page.elements, body.elements);
    if (body.params) Object.assign(context.params, body.params);
    if (body.flow) Object.assign(context.flow, body.flow);

    const artifact = await renderReport({ appId, reportId, context });
    res.json({ data: { artifact } });
  }
);

// GET /api/apps/:appId/workflow-runs — list recent workflow runs for the `workflow-status` element.
// RBAC: viewer (monitoring, read-only). Workflows are global; app access gates visibility.
appsRouter.get('/:appId/workflow-runs', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');

  const workflowRaw = req.query['workflowId'];
  const workflowId =
    typeof workflowRaw === 'string' && workflowRaw ? parseInt(workflowRaw, 10) : undefined;
  const statusRaw = req.query['status'];
  const status = typeof statusRaw === 'string' && statusRaw ? statusRaw : undefined;
  const limitRaw = req.query['limit'];
  const limit = Math.min(
    Math.max(typeof limitRaw === 'string' ? parseInt(limitRaw, 10) || 5 : 5, 1),
    50
  );
  const withSteps = req.query['withSteps'] === '1';

  const conditions: string[] = [];
  const args: unknown[] = [];
  // Audit S-12: the `:appId` was read so far and never used — the list showed **all** runs
  // of the instance. A non-administrator now sees only the workflows that this app includes.
  if (!req.auth?.isAdmin) {
    const allowed = await appWorkflowIds(appId, await sichtbareSeiten(appId, req.auth!));
    if (allowed.length === 0) {
      res.json({ data: [] });
      return;
    }
    args.push(allowed);
    conditions.push(`r.workflow_id = ANY($${args.length}::int[])`);
  }
  if (workflowId !== undefined && !isNaN(workflowId)) {
    args.push(workflowId);
    conditions.push(`r.workflow_id = $${args.length}`);
  }
  if (status) {
    args.push(status);
    conditions.push(`r.status = $${args.length}`);
  }
  args.push(limit);
  const where = conditions.length ? `WHERE ${conditions.join(' AND ')}` : '';

  const { rows } = await pool.query(
    `SELECT r.id, r.workflow_id, w.name AS workflow_name, r.status, r.started_by,
            r.error, r.error_info, r.started_at, r.finished_at
     FROM app.workflow_run r
     JOIN app.workflow w ON w.id = r.workflow_id
     ${where}
     ORDER BY r.started_at DESC
     LIMIT $${args.length}`,
    args
  );

  const runs = rows.map((row) => ({
    id: row['id'] as number,
    workflowId: row['workflow_id'] as number,
    workflowName: row['workflow_name'] as string,
    status: row['status'] as string,
    startedBy: row['started_by'] as string | null,
    // The message of the remote end only for admins — by the stored field, not by the text (ADR 0440).
    ...fehlerFuer(
      row['error'] as string | null,
      row['error_info'] as SchrittFehlerInfo | null,
      req.auth!.isAdmin
    ),
    startedAt: (row['started_at'] as Date).toISOString(),
    finishedAt: row['finished_at'] ? (row['finished_at'] as Date).toISOString() : null,
  }));

  if (withSteps && runs.length > 0) {
    const stepRes = await pool.query(
      `SELECT run_id, step_index, step_type, status, error, error_info
       FROM app.workflow_run_step
       WHERE run_id = ANY($1::int[])
       ORDER BY run_id, step_index`,
      [runs.map((r) => r.id)]
    );
    const byRun = new Map<number, unknown[]>();
    for (const s of stepRes.rows) {
      const list = byRun.get(s['run_id'] as number) ?? [];
      list.push({
        stepIndex: s['step_index'] as number,
        stepType: s['step_type'] as string,
        status: s['status'] as string,
        ...fehlerFuer(
          s['error'] as string | null,
          s['error_info'] as SchrittFehlerInfo | null,
          req.auth!.isAdmin
        ),
      });
      byRun.set(s['run_id'] as number, list);
    }
    res.json({ data: runs.map((r) => ({ ...r, steps: byRun.get(r.id) ?? [] })) });
    return;
  }

  res.json({ data: runs });
});

// GET /api/apps/:appId/workflow-runs/:runId — single run + steps (poll target for workflow-trigger).
appsRouter.get('/:appId/workflow-runs/:runId', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  const runId = parseIntParam(req.params['runId']);
  if (isNaN(appId) || isNaN(runId)) {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or runId');
  }

  const { rows } = await pool.query(
    `SELECT r.id, r.workflow_id, w.name AS workflow_name, r.status, r.error, r.error_info,
              r.started_at, r.finished_at
       FROM app.workflow_run r JOIN app.workflow w ON w.id = r.workflow_id
       WHERE r.id = $1`,
    [runId]
  );
  const row = rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', `Run ${runId} not found`);
  // S-12: the run belongs to a workflow — and that must be included by this app. Otherwise
  // every run of the instance was retrievable via its sequential identifier (including error texts).
  if (!req.auth?.isAdmin)
    await assertWorkflowInApp(
      appId,
      row['workflow_id'] as number,
      await sichtbareSeiten(appId, req.auth!)
    );

  const stepRes = await pool.query(
    `SELECT step_index, step_type, status, error, error_info FROM app.workflow_run_step
       WHERE run_id = $1 ORDER BY step_index`,
    [runId]
  );

  res.json({
    data: {
      id: row['id'] as number,
      workflowId: row['workflow_id'] as number,
      workflowName: row['workflow_name'] as string,
      status: row['status'] as string,
      ...fehlerFuer(
        row['error'] as string | null,
        row['error_info'] as SchrittFehlerInfo | null,
        req.auth!.isAdmin
      ),
      startedAt: (row['started_at'] as Date).toISOString(),
      finishedAt: row['finished_at'] ? (row['finished_at'] as Date).toISOString() : null,
      steps: stepRes.rows.map((s) => ({
        stepIndex: s['step_index'] as number,
        stepType: s['step_type'] as string,
        status: s['status'] as string,
        ...fehlerFuer(
          s['error'] as string | null,
          s['error_info'] as SchrittFehlerInfo | null,
          req.auth!.isAdmin
        ),
      })),
    },
  });
});

// GET /api/apps/:appId/workflow-status?workflowId=&limit= — run×step matrix for the workflow-status
// element: the step definitions of the workflow (columns) + the latest runs with per-node status
// (cells) and — for waiting runs — the paused node together with `canAct` (may the current user
// take over the interaction?). RBAC: viewer (read-only); the resume itself stays editor-gated.
appsRouter.get('/:appId/workflow-status', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  const wfRaw = req.query['workflowId'];
  const workflowId = typeof wfRaw === 'string' && wfRaw ? parseInt(wfRaw, 10) : NaN;
  if (isNaN(workflowId)) throw new AppError(400, 'BAD_REQUEST', 'workflowId is required');
  // ADR 0165 (S-12, remainder): the matrix shows structure, runs and assignments of a workflow —
  // only of the workflows that this app includes.
  if (!req.auth?.isAdmin)
    await assertWorkflowInApp(appId, workflowId, await sichtbareSeiten(appId, req.auth!));
  const limitRaw = req.query['limit'];
  const limit = Math.min(
    Math.max(typeof limitRaw === 'string' ? parseInt(limitRaw, 10) || 10 : 10, 1),
    50
  );

  const wfRes = await pool.query(`SELECT id, name, config FROM app.workflow WHERE id = $1`, [
    workflowId,
  ]);
  const wf = wfRes.rows[0];
  if (!wf) throw new AppError(404, 'WORKFLOW_NOT_FOUND', `Workflow ${workflowId} not found`);

  // Step columns + assignments per node from the (JSONB) workflow config (without the 'start' node).
  const config = (wf['config'] ?? {}) as { nodes?: Array<Record<string, unknown>> };
  const nodes = Array.isArray(config.nodes) ? config.nodes : [];
  const steps = nodes
    .filter((n) => n['type'] !== 'start')
    .map((n) => ({
      nodeId: String(n['id']),
      type: String(n['type']),
      label: (typeof n['name'] === 'string' && n['name']) || String(n['type']),
      // The own name, otherwise `null` — the UI then inserts the name of the step type.
      name: (typeof n['name'] === 'string' && n['name']) || null,
    }));
  const assignByNode = new Map<string, WorkflowAssignTo | undefined>(
    nodes.map((n) => [String(n['id']), n['assignTo'] as WorkflowAssignTo | undefined])
  );
  const notStarterByNode = new Set(
    nodes.filter((n) => n['notStarter'] === true).map((n) => String(n['id']))
  );
  // The page of the task is on the step (ADR 0416); the element takes its own only as a fallback.
  const pageByNode = new Map<string, string>(
    nodes
      .filter((n) => typeof n['pageSlug'] === 'string' && n['pageSlug'])
      .map((n) => [String(n['id']), n['pageSlug'] as string])
  );

  // Record filter (ADR 0417): on a record page only the runs of this record —
  // bound to this app, table and key.
  const subjectCollection = strParam(
    req.query['subjectCollection'] as string | string[] | undefined
  );
  const subjectKey = strParam(req.query['subjectKey'] as string | string[] | undefined);
  const mitBezug = subjectCollection !== '' && subjectKey !== '';
  const runRes = await pool.query(
    `SELECT id, status, started_by, error, error_info, started_at, finished_at, resume_state, due_at,
            subject_collection, subject_key
       FROM app.workflow_run
      WHERE workflow_id = $1
        AND ($3::boolean IS FALSE
             OR (subject_app_id = $4 AND subject_collection = $5 AND subject_key = $6))
      ORDER BY started_at DESC LIMIT $2`,
    [workflowId, limit, mitBezug, appId, subjectCollection, subjectKey]
  );
  const runIds = runRes.rows.map((r) => r['id'] as number);

  // Per-node status per run (node_id is the stable column key). For old runs without node_id
  // (before migration 058) a best-effort fallback: the k-th executed step of type T → the k-th node
  // of type T in declaration order (exact for linear workflows; heuristic for branches).
  const nodeIdsByType = new Map<string, string[]>();
  for (const st of steps) {
    const list = nodeIdsByType.get(st.type) ?? [];
    list.push(st.nodeId);
    nodeIdsByType.set(st.type, list);
  }
  const cellsByRun = new Map<
    number,
    Record<
      string,
      { status: string; error: string | null; errorInfo?: SchrittFehlerInfo; decision?: string }
    >
  >();
  const waitingMsg = new Map<number, string | null>();
  // A decided wait point ends as `success` — what was decided is in its
  // output. The matrix shows it in the cell and as the result of the run (the most recent decision).
  const decisionByRun = new Map<number, { nodeId: string; value: string }>();
  const typeCursor = new Map<number, Map<string, number>>();
  if (runIds.length > 0) {
    const stepRes = await pool.query(
      `SELECT run_id, step_index, node_id, step_type, status, error, error_info,
              output->>'message' AS message,
              output->>'decision' AS decision
         FROM app.workflow_run_step
        WHERE run_id = ANY($1::int[])
        ORDER BY run_id, step_index`,
      [runIds]
    );
    for (const s of stepRes.rows) {
      const rid = s['run_id'] as number;
      let nodeId = s['node_id'] as string | null;
      if (!nodeId) {
        const cursor = typeCursor.get(rid) ?? new Map<string, number>();
        const type = s['step_type'] as string;
        const idx = cursor.get(type) ?? 0;
        nodeId = nodeIdsByType.get(type)?.[idx] ?? null;
        cursor.set(type, idx + 1);
        typeCursor.set(rid, cursor);
      }
      if (nodeId) {
        const map = cellsByRun.get(rid) ?? {};
        const decision = s['decision'] as string | null;
        map[nodeId] = {
          status: s['status'] as string,
          ...fehlerFuer(
            s['error'] as string | null,
            s['error_info'] as SchrittFehlerInfo | null,
            req.auth!.isAdmin
          ),
          ...(decision ? { decision } : {}),
        };
        cellsByRun.set(rid, map);
        if (decision) decisionByRun.set(rid, { nodeId, value: decision });
      }
      if (s['status'] === 'waiting' && s['message']) waitingMsg.set(rid, s['message'] as string);
    }
  }

  const acting = await actingUserInApp(req.auth!, appId);

  res.json({
    data: {
      workflow: { id: wf['id'] as number, name: wf['name'] as string },
      steps,
      runs: runRes.rows.map((r) => {
        const rid = r['id'] as number;
        const base = {
          id: rid,
          status: r['status'] as string,
          startedBy: r['started_by'] as string | null,
          ...fehlerFuer(
            r['error'] as string | null,
            r['error_info'] as SchrittFehlerInfo | null,
            req.auth!.isAdmin
          ),
          startedAt: (r['started_at'] as Date).toISOString(),
          finishedAt: r['finished_at'] ? (r['finished_at'] as Date).toISOString() : null,
          cells: cellsByRun.get(rid) ?? {},
          decision: decisionByRun.get(rid) ?? null,
          subject: r['subject_key']
            ? { collection: String(r['subject_collection']), recordKey: String(r['subject_key']) }
            : null,
        };
        if (r['status'] === 'waiting') {
          const rs = r['resume_state'] as { pausedNodeId?: string } | null;
          const nodeId = rs?.pausedNodeId;
          if (nodeId) {
            return {
              ...base,
              waiting: {
                nodeId,
                message: waitingMsg.get(rid) ?? null,
                canAct: canActOnStep(assignByNode.get(nodeId), acting, {
                  notStarter: notStarterByNode.has(nodeId),
                  startedBy: r['started_by'] as string | null,
                }),
                dueAt: r['due_at'] ? (r['due_at'] as Date).toISOString() : null,
                pageSlug: pageByNode.get(nodeId) ?? null,
              },
            };
          }
        }
        return base;
      }),
    },
  });
});

// POST /api/apps/:appId/workflows/:workflowId/run — start a workflow from a page (workflow-trigger).
// RBAC: editor (a workflow run mutates data). Page params + payload fields become the run's vars.
appsRouter.post(
  '/:appId/workflows/:workflowId/run',
  requireAuth,
  requireRole('editor'),
  validateBody(runWorkflowInputSchema),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const workflowId = parseIntParam(req.params['workflowId']);
    if (isNaN(appId) || isNaN(workflowId)) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or workflowId');
    }

    // S-12: `requireRole('editor')` applies to the app — not to the workflow. Without this check
    // editor on *any* app sufficed to start any workflow of the instance.
    if (!req.auth?.isAdmin)
      await assertWorkflowInApp(appId, workflowId, await sichtbareSeiten(appId, req.auth!), {
        schreibend: true,
      });

    const body = req.body as RunWorkflowInput;

    // ADR 0185: what arrives here are **values**, not templates — as with the action route
    // (`services/actions/engine.ts`). The element sends typed form values and
    // URL parameters; if the server resolved them, a typed or link-smuggled
    // `${app.X}` would read every app variable, including those not delivered since ADR 0175. The templates of the
    // admin (`defaultValue` of the `payloadFields`) are resolved by the browser with the page context before
    // it sends (like the council question, ADR 0184). `elements`/`flow` in the body are ignored.
    const initialVars: Record<string, unknown> = { ...(body.params ?? {}), ...(body.vars ?? {}) };

    // Record reference (ADR 0417): to a table of **this** app — a button never binds to foreign ones.
    const subject = body.subject
      ? { appId, collection: body.subject.collection, recordKey: body.subject.recordKey }
      : undefined;
    const result = await startWorkflow(workflowId, {
      startedBy: req.auth!.username,
      initialVars,
      ...(subject ? { subject } : {}),
    });
    // ADR 0185: the final `vars` of the run (outputs of SQL, HTTP, AI steps) do not belong on
    // the page — the element needs only run and state; `workflow-status` shows the rest.
    res.json({
      data: {
        runId: result.runId,
        status: result.status,
        ...(result.error
          ? fehlerFuer(result.error, result.errorInfo ?? null, req.auth!.isAdmin === true)
          : {}),
      },
    });
  }
);

// GET /api/apps/:appId/approvals — waiting workflow runs incl. the approval message, for the
// `approval-inbox` element. RBAC: viewer (read-only); the decision itself requires editor.
/** At most this many waiting approvals does the list read before it filters by assignment. */
const APPROVALS_SCAN_LIMIT = 500;

appsRouter.get('/:appId/approvals', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');

  const limitRaw = req.query['limit'];
  const limit = Math.min(
    Math.max(typeof limitRaw === 'string' ? parseInt(limitRaw, 10) || 10 : 10, 1),
    50
  );

  // ADR 0165 (S-12, remainder): the list showed the waiting runs of the **whole instance** including
  // approval text. A non-administrator sees only those of the workflows that this app includes.
  let allowed: number[] | null = null;
  if (!req.auth?.isAdmin) {
    allowed = await appWorkflowIds(appId, await sichtbareSeiten(appId, req.auth!));
    if (allowed.length === 0) {
      res.json({ data: [] });
      return;
    }
  }
  // The list named every waiting run — also interactions and
  // solver jobs that cannot be decided here, and approvals that are assigned to someone
  // else. Now only approvals (`approval`), and of those the ones the asker may
  // decide (`canActOnStep`, the same rule as the resume route). The assignment is on the
  // node of the version; the type the run is waiting for is in the run (ADR 0309).
  const { rows } = await pool.query(
    `SELECT r.id, r.workflow_id, w.name AS workflow_name, r.started_by, r.started_at,
            s.output->>'message' AS message,
            (SELECT n FROM jsonb_array_elements(
                      CASE WHEN jsonb_typeof(COALESCE(r.config, w.config)->'nodes') = 'array'
                           THEN COALESCE(r.config, w.config)->'nodes' ELSE '[]'::jsonb END) n
              WHERE n->>'id' = r.resume_state->>'pausedNodeId' LIMIT 1) AS node
     FROM app.workflow_run r
     JOIN app.workflow w ON w.id = r.workflow_id
     LEFT JOIN LATERAL (
       SELECT output FROM app.workflow_run_step
       WHERE run_id = r.id AND status = 'waiting'
       ORDER BY step_index DESC LIMIT 1
     ) s ON true
     WHERE r.status = 'waiting'
       AND COALESCE(r.resume_state->>'pausedNodeType', 'approval') = 'approval'
       AND ($2::int[] IS NULL OR r.workflow_id = ANY($2::int[]))
     ORDER BY r.started_at ASC
     LIMIT $1`,
    // Truncation happens only after the assignment filter (`limit`); the upper limit here just keeps the
    // query small in case very many runs are waiting.
    [APPROVALS_SCAN_LIMIT, allowed]
  );

  const acting = await actingUserInApp(req.auth!, appId);
  res.json({
    data: rows
      .filter((r) =>
        canActOnStep((r['node'] as { assignTo?: WorkflowAssignTo } | null)?.assignTo, acting, {
          notStarter: (r['node'] as { notStarter?: boolean } | null)?.notStarter,
          startedBy: r['started_by'] as string | null,
        })
      )
      .slice(0, limit)
      .map((r) => ({
        id: r['id'] as number,
        workflowId: r['workflow_id'] as number,
        workflowName: r['workflow_name'] as string,
        startedBy: r['started_by'] as string | null,
        startedAt: r['started_at'] as string,
        message: r['message'] as string | null,
        // Justification when deciding (ADR 0416): never, on reject, or always required.
        requireComment:
          (r['node'] as { requireComment?: string } | null)?.requireComment ?? 'never',
      })),
  });
});

/** Wait points that a human continues from a page (ADR 0165). */
const USER_RESUMABLE = new Set(['approval', 'user_interaction']);

// POST /api/apps/:appId/workflow-runs/:runId/resume — decide a waiting run from a page
// (approval-inbox: approved/rejected · workflow-interaction: released/rejected). RBAC: editor (resuming
// mutates data); audit-logged like the admin route. `output` carries the collected interaction rows.
appsRouter.post(
  '/:appId/workflow-runs/:runId/resume',
  requireAuth,
  requireRole('editor'),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const runId = parseIntParam(req.params['runId']);
    if (isNaN(appId) || isNaN(runId)) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or runId');
    }
    const body = (req.body ?? {}) as {
      decision?: string;
      output?: Record<string, unknown>;
      comment?: unknown;
    };
    const decision = body.decision;
    if (decision !== 'approved' && decision !== 'rejected' && decision !== 'released') {
      throw new AppError(
        400,
        'BAD_REQUEST',
        "decision must be 'approved', 'rejected' or 'released'"
      );
    }

    const paused = await loadPausedNode(runId);
    if (!paused) throw new AppError(404, 'RUN_NOT_FOUND', `Workflow run ${runId} not found`);
    // ADR 0165 (S-12, remainder): the run belongs to an app via its workflow. Without this check
    // an editor of *any* app decided on foreign approvals.
    if (!req.auth?.isAdmin)
      await assertWorkflowInApp(appId, paused.workflowId, await sichtbareSeiten(appId, req.auth!), {
        schreibend: true, // ADR 0335
      });
    // From a page only human wait points can be continued. A waiting `solve`
    // node belongs to the solver service (one-time token); via this route an arbitrary
    // `output` could have been written into the run as a solver result. What counts is the type the
    // run **is waiting for** (stored in the run), not the node of the current version: if it is missing
    // or rebuilt, `resumeWorkflowRun` ends the run with a reason (ADR 0309) — before, it stayed
    // waiting here forever.
    const wartetAuf = paused.resumeState?.pausedNodeType ?? paused.node?.type;
    if (!wartetAuf || !USER_RESUMABLE.has(wartetAuf)) {
      throw new AppError(409, 'NOT_WAITING', 'This step is not waiting for a person');
    }
    // If the paused step is assigned to a user/group, enforce it server-side (matches the status-matrix
    // affordance). Admin always passes; steps without an `assignTo` stay editor-only (unchanged).
    // Four-eyes rule (ADR 0417): with `notStarter` whoever started it does not decide — even
    // without an assignment.
    const acting = await actingUserInApp(req.auth!, appId);
    if (
      paused.node &&
      !canActOnStep(paused.node.assignTo, acting, {
        notStarter: paused.node.notStarter,
        startedBy: paused.startedBy,
      })
    ) {
      throw new AppError(403, 'FORBIDDEN', 'You are not allowed to decide this step');
    }
    // A taken-over group task is processed only by whoever took it over (ADR 0417).
    const claim = paused.resumeState?.claim;
    if (claim && claim.by !== acting.username && !acting.isAdmin) {
      throw new AppError(409, 'CLAIMED', `This task is being worked on by ${claim.by}`, {
        claimedBy: claim.by,
      });
    }

    // What a human returns is checked by the server against the step (B2): an approval carries
    // no data — otherwise it would write into arbitrary variables via the output key —, an
    // interaction only rows that fit input and columns.
    let output: Record<string, unknown> | undefined;
    if (wartetAuf === 'approval') {
      if (body.output !== undefined) {
        throw new AppError(400, 'BAD_REQUEST', 'An approval takes no output');
      }
    } else if (paused.node?.type === 'user_interaction' && paused.resumeState) {
      // A return against the task's contract (ADR 0415): new form `{ values }`, a grid
      // without a contract also in the old form `{ rows }` (a browser with an older state).
      const task = requireWaitingTask(await loadWaitingTask(runId));
      const out = body.output ?? {};
      const submitted =
        out['values'] !== undefined
          ? out['values']
          : hasTaskContract(task.node)
            ? out
            : { [LEGACY_ROWS_FIELD]: out['rows'] };
      // Returning does not require the approval's required fields (demo finding EA4).
      output = (await checkTaskReturn(task, submitted, true, decision !== 'rejected')).output;
    }

    // Justification (ADR 0416): text up to 2,000 characters; required if the step demands it —
    // on reject/return (`reject`) or always.
    const comment = typeof body.comment === 'string' ? body.comment.trim().slice(0, 2000) : '';
    const pflicht = (paused.node as { requireComment?: string } | null)?.requireComment;
    if (!comment && (pflicht === 'always' || (pflicht === 'reject' && decision === 'rejected'))) {
      throw new AppError(400, 'COMMENT_REQUIRED', 'This decision needs a comment');
    }

    const result = await resumeWorkflowRun(
      runId,
      decision,
      req.auth!.username,
      output,
      comment || undefined
    );
    await audit({
      username: req.auth!.username,
      appId,
      action: 'resume_workflow',
      objectType: 'workflow_run',
      objectId: runId,
      after: { decision, status: result.status, ...(comment ? { comment } : {}) },
    });
    res.json({ data: result });
  }
);

// GET /api/apps/:appId/tasks?workflowIds=1,2&limit=20 — “My tasks” (ADR 0416): waiting
// approvals and tasks of the workflows of this app that the asker may process (assigned to
// them, one of their groups or roles of this app, or without assignment). RBAC viewer.
// GET /api/apps/:appId/proposals — templates of foreign agents that the asker may release
// (ADR 0422, E10/E11): they appear in “My tasks” next to the workflow tasks. Whoever
// could trigger the action on the UI may release — the same boundary as at the button.
appsRouter.get('/:appId/proposals', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  res.json({ data: await offeneVorlagen(appId, req.auth!) });
});

// POST /api/apps/:appId/proposals/:id/decide { entscheidung: 'freigeben' | 'ablehnen', kommentar? }
// Releasing executes the action immediately with the frozen parameters (E12) — as a run of the
// access, answered for by the releasing person (ADR 0420).
appsRouter.post('/:appId/proposals/:id/decide', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  const id = parseIntParam(req.params['id']);
  if (isNaN(appId) || isNaN(id)) throw new AppError(400, 'BAD_REQUEST', 'Invalid id');
  const body = (req.body ?? {}) as { entscheidung?: unknown; kommentar?: unknown };
  if (body.entscheidung !== 'freigeben' && body.entscheidung !== 'ablehnen') {
    throw new AppError(400, 'BAD_REQUEST', "entscheidung must be 'freigeben' or 'ablehnen'");
  }
  if (
    body.kommentar !== undefined &&
    body.kommentar !== null &&
    typeof body.kommentar !== 'string'
  ) {
    throw new AppError(400, 'BAD_REQUEST', 'kommentar must be a string');
  }
  const kommentar =
    typeof body.kommentar === 'string' ? body.kommentar.trim().slice(0, 1000) || null : null;
  // E22: the fingerprint of the preview that the human saw — if the situation deviates, 409 with the new one.
  const abdruck = (req.body as { vorschauAbdruck?: unknown } | undefined)?.vorschauAbdruck;
  res.json({
    data: await vorlageEntscheiden(
      appId,
      id,
      req.auth!,
      body.entscheidung,
      kommentar,
      typeof abdruck === 'string' && /^[0-9a-f]{32}$/.test(abdruck) ? abdruck : undefined
    ),
  });
});

// POST /api/apps/:appId/proposals/:id/korrigieren { params } — correct a waiting proposal before
// approving it (ADR 0597): whoever may decide it; the proposal keeps waiting, with a fresh preview.
appsRouter.post(
  '/:appId/proposals/:id/korrigieren',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const id = parseIntParam(req.params['id']);
    if (isNaN(appId) || isNaN(id)) throw new AppError(400, 'BAD_REQUEST', 'Invalid id');
    const params = (req.body as { params?: unknown } | undefined)?.params;
    if (!params || typeof params !== 'object' || Array.isArray(params)) {
      throw new AppError(400, 'BAD_REQUEST', '`params` must be an object').withMessageKey(
        'serverErrors.vorlagen.korrekturKeinObjekt'
      );
    }
    res.json({
      data: await vorlageKorrigieren(appId, id, req.auth!, params as Record<string, unknown>),
    });
  }
);

// POST /api/apps/:appId/proposals/:id/decide-lauf { gesehen: [{ id, abdruck }] } — release all identical
// waiting templates of the same run (ADR 0569, E19): at most 20, each with the fingerprint
// of its seen preview, each individually in the result. Only the person the assistant works for.
appsRouter.post(
  '/:appId/proposals/:id/decide-lauf',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const id = parseIntParam(req.params['id']);
    if (isNaN(appId) || isNaN(id)) throw new AppError(400, 'BAD_REQUEST', 'Invalid id');
    const roh = (req.body as { gesehen?: unknown } | undefined)?.gesehen;
    if (!Array.isArray(roh) || roh.length === 0 || roh.length > 20) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        '`gesehen` (1–20 entries { id, abdruck }) is missing'
      ).withMessageKey('serverErrors.apps.gesehenMissing');
    }
    const gesehen: Array<{ id: number; abdruck: string }> = [];
    for (const g of roh as Array<{ id?: unknown; abdruck?: unknown }>) {
      if (
        !Number.isSafeInteger(g?.id) ||
        typeof g?.abdruck !== 'string' ||
        !/^[0-9a-f]{32}$/.test(g.abdruck)
      ) {
        throw new AppError(
          400,
          'BAD_REQUEST',
          'Each entry needs `id` and `abdruck`'
        ).withMessageKey('serverErrors.apps.gesehenEntryInvalid');
      }
      gesehen.push({ id: g.id as number, abdruck: g.abdruck });
    }
    res.json({ data: await vorlagenDesLaufsFreigeben(appId, id, req.auth!, gesehen) });
  }
);

// GET /api/apps/:appId/proposals/:id/preview — what the template would do (ADR 0566, E22): a test run
// with effect, rolled back. Fresh on every call; whoever sees the template may see it.
appsRouter.get('/:appId/proposals/:id/preview', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  const id = parseIntParam(req.params['id']);
  if (isNaN(appId) || isNaN(id)) throw new AppError(400, 'BAD_REQUEST', 'Invalid id');
  res.json({ data: await vorlageVorschau(appId, id, req.auth!) });
});

// POST /api/apps/:appId/proposals/:id/clarify { geschehen: boolean } — the outcome of an
// uncertain template (ADR 0564, E20): whoever released it has checked and notes it. Never starts
// a run.
appsRouter.post(
  '/:appId/proposals/:id/clarify',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const id = parseIntParam(req.params['id']);
    if (isNaN(appId) || isNaN(id)) throw new AppError(400, 'BAD_REQUEST', 'Invalid id');
    const geschehen = (req.body as { geschehen?: unknown } | undefined)?.geschehen;
    if (typeof geschehen !== 'boolean') {
      throw new AppError(400, 'BAD_REQUEST', 'geschehen must be a boolean');
    }
    res.json({ data: await vorlageKlaeren(appId, id, req.auth!, geschehen) });
  }
);

appsRouter.get('/:appId/tasks', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  const limitRaw = req.query['limit'];
  const limit = Math.min(
    Math.max(typeof limitRaw === 'string' ? parseInt(limitRaw, 10) || 20 : 20, 1),
    100
  );
  const gewuenscht = strParam(req.query['workflowIds'] as string | string[] | undefined)
    .split(',')
    .map((x) => x.trim())
    .filter((x) => /^[0-9]+$/.test(x))
    .map(Number);
  // Even for admins only the workflows of this app — the “My tasks” of an app is not a list
  // of the whole instance.
  const inApp = await appWorkflowIds(appId, await sichtbareSeiten(appId, req.auth!));
  const ids = gewuenscht.length > 0 ? gewuenscht.filter((id) => inApp.includes(id)) : inApp;
  const acting = await actingUserInApp(req.auth!, appId);
  res.json({ data: await meineAufgaben(ids, acting, limit) });
});

// GET /api/apps/:appId/workflow-runs/:runId/protocol — the log of a run for users
// (ADR 0416): log lines, decisions with justification, changed records without content.
// No raw outputs, no variables. RBAC viewer + the run belongs to the app (ADR 0165).
appsRouter.get(
  '/:appId/workflow-runs/:runId/protocol',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const { appId, runId } = laufIds(req);
    const wf = await pool.query<{ workflow_id: number }>(
      'SELECT r.workflow_id FROM app.workflow_run r WHERE r.id = $1',
      [runId]
    );
    const workflowId = wf.rows[0]?.workflow_id;
    if (workflowId === undefined) throw new AppError(404, 'RUN_NOT_FOUND', 'Run not found');
    if (!req.auth?.isAdmin) {
      await assertWorkflowInApp(appId, workflowId, await sichtbareSeiten(appId, req.auth!));
    }
    const protokoll = await laufProtokoll(runId, req.auth!.isAdmin === true);
    if (!protokoll) throw new AppError(404, 'RUN_NOT_FOUND', 'Run not found');
    res.json({ data: protokoll });
  }
);

/** A `user_interaction` paused node as stored in the workflow JSONB config (subset we read). */
interface InteractionNodeConfig {
  type: string;
  message?: string;
  assignTo?: WorkflowAssignTo;
  inputKey?: string;
  outputKey?: string;
  columns?: WorkflowInteractionColumn[];
  allowAddRows?: boolean;
  allowDeleteRows?: boolean;
  notStarter?: boolean;
}

interface PersistedResumeState {
  pausedNodeId?: string;
  pausedNodeType?: string;
  vars?: Record<string, unknown>;
  draft?: { rows?: Array<Record<string, unknown>>; savedBy?: string; savedAt?: string };
  claim?: { by: string; at: string };
}

/**
 * Loads a waiting run's paused node from the workflow config (used by the interaction endpoints and the
 * resume assignment guard). Returns `null` if the run is unknown; the node is `null` if the run isn't
 * waiting or the paused node can't be found.
 */
async function loadPausedNode(runId: number): Promise<{
  status: string;
  workflowId: number;
  workflowName: string;
  startedBy: string | null;
  resumeState: PersistedResumeState | null;
  node: InteractionNodeConfig | null;
} | null> {
  const { rows } = await pool.query(
    `SELECT r.status, r.workflow_id, r.resume_state, r.started_by, w.name AS workflow_name,
            COALESCE(r.config, w.config) AS config
       FROM app.workflow_run r JOIN app.workflow w ON w.id = r.workflow_id
      WHERE r.id = $1`,
    [runId]
  );
  const row = rows[0];
  if (!row) return null;
  const resumeState = (row['resume_state'] ?? null) as PersistedResumeState | null;
  const config = (row['config'] ?? {}) as { nodes?: Array<Record<string, unknown>> };
  const nodes = Array.isArray(config.nodes) ? config.nodes : [];
  const nodeId = resumeState?.pausedNodeId;
  const raw = nodeId ? nodes.find((n) => String(n['id']) === nodeId) : undefined;
  return {
    status: row['status'] as string,
    workflowId: row['workflow_id'] as number,
    workflowName: row['workflow_name'] as string,
    startedBy: (row['started_by'] as string | null) ?? null,
    resumeState,
    node: raw ? (raw as unknown as InteractionNodeConfig) : null,
  };
}

// ── Tasks (ADR 0415) ────────────────────────────────────────────────────────────────────────────
// A task is a waiting `user_interaction` node, seen through its contract (`fields`;
// without a contract the previous grid as one `rows` field). Only the fields of the
// contract are delivered, never the whole run; every return is checked against it (`services/workflows/aufgabe.ts`).

/** Loads the task of a run and checks that it belongs to this app (ADR 0165). */
async function aufgabeDerApp(
  req: Request,
  appId: number,
  runId: number,
  art: { schreibend?: boolean } = {}
): Promise<WaitingTask> {
  // First the app, then the state: a run of a foreign workflow should not reveal whether it
  // is currently waiting (the same order as the interaction routes, ADR 0165).
  const geladen = await loadWaitingTask(runId);
  if (!geladen) throw new AppError(404, 'RUN_NOT_FOUND', 'Workflow run not found');
  if (!req.auth?.isAdmin) {
    await assertWorkflowInApp(
      appId,
      geladen.workflowId,
      await sichtbareSeiten(appId, req.auth!),
      art
    );
  }
  return requireWaitingTask(geladen);
}

function laufIds(req: Request): { appId: number; runId: number } {
  const appId = parseIntParam(req.params['appId']);
  const runId = parseIntParam(req.params['runId']);
  if (isNaN(appId) || isNaN(runId)) {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or runId');
  }
  return { appId, runId };
}

// GET /api/apps/:appId/workflow-runs/:runId/task — the fields of the task with their values (from the
// draft, otherwise from the run). RBAC viewer; `canAct` says whether the asker may process it.
appsRouter.get(
  '/:appId/workflow-runs/:runId/task',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const { appId, runId } = laufIds(req);
    const task = await aufgabeDerApp(req, appId, runId);
    res.json({ data: taskView(task, await actingUserInApp(req.auth!, appId)) });
  }
);

// POST /api/apps/:appId/workflow-runs/:runId/task — save temporarily: the values sanitized into
// `resume_state.draft` (without required-field check — a draft may be incomplete). RBAC editor +
// assignment.
appsRouter.post(
  '/:appId/workflow-runs/:runId/task',
  requireAuth,
  requireRole('editor'),
  async (req, res) => {
    const { appId, runId } = laufIds(req);
    const task = await aufgabeDerApp(req, appId, runId, { schreibend: true });
    const acting = await actingUserInApp(req.auth!, appId);
    pruefeBearbeitbar(task, acting);
    const { values } = await checkTaskReturn(
      task,
      (req.body as { values?: unknown })?.values,
      false
    );
    const savedAt = new Date().toISOString();
    const draft = { values, savedBy: req.auth!.username, savedAt };
    // Whoever saves temporarily on a group task takes it over (ADR 0417) — otherwise the draft of a
    // second person would silently overwrite that of the first.
    const claim = task.claim ?? { by: req.auth!.username, at: savedAt };
    await pool.query(
      `UPDATE app.workflow_run
          SET resume_state = jsonb_set(jsonb_set(resume_state, '{draft}', $2::jsonb), '{claim}', $3::jsonb)
        WHERE id = $1 AND status = 'waiting'`,
      [runId, JSON.stringify(draft), JSON.stringify(claim)]
    );
    await audit({
      username: req.auth!.username,
      appId,
      action: 'save_task_draft',
      objectType: 'workflow_run',
      objectId: runId,
    });
    res.json({ data: { saved: true, savedAt } });
  }
);

// POST /api/apps/:appId/workflow-runs/:runId/task/files?field=<field>&filename=<name> — store a file for
// a file field of the task in the run storage; the response is the reference that the element returns as the
// value of the field. Only for fields that the contract names as a file to change/fill in.
appsRouter.post(
  '/:appId/workflow-runs/:runId/task/files',
  requireAuth,
  requireRole('editor'),
  raw({ type: () => true, limit: RUN_FILE_MAX_BYTES }),
  async (req, res) => {
    const { appId, runId } = laufIds(req);
    const task = await aufgabeDerApp(req, appId, runId, { schreibend: true });
    await assertFeatureEnabled('fileUploads'); // the same switch as every end-user upload
    pruefeBearbeitbar(task, await actingUserInApp(req.auth!, appId));
    const feld = strParam(req.query['field'] as string | string[] | undefined);
    const ziel = taskFieldsOf(task.node).find(
      (f) => f.key === feld && f.type === 'file' && f.mode !== 'show'
    );
    if (!ziel) throw new AppError(400, 'BAD_REQUEST', `No file field '${feld}' to fill`);

    const filename =
      strParam(req.query['filename'] as string | string[] | undefined).trim() || 'datei';
    const sentMime = String(req.headers['content-type'] ?? 'application/octet-stream');
    const mime = attachmentMimeFor(sentMime, filename);
    if (!mime) throw new AppError(400, 'BAD_MIME', `Unsupported type '${sentMime}'`);
    const bytes = req.body as Buffer;
    if (!Buffer.isBuffer(bytes)) throw new AppError(400, 'BAD_REQUEST', 'File body expected');

    const ref = await laufDateiHochladen(runId, bytes, {
      filename: dateinameFuerDownload(filename, filename),
      mimeType: mime,
      by: req.auth!.username,
    });
    await audit({
      username: req.auth!.username,
      appId,
      action: 'upload_task_file',
      objectType: 'workflow_run',
      objectId: runId,
      after: { field: feld, filename: ref.filename, size: ref.size },
    });
    res.status(201).json({ data: ref });
  }
);

/** 403 without responsibility (assignment, four-eyes), 409 if someone else has taken over. */
function pruefeBearbeitbar(task: WaitingTask, acting: ActingUser): void {
  if (!canWorkOnTask(task, acting)) {
    if (task.claim && task.claim.by !== acting.username) {
      throw new AppError(409, 'CLAIMED', `This task is being worked on by ${task.claim.by}`, {
        claimedBy: task.claim.by,
      });
    }
    throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this task');
  }
}

// POST /api/apps/:appId/workflow-runs/:runId/task/claim — take over a group task (ADR 0417):
// afterwards only whoever took over processes it; the others see “in progress by …”.
// Atomic — two simultaneous takeovers, one wins.
appsRouter.post(
  '/:appId/workflow-runs/:runId/task/claim',
  requireAuth,
  requireRole('editor'),
  async (req, res) => {
    const { appId, runId } = laufIds(req);
    const task = await aufgabeDerApp(req, appId, runId, { schreibend: true });
    const acting = await actingUserInApp(req.auth!, appId);
    if (
      !canActOnStep(task.node.assignTo, acting, {
        notStarter: task.node.notStarter,
        startedBy: task.startedBy,
      })
    ) {
      throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this task');
    }
    const claim = { by: req.auth!.username, at: new Date().toISOString() };
    const r = await pool.query(
      `UPDATE app.workflow_run
          SET resume_state = jsonb_set(resume_state, '{claim}', $2::jsonb)
        WHERE id = $1 AND status = 'waiting'
          AND (resume_state->'claim' IS NULL OR resume_state->'claim'->>'by' = $3)`,
      [runId, JSON.stringify(claim), claim.by]
    );
    if ((r.rowCount ?? 0) === 0) {
      const jetzt = await loadWaitingTask(runId);
      throw new AppError(409, 'CLAIMED', 'This task has already been claimed', {
        claimedBy: jetzt?.claim?.by ?? null,
      });
    }
    await audit({
      username: req.auth!.username,
      appId,
      action: 'claim_task',
      objectType: 'workflow_run',
      objectId: runId,
    });
    res.json({ data: { claimedBy: claim.by } });
  }
);

// DELETE /api/apps/:appId/workflow-runs/:runId/task/claim — return a taken-over task:
// whoever took it over, or an admin. The draft stays.
appsRouter.delete(
  '/:appId/workflow-runs/:runId/task/claim',
  requireAuth,
  requireRole('editor'),
  async (req, res) => {
    const { appId, runId } = laufIds(req);
    const task = await aufgabeDerApp(req, appId, runId, { schreibend: true });
    if (task.claim && task.claim.by !== req.auth!.username && !req.auth!.isAdmin) {
      throw new AppError(403, 'FORBIDDEN', 'Only the person who claimed the task can release it');
    }
    await pool.query(
      `UPDATE app.workflow_run SET resume_state = resume_state - 'claim'
        WHERE id = $1 AND status = 'waiting'`,
      [runId]
    );
    await audit({
      username: req.auth!.username,
      appId,
      action: 'release_task_claim',
      objectType: 'workflow_run',
      objectId: runId,
    });
    res.json({ data: { claimedBy: null } });
  }
);

// GET /api/apps/:appId/workflow-runs/:runId/task/files/:fileId — a file that the task currently
// shows (value of a field in the run or in the draft). Always as an attachment, never rendered in the browser.
appsRouter.get(
  '/:appId/workflow-runs/:runId/task/files/:fileId',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const { appId, runId } = laufIds(req);
    const fileId = strParam(req.params['fileId']);
    const task = await aufgabeDerApp(req, appId, runId);
    if (!taskVisibleFiles(task).has(fileId)) {
      throw new AppError(404, 'NOT_FOUND', 'File not part of this task');
    }
    const datei = await laufDateiLesen(runId, fileId);
    if (!datei) throw new AppError(404, 'NOT_FOUND', 'File not found');
    res.setHeader('Content-Type', 'application/octet-stream');
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${dateinameFuerDownload(datei.filename ?? '', 'datei')}"`
    );
    res.setHeader('Cache-Control', 'private, no-store');
    res.send(datei.bytes);
  }
);

// GET /api/apps/:appId/workflow-runs/:runId/interaction — input rows + merged columns (+ any draft) of a
// waiting `user_interaction` step, for the `workflow-interaction` element. RBAC: viewer (read-only);
// acting on it (draft/resume) stays editor-gated. `canAct` mirrors the status-matrix assignment.
appsRouter.get(
  '/:appId/workflow-runs/:runId/interaction',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const runId = parseIntParam(req.params['runId']);
    if (isNaN(appId) || isNaN(runId)) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or runId');
    }
    const paused = await loadPausedNode(runId);
    if (!paused) throw new AppError(404, 'RUN_NOT_FOUND', `Workflow run ${runId} not found`);
    if (!req.auth?.isAdmin)
      await assertWorkflowInApp(appId, paused.workflowId, await sichtbareSeiten(appId, req.auth!)); // ADR 0165
    if (paused.status !== 'waiting' || !paused.resumeState) {
      throw new AppError(409, 'NOT_WAITING', 'Run is not awaiting interaction');
    }
    const node = paused.node;
    if (!node || node.type !== 'user_interaction') {
      throw new AppError(409, 'NOT_WAITING', 'The paused step is not a user interaction');
    }

    const vars = paused.resumeState.vars ?? {};
    const inputRows = interactionInputRows(vars, node);
    const draftRows = paused.resumeState.draft?.rows;
    const columns = buildInteractionColumns(inputRows, node.columns);

    res.json({
      data: {
        runId,
        workflowName: paused.workflowName,
        nodeId: paused.resumeState.pausedNodeId ?? null,
        message: node.message ?? null,
        columns,
        // Every row carries its origin (`__row`), so that the server on resuming takes the read-only
        // values from the input instead of from the request (B2). A draft is already marked.
        rows: Array.isArray(draftRows) ? draftRows : markInteractionRows(inputRows),
        allowAddRows: node.allowAddRows !== false,
        allowDeleteRows: node.allowDeleteRows !== false,
        hasDraft: !!draftRows,
        canAct: canActOnStep(node.assignTo, await actingUserInApp(req.auth!, appId), {
          notStarter: node.notStarter,
          startedBy: paused.startedBy,
        }),
      },
    });
  }
);

// POST /api/apps/:appId/workflow-runs/:runId/interaction — save an in-progress edit ("Zwischenspeichern")
// without resuming: persists the rows into `resume_state.draft`, run stays `waiting`. RBAC: editor +
// the step's assignment (canAct). Cleared automatically when the run resumes (resume_state → NULL).
appsRouter.post(
  '/:appId/workflow-runs/:runId/interaction',
  requireAuth,
  requireRole('editor'),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const runId = parseIntParam(req.params['runId']);
    if (isNaN(appId) || isNaN(runId)) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or runId');
    }
    const submitted = (req.body as { rows?: unknown })?.rows;
    if (!Array.isArray(submitted)) throw new AppError(400, 'BAD_REQUEST', 'rows must be an array');

    const paused = await loadPausedNode(runId);
    if (!paused) throw new AppError(404, 'RUN_NOT_FOUND', `Workflow run ${runId} not found`);
    if (!req.auth?.isAdmin)
      await assertWorkflowInApp(appId, paused.workflowId, await sichtbareSeiten(appId, req.auth!), {
        schreibend: true, // ADR 0335
      }); // ADR 0165
    if (paused.status !== 'waiting' || !paused.node || paused.node.type !== 'user_interaction') {
      throw new AppError(409, 'NOT_WAITING', 'Run is not awaiting interaction');
    }
    if (
      !canActOnStep(paused.node.assignTo, await actingUserInApp(req.auth!, appId), {
        notStarter: paused.node.notStarter,
        startedBy: paused.startedBy,
      })
    ) {
      throw new AppError(403, 'FORBIDDEN', 'You are not assigned to this step');
    }

    // A draft is sanitized too: on the next opening it becomes the template of the grid, and
    // a read-only value changed in it would then stand there as “input”.
    const rows = checkInteractionReturn(
      paused.resumeState?.vars ?? {},
      paused.node,
      submitted,
      false
    );
    const savedAt = new Date().toISOString();
    const draft = { rows, savedBy: req.auth!.username, savedAt };
    await pool.query(
      `UPDATE app.workflow_run
          SET resume_state = jsonb_set(resume_state, '{draft}', $2::jsonb)
        WHERE id = $1 AND status = 'waiting'`,
      [runId, JSON.stringify(draft)]
    );
    await audit({
      username: req.auth!.username,
      appId,
      action: 'save_interaction_draft',
      objectType: 'workflow_run',
      objectId: runId,
      after: { rows: rows.length },
    });
    res.json({ data: { saved: true, savedAt } });
  }
);

// GET /api/apps/:appId/assistant/views — the views released for the user assistant.
// RBAC viewer: whoever may read the app may know which views the assistant knows. The
// release is opt-in per data source; a switched-on view with an open blocker does not
// appear (it would silently deliver wrong results).
appsRouter.get('/:appId/assistant/views', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  // `meta.knowledge`: whether the assistant of this app can also answer knowledge questions (ADR 0159).
  // Without this information the button would be missing in an app without released views — and that
  // is exactly the Knowledge app: its value is notes, not tables.
  const kontext = buildContextTree(req, { appId, appName: '' });
  await applyAppVariables(kontext, appId);
  res.json({
    data: await listReleasedViews(appId, await sichtbareSeiten(appId, req.auth!)),
    meta: {
      knowledge: knowledgeConfig(kontext) !== null,
      // ADR 0253: how many actions the assistant can execute for this user. An app
      // without a released view then also has an assistant — “cancel R-17” needs none.
      actions: (await aktionenFuer(appId, req)).ausfuehrbar.length,
    },
  });
});

// POST /api/apps/:appId/assistant/views/rows — the rows of a released view, for
// embedding in a note (ADR 0520). Reading goes via the same facade as with the assistant
// (`queryView`): with the context of the **asker**, only the released fields, at most 50
// rows. Whoever may not open the app does not get this far; what the view shows them is
// decided by its data source as on the page. The body names only view, amount and
// sort — no source, no query (rule 21d).
appsRouter.post(
  '/:appId/assistant/views/rows',
  requireAuth,
  requireAppAccess,
  validateBody(assistantViewRowsSchema),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    const body = req.body as AssistantViewRowsInput;
    const kontext = buildContextTree(req, { appId, appName: '' });
    await applyAppVariables(kontext, appId);
    try {
      const result = await queryView(
        appId,
        {
          view: body.view,
          ...(body.limit !== undefined ? { limit: body.limit } : {}),
          ...(body.sort ? { sort: body.sort } : {}),
        },
        kontext,
        await sichtbareSeiten(appId, req.auth!)
      );
      res.json({ data: result });
    } catch (err) {
      if (err instanceof QueryViewError) {
        throw new AppError(
          err.code === 'view-unknown' ? 404 : 400,
          err.code === 'view-unknown' ? 'NOT_FOUND' : 'BAD_REQUEST',
          err.message
        );
      }
      throw err;
    }
  }
);

// POST /api/apps/:appId/assistant/chat — the user assistant (ADR 0100).
// RBAC viewer + the same limiter as the runtime chat: the assistant reads only the
// released views, and with the ContextTree of **this** user — it thus sees what
// their forms show, and nothing beyond. Since ADR 0253 it can change things only via the
// actions of the pages of this app and only with write permission; no SQL, no direct writing.
appsRouter.post(
  '/:appId/assistant/chat',
  aiChatLimiter,
  requireAuth,
  requireAppAccess,
  validateBody(assistantChatSchema),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    if (!(await isAiConfigured({ appId }))) {
      throw new AppError(
        503,
        'AI_NOT_CONFIGURED',
        'AI is not configured (no LLM provider available)'
      );
    }

    const body = req.body as AssistantChatInput;
    // The run itself is shared with the bar (`frageAnDieApp`);
    // here the panel runs actions (ADR 0253) and keeps its app thread.
    const { result, runId, belege, dataChanges, durationMs } = await frageAnDieApp(
      req,
      appId,
      body.messages,
      {
        ...(body.params ? { params: body.params } : {}),
        ...(body.flow ? { flow: body.flow } : {}),
      }
    );
    const lastUser = [...body.messages].reverse().find((m) => m.role === 'user');

    // The thread survives the tab reload (ADR 0101). The evidence travels along: without it, after
    // resuming there would be a number without origin. `kind: 'assistant'` keeps user and build
    // threads apart (migration 130). If the run changed data, that travels along too — the button for
    // rolling back must still be there after reloading.
    const conversationId = await appendTurn(
      req.auth!.username,
      appId,
      body.conversationId ?? null,
      [
        ...(lastUser ? [{ role: 'user' as const, content: lastUser.content }] : []),
        {
          role: 'assistant' as const,
          content: result.reply,
          calls: result.calls,
          ...(dataChanges ? { lauf: { runId, dataChanges } } : {}),
          // `lauf` exists only with data changes (it carries the rollback) — the evidence names its
          // run in a field of its own.
          ...(belege.length > 0 ? { belege, belegeLauf: runId } : {}),
        },
      ],
      'assistant'
    );
    await linkAiRunConversation(runId, conversationId);

    // The record (ADR 0102): views read, usage, duration — and the wording only if
    // no view helped. Fault-tolerant, a log does not bring down the response.
    await recordAssistantTurn({
      appId,
      username: req.auth!.username,
      question: lastUser?.content ?? '',
      calls: result.calls,
      iterations: result.iterations,
      durationMs,
      ...(result.usage ? { usage: result.usage } : {}),
      conversationId,
      runId,
    });

    res.json({
      data: {
        ...result,
        conversationId,
        runId,
        ...(dataChanges ? { dataChanges } : {}),
        ...(belege.length > 0 ? { belege } : {}),
      },
    });
  }
);

/**
 * GET|POST /api/apps/:appId/assistant/runs/:runId/data-rollback — roll back the data changes of an
 * assistant run (ADR 0253). GET is the preview, POST executes — like the
 * admin route (ADR 0251), but only for the **own** run of the user assistant in **this**
 * app, and only with write permission: rolling back is writing. A foreign run answers like a
 * non-existent one.
 */
async function eigenerAssistentenLauf(req: Request): Promise<number> {
  const appId = parseIntParam(req.params['appId']);
  const runId = parseIntParam(req.params['runId']);
  if (isNaN(appId) || isNaN(runId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid id');
  const { rows } = await pool.query(
    `SELECT 1 FROM app.ai_run
      WHERE id = $1 AND app_id = $2 AND username = $3 AND kind = 'assistant'`,
    [runId, appId, req.auth!.username]
  );
  if (rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'Run not found');
  return runId;
}

appsRouter.get(
  '/:appId/assistant/runs/:runId/data-rollback',
  requireAuth,
  requireRole('editor'),
  async (req, res) => {
    const runId = await eigenerAssistentenLauf(req);
    res.json({
      data: await laufRuecknehmen(runId, {
        ausfuehren: false,
        username: req.auth!.username,
        appId: parseIntParam(req.params['appId']),
      }),
    });
  }
);

appsRouter.post(
  '/:appId/assistant/runs/:runId/data-rollback',
  requireAuth,
  requireRole('editor'),
  async (req, res) => {
    const runId = await eigenerAssistentenLauf(req);
    const posten = await laufRuecknehmen(runId, {
      ausfuehren: true,
      username: req.auth!.username,
      appId: parseIntParam(req.params['appId']),
    });
    await audit({
      appId: parseIntParam(req.params['appId']),
      username: req.auth!.username,
      runId,
      action: 'restore',
      objectType: 'ai_run_data',
      objectId: runId,
      after: {
        zurueckgenommen: posten.filter(
          (p) => p.ergebnis === 'loeschen' || p.ergebnis === 'wiederherstellen'
        ).length,
        offen: posten.filter(
          (p) => !['loeschen', 'wiederherstellen', 'bereits'].includes(p.ergebnis)
        ).length,
      },
    });
    res.json({ data: posten });
  }
);

// GET /api/apps/:appId/assistant/conversations — the own threads of this app, newest first.
appsRouter.get(
  '/:appId/assistant/conversations',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    res.json({ data: await listConversations(req.auth!.username, appId, 'assistant') });
  }
);

// GET /api/apps/:appId/assistant/conversations/:id — one own thread with the full log.
appsRouter.get(
  '/:appId/assistant/conversations/:id',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const id = parseIntParam(req.params['id']);
    if (isNaN(id)) throw new AppError(400, 'BAD_REQUEST', 'Invalid id');
    const conversation = await getConversation(req.auth!.username, id, 'assistant');
    if (!conversation) throw new AppError(404, 'NOT_FOUND', 'Conversation not found');
    res.json({ data: conversation });
  }
);

// GET /api/apps/:appId/assistant/conversations/:id/belege/:runId/:n — read one piece of evidence of
// an answer again (ADR 0600, Phase 4): only in the own thread, through the same `queryView` as the
// question, with the context and page view of the asking person today. Not readable today ⇒ 200
// with `ok: false` and the reason.
appsRouter.get(
  '/:appId/assistant/conversations/:id/belege/:runId/:n',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    const id = parseIntParam(req.params['id']);
    const runId = parseIntParam(req.params['runId']);
    const n = parseIntParam(req.params['n']);
    if ([appId, id, runId, n].some((x) => isNaN(x))) {
      throw new AppError(400, 'BAD_REQUEST', 'Invalid parameters');
    }
    const conversation = await getConversation(req.auth!.username, id, 'assistant');
    const nachricht =
      conversation && conversation.appId === appId
        ? conversation.messages.find(
            (m) => m.role === 'assistant' && (m as { belegeLauf?: unknown }).belegeLauf === runId
          )
        : undefined;
    const belege = (nachricht as { belege?: unknown } | undefined)?.belege;
    const beleg = Array.isArray(belege) ? belege[n] : undefined;
    if (!isEvidence(beleg)) {
      throw new AppError(404, 'NOT_FOUND', 'Evidence not found').withMessageKey(
        'serverErrors.routesAssistent.evidenceNotFound'
      );
    }
    const context = buildContextTree(req, { appId, appName: '' });
    await applyAppVariables(context, appId);
    const { rows } = await pool.query<{ slug: string }>(
      'SELECT slug FROM app.application WHERE id = $1',
      [appId]
    );
    res.json({
      data: await readViewEvidence(
        appId,
        rows[0]?.slug ?? '',
        beleg,
        context,
        await sichtbareSeiten(appId, req.auth!)
      ),
    });
  }
);

// DELETE /api/apps/:appId/assistant/conversations/:id — only the own one.
appsRouter.delete(
  '/:appId/assistant/conversations/:id',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const id = parseIntParam(req.params['id']);
    if (isNaN(id)) throw new AppError(400, 'BAD_REQUEST', 'Invalid id');
    if (!(await deleteConversation(req.auth!.username, id, 'assistant'))) {
      throw new AppError(404, 'NOT_FOUND', 'Conversation not found');
    }
    res.json({ data: { deleted: true } });
  }
);

/**
 * The context of a runtime AI request: parameters, flow and — for the system prompt — the values
 * of the page elements it names (ADR 0178), in the same form as when reloading via
 * `/resolve`. The page is that of the element (`pageId`), so that `${page.PAGE_ID}` is correct.
 */
function applyRuntimeAiContext(
  context: ContextTree,
  body: {
    pageId?: number | undefined;
    params?: Record<string, string> | undefined;
    flow?: Record<string, string> | undefined;
    elements?: Record<string, unknown> | undefined;
  }
): void {
  if (body.pageId !== undefined) context.page.PAGE_ID = body.pageId;
  if (body.elements) {
    Object.assign(context.page.elements, body.elements as Record<string, ElementValue>);
  }
  if (body.params) Object.assign(context.params, body.params);
  if (body.flow) Object.assign(context.flow, body.flow);
}

/**
 * The kind of an `/ai/chat` call in the usage record (ADR 0180): the table that lets a column
 * be filled uses differently than a conversation — it packs up to 200 rows into one message.
 * The route knows the element; without an element (admin call) it is a chat.
 */
function chatUsageKind(element: { element_type: string } | undefined): 'chat' | 'fill' {
  return element?.element_type === 'spreadsheet' ? 'fill' : 'chat';
}

// GET /api/apps/:appId/ai/status — whether AI is configured (so ai-chat/ai-summary can show a hint).
appsRouter.get('/:appId/ai/status', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  res.json({ data: { configured: await isAiConfigured(isNaN(appId) ? {} : { appId }) } });
});

// POST /api/apps/:appId/ai/chat — runtime AI completion for the ai-chat/ai-summary elements.
// RBAC: viewer + own aiLimiter (expensive). Context sources resolve read-only; no tools/writes.
// The client does not name the context sources, it names only its element (`pageId` + `elementId`);
// the server loads them from the stored configuration (ADR 0162) — likewise the system prompt,
// whose tokens it inserts itself (ADR 0178).
appsRouter.post(
  '/:appId/ai/chat',
  aiChatLimiter,
  requireAuth,
  requireAppAccess,
  validateBody(aiRuntimeChatSchema),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    if (!(await isAiConfigured({ appId }))) {
      throw new AppError(
        503,
        'AI_NOT_CONFIGURED',
        'AI is not configured (no LLM provider available)'
      );
    }

    const body = req.body as AiRuntimeChatInput;
    // Context sources only from the stored element configuration (ADR 0162), never from the
    // request; the model only if the element's template allows it (ADR 0172).
    const element = await runtimeAiElement(
      appId,
      body.pageId,
      body.elementId,
      CHAT_ELEMENTE,
      await sichtbareSeiten(appId, req.auth!)
    );
    const contextSources = elementContextSources(element);
    const context = buildContextTree(req, { appId, appName: '' });
    await applyAppVariables(context, appId);
    const model = allowedModel(element, body.model, context, req.auth?.isAdmin ?? false);
    applyRuntimeAiContext(context, body);
    // The system prompt only from the configuration, tokens inserted by the server (ADR 0178).
    const systemPrompt = await runtimeSystemPrompt(
      element,
      body.systemPrompt,
      context,
      req.auth?.isAdmin ?? false
    );

    // Cost record per call in `ai_run`, without wording (ADR 0176). The kind distinguishes the
    // AI fill of a table from the conversation (ADR 0180) — the same route, two uses.
    const kind = chatUsageKind(element);
    // The quota notice travels with the response (ADR 0181): the element shows “80% of today's
    // quota used” before the block comes.
    const { result, notice } = await withAiBudgetNotice(() =>
      recordRuntimeAiRun(
        { appId, username: req.auth!.username, kind, budget: 1, model },
        () =>
          runChat({
            usageKind: kind,
            messages: body.messages,
            context,
            ...(systemPrompt !== undefined ? { systemPrompt } : {}),
            ...(contextSources !== undefined ? { contextSources } : {}),
            ...(body.maxTokens !== undefined ? { maxTokens: body.maxTokens } : {}),
            ...(body.temperature !== undefined ? { temperature: body.temperature } : {}),
            ...(model ? { model } : {}),
            ...(body.sessionId ? { sessionId: body.sessionId } : {}),
          }),
        (r) => ({
          iterations: 1,
          ...(r.usage ? { usage: r.usage } : {}),
          // Never truncated silently (ADR 0496): in the run log as with the build agent (ADR 0271).
          ...(r.truncated ? { stopReason: 'output_limit' } : {}),
        })
      )
    );
    res.json({ data: { ...result, ...(notice ? { budgetNotice: notice } : {}) } });
  }
);

// POST /api/apps/:appId/ai/note-assist — AI help in the note editor (ADR 0343, Knowledge expansion M6).
// RBAC viewer + aiChatLimiter like the chat. The element must switch the help on (`aiAssist`) and
// must not be read-only; the prompt is determined by the handle on the server, the model by the
// stored configuration (`aiModel`, app variables inserted by the server) — none of this travels
// from the browser. The result goes back, never into the note: adopting it is up to the human.
appsRouter.post(
  '/:appId/ai/note-assist',
  aiChatLimiter,
  requireAuth,
  requireAppAccess,
  validateBody(aiNoteAssistSchema),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    if (!(await isAiConfigured({ appId }))) {
      throw new AppError(
        503,
        'AI_NOT_CONFIGURED',
        'AI is not configured (no LLM provider available)'
      );
    }
    const body = req.body as AiNoteAssistInput;
    const sicht = await sichtbareSeiten(appId, req.auth!);
    const element = await runtimeAiElement(appId, body.pageId, body.elementId, NOTIZ_EDITOR, sicht);
    // Whoever may only read the page (ADR 0335) does not write there — not even with AI help, which
    // would otherwise remain as a way to use up the quota via a foreign page.
    const nurLesen = sicht !== 'alle' && (sicht.nurLesen?.has(body.pageId) ?? false);
    if (
      !element ||
      nurLesen ||
      element.config?.['aiAssist'] !== true ||
      element.config?.['readOnly'] === true
    ) {
      throw new AppError(403, 'FORBIDDEN', 'This note editor does not offer writing help');
    }
    const context = buildContextTree(req, { appId, appName: '' });
    await applyAppVariables(context, appId);
    const vorlage = element.config?.['aiModel'];
    const model =
      typeof vorlage === 'string' && vorlage.trim() !== ''
        ? resolveTokens(vorlage, context).trim() || undefined
        : undefined;
    const { result, notice } = await withAiBudgetNotice(() =>
      recordRuntimeAiRun(
        { appId, username: req.auth!.username, kind: 'write', budget: 1, model },
        () =>
          assistNote({
            appId,
            mode: body.mode,
            text: body.text,
            model,
            language: body.language,
            instruction: body.instruction,
            sprache: resolveLocale(req),
          }),
        () => ({ iterations: 1 })
      )
    );
    res.json({ data: { ...result, mode: body.mode, ...(notice ? { budgetNotice: notice } : {}) } });
  }
);

// AI help in text: note editor and notebook (ADR 0385) — both only with `aiAssist` on the element.
const NOTIZ_EDITOR: ReadonlySet<string> = new Set(['note-editor', 'notebook']);

// GET /api/apps/:appId/ai/dictation/status — whether dictation is possible (ADR 0522). Says nothing about
// a page: only whether the transcription service of the bundle is there. The administration sees the reason.
appsRouter.get('/:appId/ai/dictation/status', requireAuth, requireAppAccess, async (req, res) => {
  const status = await diktatStatus();
  res.json({
    data: {
      available: status.available,
      maxSeconds: status.maxSeconds,
      ...(req.auth!.isAdmin && status.reason ? { reason: status.reason } : {}),
      ...(req.auth!.isAdmin && status.model ? { model: status.model } : {}),
    },
  });
});

// POST /api/apps/:appId/ai/dictation?pageId=&elementId=&language= — dictation (ADR 0522): the body is
// the audio of the recording, the text comes back. The same hurdle as the writing help: the element must
// carry `aiAssist` and must not be read-only. The audio goes to the service of the bundle and
// is stored nowhere; the text goes back, never into the note — inserting it is up to the human.
appsRouter.post(
  '/:appId/ai/dictation',
  aiChatLimiter,
  requireAuth,
  requireAppAccess,
  raw({ type: () => true, limit: DIKTAT_MAX_BYTES + 64 * 1024 }),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    const zahl = (name: string) => {
      const roh = req.query[name];
      return Number(Array.isArray(roh) ? roh[0] : roh);
    };
    const pageId = zahl('pageId');
    const elementId = zahl('elementId');
    if (!Number.isInteger(pageId) || !Number.isInteger(elementId)) {
      throw new AppError(400, 'BAD_REQUEST', 'pageId and elementId are required');
    }
    const sicht = await sichtbareSeiten(appId, req.auth!);
    const element = await runtimeAiElement(appId, pageId, elementId, NOTIZ_EDITOR, sicht);
    const nurLesen = sicht !== 'alle' && (sicht.nurLesen?.has(pageId) ?? false);
    if (
      !element ||
      nurLesen ||
      element.config?.['aiAssist'] !== true ||
      element.config?.['readOnly'] === true
    ) {
      throw new AppError(403, 'FORBIDDEN', 'This note editor does not offer dictation');
    }
    if (!Buffer.isBuffer(req.body)) {
      throw new AppError(400, 'BAD_REQUEST', 'The request body must be the recording');
    }
    // The person's language: from the browser, otherwise `resolveLocale` (Accept-Language, instance).
    const sprache = diktatSprache(req.query['language'], resolveLocale(req));
    const audio = req.body;
    const { result, notice } = await withAiBudgetNotice(() =>
      recordRuntimeAiRun(
        {
          appId,
          username: req.auth!.username,
          kind: 'write',
          budget: 1,
          model: config.transkriptionModel,
        },
        () =>
          transkribiere({
            appId,
            username: req.auth!.username,
            audio,
            mime: String(req.headers['content-type'] ?? ''),
            language: sprache,
          }),
        () => ({ iterations: 1 })
      )
    );
    res.json({ data: { ...result, ...(notice ? { budgetNotice: notice } : {}) } });
  }
);

// POST /api/apps/:appId/ai/council — runtime council for the `council` element (ADR 0090).
// The same RBAC/limiter as the chat: viewer + aiChatLimiter. No streaming — Core's council events
// do not survive the OpenAI chat interface over which the connection runs; the element therefore shows
// an honest waiting state instead of half-finished intermediate states.
appsRouter.post(
  '/:appId/ai/council',
  aiChatLimiter,
  requireAuth,
  requireAppAccess,
  validateBody(aiRuntimeCouncilSchema),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    if (!(await isAiConfigured({ appId }))) {
      throw new AppError(
        503,
        'AI_NOT_CONFIGURED',
        'AI is not configured (no LLM provider available)'
      );
    }

    const body = req.body as AiRuntimeCouncilInput;
    const element = await runtimeAiElement(
      appId,
      body.pageId,
      body.elementId,
      COUNCIL_ELEMENTE,
      await sichtbareSeiten(appId, req.auth!)
    );
    const context = buildContextTree(req, { appId, appName: '' });
    await applyAppVariables(context, appId);
    // The council setup only if the element configures it (ADR 0172) — `model` is required here,
    // so there is no way past the element for a non-admin.
    const model =
      allowedModel(element, body.model, context, req.auth?.isAdmin ?? false) ?? body.model;
    applyRuntimeAiContext(context, body);
    // The system prompt only from the configuration, tokens inserted by the server (ADR 0178).
    const systemPrompt = await runtimeSystemPrompt(
      element,
      body.systemPrompt,
      context,
      req.auth?.isAdmin ?? false
    );

    // Cost record in `ai_run` (ADR 0176). Core's council reports no usage over the chat
    // interface — the row then proves call, model and duration.
    const { result, notice } = await withAiBudgetNotice(() =>
      recordRuntimeAiRun(
        { appId, username: req.auth!.username, kind: 'council', budget: 1, model },
        () =>
          runCouncil({
            // The question is text (ADR 0184) — the element resolved its template in the browser.
            question: body.question,
            model,
            appId,
            // The person reads the answer — in their language (Mehrsprachigkeit AP9).
            sprache: resolveLocale(req),
            ...(systemPrompt !== undefined ? { systemPrompt } : {}),
          }),
        (r) => ({ iterations: 1, ...(r.truncated ? { stopReason: 'output_limit' } : {}) })
      )
    );
    res.json({ data: { ...result, ...(notice ? { budgetNotice: notice } : {}) } });
  }
);

// ── Element `agent` (ADR 0510): a Core agent on a page ────────────────────────────────────────────
// Which agent, which task and which variables is stated **only** in the stored configuration
// of the element (like model and system prompt of the AI elements, ADR 0172/0178) — from the request comes
// only what the person types in. The run happens on their behalf (`started_by`) and counts against
// their quota; the events (steps, tools, sub-agents) travel through as SSE.
const AGENT_ELEMENTE: ReadonlySet<string> = new Set(['agent']);
const AGENT_UEBERSICHT_ELEMENTE: ReadonlySet<string> = new Set(['agent-overview']);

function zahlAus(v: unknown): number | undefined {
  const n = typeof v === 'number' ? v : typeof v === 'string' ? Number(v) : NaN;
  return Number.isInteger(n) ? n : undefined;
}

async function agentElement(req: Request, appId: number, pageId: unknown, elementId: unknown) {
  const element = await runtimeAiElement(
    appId,
    zahlAus(pageId),
    zahlAus(elementId),
    AGENT_ELEMENTE,
    await sichtbareSeiten(appId, req.auth!)
  );
  if (!element)
    throw new AppError(400, 'BAD_REQUEST', 'pageId and elementId are missing').withMessageKey(
      'serverErrors.apps.pageElementMissing'
    );
  const agent = typeof element.config?.['agent'] === 'string' ? element.config['agent'].trim() : '';
  if (!agent)
    throw new AppError(400, 'BAD_REQUEST', 'The element names no agent').withMessageKey(
      'serverErrors.apps.elementNoAgent'
    );
  return { element, agent };
}

// POST /api/apps/:appId/agenten/lauf { pageId, elementId, eingabe? } — SSE.
appsRouter.post(
  '/:appId/agenten/lauf',
  aiChatLimiter,
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    const body = (req.body ?? {}) as { pageId?: unknown; elementId?: unknown; eingabe?: unknown };
    const { element, agent } = await agentElement(req, appId, body.pageId, body.elementId);
    const cfg = element.config ?? {};
    const context = buildContextTree(req, { appId, appName: '' });
    await applyAppVariables(context, appId);
    const isAdmin = req.auth?.isAdmin ?? false;
    const auftrag =
      typeof cfg['instruction'] === 'string' && cfg['instruction'].trim()
        ? resolveTokens(cfg['instruction'], context, isAdmin).trim()
        : '';
    const eingabe = typeof body.eingabe === 'string' ? body.eingabe.trim().slice(0, 8000) : '';
    const question = [auftrag, eingabe].filter(Boolean).join('\n\n');
    if (!question)
      throw new AppError(
        400,
        'BAD_REQUEST',
        'No task — neither instruction nor input'
      ).withMessageKey('serverErrors.apps.noTask');
    const variables: Record<string, unknown> = {};
    const roh = cfg['variables'];
    if (roh && typeof roh === 'object' && !Array.isArray(roh)) {
      for (const [k, v] of Object.entries(roh as Record<string, unknown>)) {
        variables[k] = typeof v === 'string' ? resolveTokens(v, context, isAdmin) : v;
      }
    }
    await streamWeiterreichen(req, res, agent, { question, variables }, appId);
  }
);

// GET /api/apps/:appId/agenten/info?pageId&elementId — who the agent is and whether it may run right now.
appsRouter.get('/:appId/agenten/info', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  const { agent } = await agentElement(req, appId, req.query['pageId'], req.query['elementId']);
  const { agents, agents_enabled } = await listeAgenten();
  const a = agents.find((x) => x.name === agent);
  res.json({
    data: {
      name: agent,
      vorhanden: a !== undefined,
      profil: a?.profile ?? '',
      pausiert: a?.paused ?? false,
      agentenAn: agents_enabled,
    },
  });
});

// GET /api/apps/:appId/agenten/uebersicht?pageId&elementId — one row per agent for the element
// `agent-overview` (ADR 0594): state, last and next run, what is waiting, budget. Scope and period
// are read **only** from the element's configuration; which agents the person sees is decided
// by `agentenUmfang` — the same rows as the data source `agent-metrics`. Without Core: empty.
appsRouter.get('/:appId/agenten/uebersicht', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  const element = await runtimeAiElement(
    appId,
    zahlAus(req.query['pageId']),
    zahlAus(req.query['elementId']),
    AGENT_UEBERSICHT_ELEMENTE,
    await sichtbareSeiten(appId, req.auth!)
  );
  if (!element)
    throw new AppError(400, 'BAD_REQUEST', 'pageId and elementId are missing').withMessageKey(
      'serverErrors.apps.pageElementMissing'
    );
  const context = buildContextTree(req, { appId, appName: '' });
  const isAdmin = req.auth?.isAdmin ?? false;
  const wahl = await mitAppSlug(
    agentenQuelle(
      { agentScope: element.config?.['scope'], days: element.config?.['days'] },
      { context, isAdmin }
    ),
    appId
  );
  const person = { username: req.auth!.username, isAdmin };
  if (!wahl.alle && !wahl.appSlug) {
    res.json({ data: { verfuegbar: true, agenten: [] } });
    return;
  }
  try {
    const agenten = (await agentenZeilen(person, wahl, wahl.days)) ?? [];
    res.json({ data: { verfuegbar: true, agenten } });
  } catch (err) {
    if (ohneCore(err)) {
      res.json({ data: { verfuegbar: false, agenten: [] } });
      return;
    }
    throw err;
  }
});

// GET /api/apps/:appId/agenten/laeufe?pageId&elementId — the own runs of this agent (an
// admin or app manager: all).
appsRouter.get('/:appId/agenten/laeufe', requireAuth, requireAppAccess, async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  const { agent } = await agentElement(req, appId, req.query['pageId'], req.query['elementId']);
  const alle = req.auth!.isAdmin || (await stufeIn(appId, req.auth!)) === 'admin';
  const laeufe = await coreAgenten<Array<Record<string, unknown>>>(
    `/agents/${encodeURIComponent(agent)}/runs?limit=50`,
    { person: req.auth!.username }
  );
  res.json({
    data: laeufe
      .filter((l) => alle || l['started_by'] === req.auth!.username)
      .slice(0, 20)
      .map((l) => ({
        id: l['id'],
        frage: l['question'],
        antwort: l['answer'],
        status: l['status'],
        startedBy: l['started_by'],
        createdAt: l['created_at'],
        dauerMs: l['duration_ms'],
      })),
  });
});

// POST /api/apps/:appId/agenten/laeufe/:runId/bewertung { pageId, elementId, wert: 1 | -1 | null }
// — feedback on the result (Core ADR-119, ADR 0598). Only the person who started the run gives it,
// and only for a run of the element's agent; the Core counts it per agent, never per person.
appsRouter.post(
  '/:appId/agenten/laeufe/:runId/bewertung',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    const runId = strParam(req.params['runId'] as string | string[] | undefined) ?? '';
    const body = (req.body ?? {}) as { pageId?: unknown; elementId?: unknown; wert?: unknown };
    if (body.wert !== 1 && body.wert !== -1 && body.wert !== null) {
      throw new AppError(400, 'BAD_REQUEST', '`wert` must be 1, -1 or null').withMessageKey(
        'serverErrors.apps.bewertungWert'
      );
    }
    const { agent } = await agentElement(req, appId, body.pageId, body.elementId);
    const lauf = await coreAgenten<{ agent?: string; started_by?: string | null }>(
      `/agent-runs/${encodeURIComponent(runId)}`,
      { person: req.auth!.username }
    ).catch(() => null);
    // Whoever did not start this run of this agent does not see it here — no oracle.
    if (!lauf || lauf.agent !== agent || lauf.started_by !== req.auth!.username) {
      throw new AppError(404, 'NOT_FOUND', 'Run not found');
    }
    const r = await coreAgenten<{ run_id: string; rating: number | null }>(
      `/agent-runs/${encodeURIComponent(runId)}/rating`,
      { method: 'POST', body: { rating: body.wert }, person: req.auth!.username }
    );
    res.json({ data: { runId: r.run_id, wert: r.rating } });
  }
);

// POST /api/apps/:appId/agenten/laeufe/:runId/abbrechen — as in Oversight (starter,
// responsible person, admin).
appsRouter.post(
  '/:appId/agenten/laeufe/:runId/abbrechen',
  requireAuth,
  requireAppAccess,
  async (req, res) => {
    const runId = strParam(req.params['runId'] as string | string[] | undefined);
    await agentenLaufAbbrechen(runId, req.auth!);
    res.json({ data: { runId, abgebrochen: true } });
  }
);

// POST /api/apps/:appId/ai/chat/stream — like /ai/chat, but streams text deltas via SSE (point 4b).
// The same RBAC/validation/limiter; guards run before the SSE headers are set (so that AppError can still
// be answered by the errorHandler). After the headers are sent, errors travel as `data:{error}`.
appsRouter.post(
  '/:appId/ai/chat/stream',
  aiChatLimiter,
  requireAuth,
  requireAppAccess,
  validateBody(aiRuntimeChatSchema),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    if (!(await isAiConfigured({ appId }))) {
      throw new AppError(
        503,
        'AI_NOT_CONFIGURED',
        'AI is not configured (no LLM provider available)'
      );
    }

    const body = req.body as AiRuntimeChatInput;
    // Context sources only from the stored element configuration (ADR 0162), never from the
    // request; the model only if the element's template allows it (ADR 0172).
    const element = await runtimeAiElement(
      appId,
      body.pageId,
      body.elementId,
      CHAT_ELEMENTE,
      await sichtbareSeiten(appId, req.auth!)
    );
    const contextSources = elementContextSources(element);
    const context = buildContextTree(req, { appId, appName: '' });
    await applyAppVariables(context, appId);
    const model = allowedModel(element, body.model, context, req.auth?.isAdmin ?? false);
    applyRuntimeAiContext(context, body);
    // The system prompt only from the configuration, tokens inserted by the server (ADR 0178).
    const systemPrompt = await runtimeSystemPrompt(
      element,
      body.systemPrompt,
      context,
      req.auth?.isAdmin ?? false
    );

    // Check the quota **before** the SSE headers (ADR 0181): afterwards the error handler
    // can no longer set a status, and the block would come as a 200 with an error in the stream — unlike with
    // `/ai/chat`. The facade checks once more on the call anyway; this is the same check,
    // just early enough for a real 429.
    const kind = chatUsageKind(element);
    await assertWithinAiBudget({ kind, appId });

    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // disable proxy buffering (matches the SSE nginx block)
    res.flushHeaders?.();

    const send = (obj: unknown) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    try {
      // Cost record in `ai_run`, without wording (ADR 0176).
      const { result, notice } = await withAiBudgetNotice(() =>
        recordRuntimeAiRun(
          { appId, username: req.auth!.username, kind, budget: 1, model },
          () =>
            runChatStream(
              {
                usageKind: kind,
                messages: body.messages,
                context,
                ...(systemPrompt !== undefined ? { systemPrompt } : {}),
                ...(contextSources !== undefined ? { contextSources } : {}),
                ...(body.maxTokens !== undefined ? { maxTokens: body.maxTokens } : {}),
                ...(body.temperature !== undefined ? { temperature: body.temperature } : {}),
                ...(model ? { model } : {}),
                ...(body.sessionId ? { sessionId: body.sessionId } : {}),
              },
              (delta) => send({ delta })
            ),
          (r) => ({
            iterations: 1,
            ...(r.usage ? { usage: r.usage } : {}),
            ...(r.truncated ? { stopReason: 'output_limit' } : {}),
          })
        )
      );
      send({
        done: true,
        reply: result.reply,
        // The answer ended at the output limit (ADR 0496) — the element says so below it.
        ...(result.truncated ? { truncated: true } : {}),
        ...(result.usage ? { usage: result.usage } : {}),
        ...(notice ? { budgetNotice: notice } : {}),
        // The sources travel in the final frame: without them the answer stands without origin,
        // and the “Remember this” button would have nothing to cite (Core ADR-026).
        ...(result.sources !== undefined ? { sources: result.sources } : {}),
      });
    } catch (err) {
      // Code and details travel along so that the element can explain a quota block in the
      // user's language instead of only showing the server text (ADR 0181).
      send({
        error: err instanceof Error ? err.message : String(err),
        ...(err instanceof AppError ? { code: err.code, details: err.details } : {}),
      });
    } finally {
      res.end();
    }
  }
);

// GET /api/apps/:appId/ai/agent/tools — the skill tools currently available to the runtime agent
// (one per active skill-provided macro step). RBAC editor: the tools have side effects.
appsRouter.get('/:appId/ai/agent/tools', requireAuth, requireRole('editor'), async (req, res) => {
  const appId = parseIntParam(req.params['appId']);
  if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
  const tools = await buildSkillTools();
  res.json({
    data: tools.map((t) => ({
      name: t.definition.name,
      description: t.definition.description,
      skillKey: t.skillKey,
    })),
  });
});

// POST /api/apps/:appId/ai/agent — skill-fed runtime agent (Agentic Low Code, Stufe D / AL8).
// The tool-set is composed at runtime from the installed, active skills; each tool call runs a
// skill macro through the action engine (AL3 capability-gated + audit-logged + dry-run capable).
// RBAC editor + own aiLimiter; no raw-write path.
appsRouter.post(
  '/:appId/ai/agent',
  aiChatLimiter,
  requireAuth,
  requireRole('editor'),
  validateBody(aiAgentRunSchema),
  async (req, res) => {
    const appId = parseIntParam(req.params['appId']);
    if (isNaN(appId)) throw new AppError(400, 'BAD_REQUEST', 'Invalid appId');
    if (!(await isAiConfigured({ appId }))) {
      throw new AppError(
        503,
        'AI_NOT_CONFIGURED',
        'AI is not configured (no LLM provider available)'
      );
    }

    const body = req.body as AiAgentRunInput;
    const context = buildContextTree(req, { appId, appName: '' });
    await applyAppVariables(context, appId);
    if (body.params) Object.assign(context.params, body.params);
    if (body.flow) Object.assign(context.flow, body.flow);

    const tools = await buildSkillTools();
    // Cost record in `ai_run` (ADR 0176): usage across all turns, tools only by name —
    // what they did is in the audit of the skill macros anyway.
    const { result, notice } = await withAiBudgetNotice(() =>
      recordRuntimeAiRun(
        {
          appId,
          username: req.auth!.username,
          kind: 'skill',
          budget: RUNTIME_AGENT_MAX_ITERATIONS,
        },
        () =>
          runSkillAgent(body.messages, tools, {
            appId,
            username: req.auth!.username,
            isAdmin: false, // runtime user: no raw-SQL token syntax even for an admin-role caller
            context,
            ...(body.dryRun !== undefined ? { dryRun: body.dryRun } : {}),
          }),
        (r) => ({
          iterations: r.iterations,
          toolCalls: r.toolCalls.map((c) => ({ name: c.name, input: null })),
          ...(r.stopReason ? { stopReason: r.stopReason } : {}),
          ...(r.usage ? { usage: r.usage } : {}),
        })
      )
    );
    res.json({ data: { ...result, ...(notice ? { budgetNotice: notice } : {}) } });
  }
);

// GET /api/apps/:appId/pages/:slug — load a single page with data
appsRouter.get('/:appId/pages/:slug', requireAuth, requireAppAccess, async (req, res) => {
  const appIdRaw = req.params['appId'];
  const slug = req.params['slug'];
  const appId = parseInt(Array.isArray(appIdRaw) ? (appIdRaw[0] ?? '') : (appIdRaw ?? ''), 10);
  const resolvedSlug = Array.isArray(slug) ? (slug[0] ?? '') : (slug ?? '');

  if (isNaN(appId) || !resolvedSlug) {
    throw new AppError(400, 'BAD_REQUEST', 'Invalid appId or slug');
  }

  const context = buildContextTree(req, { appId, appName: '' });
  const isAdmin = req.auth?.isAdmin ?? false;
  const collectDebug = isAdmin && req.query['debug'] === '1';

  // Interactive path: deferrable sources (`api`) do not block the load — the viewer
  // fetches them via `/resolve` afterwards (ADR 0097). A page the user may not see does not exist
  // for them (404, ADR 0330).
  const data = await loadPage(appId, resolvedSlug, context, isAdmin, collectDebug, {
    deferSlowSources: true,
    sicht: await sichtbareSeiten(appId, req.auth!),
  });
  res.json({ data });
});

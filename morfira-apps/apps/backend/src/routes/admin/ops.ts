import {
  startAiRun,
  finishAiRun,
  rateAiRun,
  ratingsForConversation,
  listAiRuns,
  getAiRun,
  laufZuruecknehmbarFuer,
  linkAiRunConversation,
} from '../../services/ai/ai-runs.js';
import { buildSystemPrompt } from '../../services/ai/system-prompt.js';
import { betriebsSprache } from '../../services/texte/index.js';
import { runInAiRun } from '../../services/ai/cost-bearer.js';
import { runInDatenLauf } from '../../services/records/daten-lauf.js';
import { laeufeMitKennung } from '../../services/monitoring-service.js';
import { KENNUNG_FORM } from '../../services/request-context.js';
import { resolveLocale } from '../../middleware/auth.js';
import {
  laufAenderungen,
  laufRuecknehmen,
  type LaufAenderungen,
} from '../../services/records/lauf-ruecknahme.js';
import { isAiBudgetExhausted } from '../../services/ai/ai-budget.js';
import { Router, type Request } from 'express';
import { SchemaLossError, schemaLossConflict } from '../../services/records/ddl.js';
import {
  aiLimiter,
  validateBody,
  AppError,
  pool,
  appBundleSchema,
  aiChatSchema,
  createTemplateSchema,
  buildTemplateShare,
  readTemplateFile,
  getMonitoringOverview,
  getRunDetail,
  parseRange,
  exportApp,
  buendelFuerAussen,
  importApp,
  loadGlobalSecretKeys,
  runAgent,
  agentBudget,
  diffAppBundles,
  createAppVersionFromSnapshot,
  restoreAppVersion,
  isAiConfigured,
  listAvailableModels,
  getDefaultModel,
  setDefaultModel,
  getFunctionDefaultModels,
  setFunctionDefaultModel,
  isAiFunctionKey,
  AI_FUNCTION_KEYS,
  AI_FUNCTION_INHERITS,
  audit,
  parseId,
  isUniqueViolation,
} from './shared.js';
import type { AiModelOption } from './shared.js';
import {
  captureFactoryState,
  diffAgainstFactory,
  getFactoryState,
  resetPagesToFactory,
} from '../../services/factory-state.js';
import type { AppBundle, AiChatInput, CreateTemplateInput } from './shared.js';
import {
  BESTANDTEILE_IN_DER_VERWALTUNG,
  appearanceSchema,
  templateBundleSchema,
  type Appearance,
} from '@morfira/zod-schemas';
import { vorlageAlsAppBuendel } from '../../services/vorlage-anlegen.js';
import { toCsv } from '../../services/csv.js';
import { listEvents } from '../../services/events/event-log.js';
import {
  appDesFadens,
  appendTurn,
  conversationInOtherScope,
  fadenAnApp,
  deleteConversation,
  getConversation,
  listConversations,
  type StoredChatMessage,
} from '../../services/ai/conversations.js';
import { exportAppToDir, importAppFromDir, gitPush, gitPull } from '../../services/git-sync.js';
import { buildTemplatePreview } from '../../services/template-preview.js';
import { freiesAppKuerzel } from '../../services/app-kuerzel.js';
import { buildImportPreview, type ImportOrigin } from '../../services/import-vertrauen.js';
import { droppedSampleValues } from '../../services/beispieldaten.js';
import { instanzHeute } from '../../services/records/demo-daten.js';
import { config } from '../../config.js';
import { exportAppPackage, importAppPackage } from '../../services/app-package.js';
import { receiveToTempFile } from '../../services/upload-temp.js';
import { logger } from '../../logger.js';
import { heartbeat, leave } from '../../services/collab/presence.js';
import {
  getBranding,
  setBranding,
  MAX_IDLE_MINUTES,
  isSafeLogoUrl,
  APP_SWITCHER_MODES,
} from '../../services/instance-settings.js';
import {
  FEATURE_KEYS,
  getFeatureFlags,
  setFeatureFlags,
  type FeatureFlags,
} from '../../services/feature-flags.js';
import type { Sitzung } from '../../services/ai/tools.js';
import { sitzungAus } from '../../services/ai/tools-blick.js';

export const opsRouter = Router();

/**
 * GET /api/admin/app-templates — template list for the gallery.
 *
 * Returns, alongside the metadata row, a preview **derived** from the bundle (pages, building blocks,
 * collections, number of sample records, layout sketch — `services/template-preview.ts`). Without
 * it the gallery showed only name + description, and nobody could see whether a template
 * has substance or is an empty shell. The bundle itself still does not travel along: it is
 * large, and the list does not need it.
 */
opsRouter.get('/app-templates', async (req, res) => {
  const result = await pool.query<{
    id: number;
    name: string;
    description: string | null;
    category: string;
    created_by: string | null;
    created_at: string;
    bundle: unknown;
  }>(
    'SELECT id, name, description, category, created_by, created_at, bundle FROM app.app_template ORDER BY category, name'
  );
  // Page titles of the preview in the reader's language (ADR 0026).
  const locale = resolveLocale(req);
  const data = result.rows.map(({ bundle, ...meta }) => {
    // A template with a broken bundle must not bring down the whole gallery — it then appears
    // without a preview instead of not at all (instantiation validates again anyway).
    const parsed = templateBundleSchema.safeParse(bundle);
    return { ...meta, preview: parsed.success ? buildTemplatePreview(parsed.data, locale) : null };
  });
  res.json({ data });
});

// POST /api/admin/app-templates — save an existing app as a reusable template
opsRouter.post('/app-templates', validateBody(createTemplateSchema), async (req, res) => {
  const { appId, name, description, category } = req.body as CreateTemplateInput;
  // To the outside without read confirmations (ADR 0444, second round N1).
  const bundle = buendelFuerAussen(await exportApp(appId)); // throws AppError(404) if the app is gone
  const result = await pool.query<{ id: number }>(
    `INSERT INTO app.app_template (name, description, category, bundle, created_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [name, description ?? null, category, JSON.stringify(bundle), req.auth!.username]
  );
  const id = result.rows[0]!.id;
  await audit({
    username: req.auth!.username,
    action: 'create',
    objectType: 'app_template',
    objectId: id,
    after: { name, category },
  });
  res.status(201).json({ data: { id } });
});

// GET /api/admin/app-templates/:id/share — portable, versioned, integrity-checked template share file (N6)
opsRouter.get('/app-templates/:id/share', async (req, res) => {
  const id = parseId(req.params['id']);
  const found = await pool.query<{
    name: string;
    description: string | null;
    category: string;
    bundle: unknown;
  }>('SELECT name, description, category, bundle FROM app.app_template WHERE id = $1', [id]);
  const row = found.rows[0];
  if (!row) throw new AppError(404, 'TEMPLATE_NOT_FOUND', 'Template not found');
  // The share file keeps both languages of a shipped template (Mehrsprachigkeit AP5d).
  const bundle = templateBundleSchema.parse(row.bundle);
  const share = buildTemplateShare(
    { name: row.name, description: row.description, category: row.category },
    bundle,
    config.suiteVersion
  );
  res.json({ data: share });
});

/**
 * POST /api/admin/app-templates/import/preview — what a template file brings along, before it goes
 * into the library (ADR 0638); creates nothing.
 *
 * A route of its own and not the preview of an app bundle: a template may name its data model in two
 * languages, which the strict app schema rejects — every shipped template shared as a file failed
 * there. The bundle takes the way of the instantiation (`vorlageAlsAppBuendel`), so the preview shows
 * the app as this person would get it. On top come the version of the file, the settings this version
 * does not know, and the sample values that do not fit.
 */
opsRouter.post('/app-templates/import/preview', async (req, res) => {
  const { share, version, unknownSettings } = readTemplateFile(req.body, config.suiteVersion);
  const locale = resolveLocale(req);
  const bundle = await vorlageAlsAppBuendel(share.bundle, () => locale);
  const preview = buildImportPreview(bundle, 'file', await loadGlobalSecretKeys(), locale);
  res.json({
    data: {
      ...preview,
      deactivations: [
        ...preview.deactivations,
        ...droppedSampleValues(bundle, await instanzHeute()),
      ],
      // The library takes any number of templates of one name, and creating an app from it picks a free
      // short name — an app that already has it is no obstacle here.
      slugTaken: false,
      template: { name: share.name, category: share.category },
      version,
      unknownSettings,
    },
  });
});

// POST /api/admin/app-templates/import — import a shared template file into the library (N6). Read by
// the same function as the preview (ADR 0638): checksum over the file as it is, then the schema.
opsRouter.post('/app-templates/import', async (req, res) => {
  const { share, version, unknownSettings } = readTemplateFile(req.body, config.suiteVersion);
  const result = await pool.query<{ id: number }>(
    `INSERT INTO app.app_template (name, description, category, bundle, created_by)
     VALUES ($1, $2, $3, $4, $5) RETURNING id`,
    [
      share.name,
      share.description ?? null,
      share.category,
      JSON.stringify(share.bundle),
      req.auth!.username,
    ]
  );
  const id = result.rows[0]!.id;
  await audit({
    username: req.auth!.username,
    action: 'import',
    objectType: 'app_template',
    objectId: id,
    after: {
      name: share.name,
      category: share.category,
      version: version.file,
      ...(unknownSettings.length > 0 ? { unknownSettings } : {}),
    },
  });
  res.status(201).json({ data: { id, name: share.name, version, unknownSettings } });
});

// POST /api/admin/app-templates/:id/instantiate?slug= — create a new app from the template
opsRouter.post('/app-templates/:id/instantiate', async (req, res) => {
  const id = parseId(req.params['id']);
  const slugRaw = req.query['slug'];
  const slug = typeof slugRaw === 'string' && slugRaw.length > 0 ? slugRaw : undefined;

  const found = await pool.query<{ bundle: unknown }>(
    'SELECT bundle FROM app.app_template WHERE id = $1',
    [id]
  );
  const row = found.rows[0];
  if (!row) throw new AppError(404, 'TEMPLATE_NOT_FOUND', 'Template not found');

  // Data model and sample rows in the language the person sees, pages bilingual (AP5d).
  const bundle = await vorlageAlsAppBuendel(row.bundle, () => resolveLocale(req));
  // Without an explicit slug the first free one — a template can thus be adopted several times.
  const created = await importApp(bundle, {
    slug: slug ?? (await freiesAppKuerzel(pool, bundle.application.slug)),
    username: req.auth!.username,
  });
  await audit({
    appId: created.appId,
    username: req.auth!.username,
    action: 'instantiate_template',
    objectType: 'application',
    objectId: created.appId,
    // A template can come from a foreign file (N6 import) — it runs through the same
    // rule as an app import, and the log names what arrived deactivated (ADR 0174).
    after: {
      templateId: id,
      slug: created.slug,
      deactivated: created.deactivated,
      ...(created.schemaRewrite ? { schemaRewrite: created.schemaRewrite } : {}),
      ...(created.pathRewrite ? { pathRewrite: created.pathRewrite } : {}),
    },
  });
  res.status(201).json({ data: created });
});

// DELETE /api/admin/app-templates/:id
opsRouter.delete('/app-templates/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query('DELETE FROM app.app_template WHERE id = $1 RETURNING id', [id]);
  if (result.rows.length === 0) throw new AppError(404, 'TEMPLATE_NOT_FOUND', 'Template not found');
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'app_template',
    objectId: id,
  });
  res.status(204).end();
});

// ── Monitoring / Observability (R8) ───────────────────────────────────────────

// GET /api/admin/monitoring?range=1h|24h|7d|30d&appId= — aggregated, read-only ops view over the
// existing run/audit tables + live SSE. `appId` narrows the action-scoped data; workflows are
// cross-app and only appear in the unfiltered global view.
opsRouter.get('/monitoring', async (req, res) => {
  const range = parseRange(
    Array.isArray(req.query['range']) ? req.query['range'][0] : req.query['range']
  );
  const appIdRaw = Array.isArray(req.query['appId']) ? req.query['appId'][0] : req.query['appId'];
  const appId =
    typeof appIdRaw === 'string' && appIdRaw && !isNaN(Number(appIdRaw)) ? Number(appIdRaw) : null;

  res.json({ data: await getMonitoringOverview(range, appId) });
});

// GET /api/admin/monitoring/runs?rid=<identifier> — the runs that carry this identifier (ADR 0466): the
// target of the jump from traces and agent runs of Core back to Morfira. Only a well-formed
// identifier is searched for (the same shape as middleware and Core).
opsRouter.get('/monitoring/runs', async (req, res) => {
  const rid = Array.isArray(req.query['rid']) ? req.query['rid'][0] : req.query['rid'];
  if (typeof rid !== 'string' || !KENNUNG_FORM.test(rid)) {
    throw new AppError(400, 'BAD_REQUEST', 'rid has an unexpected shape');
  }
  res.json({ data: await laeufeMitKennung(rid) });
});

// GET /api/admin/monitoring/runs/:kind/:id — drill-down: one run with its per-step results.
opsRouter.get('/monitoring/runs/:kind/:id', async (req, res) => {
  const kindRaw = Array.isArray(req.params['kind']) ? req.params['kind'][0] : req.params['kind'];
  if (kindRaw !== 'action' && kindRaw !== 'workflow') {
    throw new AppError(400, 'BAD_REQUEST', 'kind must be "action" or "workflow"');
  }
  const detail = await getRunDetail(kindRaw, parseId(req.params['id']), { isAdmin: true });
  if (!detail) throw new AppError(404, 'NOT_FOUND', 'Run not found');
  res.json({ data: detail });
});

// ── Audit-Log (Phase 14 / V6) ─────────────────────────────────────────────────

// GET /api/admin/apps/:appId/audit[?objectType=a,b&objectId=x] — recent audit entries for an app.
// The filters feed the “Verlauf” (history) tab of the “Datenbank” (database) workspace: a table via
// `objectId` (its name, since ADR 0229) and the kinds under which its changes are recorded.
opsRouter.get('/apps/:appId/audit', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const rawTypes = typeof req.query['objectType'] === 'string' ? req.query['objectType'] : '';
  const objectTypes = rawTypes
    .split(',')
    .map((x) => x.trim())
    .filter((x) => x.length > 0);
  const objectId = typeof req.query['objectId'] === 'string' ? req.query['objectId'] : null;
  const result = await pool.query(
    `SELECT id, username, action, object_type, object_id, before, after, created_at, run_id,
            verantwortlich, ausfuehrend
     FROM app.audit_log
     WHERE app_id = $1
       AND (cardinality($2::text[]) = 0 OR object_type = ANY($2::text[]))
       AND ($3::text IS NULL OR object_id = $3)
     ORDER BY created_at DESC LIMIT 100`,
    [appId, objectTypes, objectId]
  );
  res.json({ data: result.rows });
});

// GET /api/admin/events?appId=&limit= — persistent event log (P3.8r), newest first. Read-only
// observability over the server event stream (webhook:received, resource:uploaded, action:* …).
opsRouter.get('/events', async (req, res) => {
  const appIdRaw = req.query['appId'];
  const appId = appIdRaw !== undefined ? parseInt(String(appIdRaw), 10) : NaN;
  const limitRaw = req.query['limit'];
  const limit = limitRaw !== undefined ? parseInt(String(limitRaw), 10) : 100;
  const events = await listEvents(
    Number.isNaN(appId) ? null : appId,
    Number.isNaN(limit) ? 100 : limit
  );
  res.json({ data: events });
});

// Live presence (collaboration option 1): “who has this object open in the editor”. POST = heartbeat
// (reports/renews + returns the current viewer list), DELETE = leave. type ∈ {page, action}.
function presenceTypeOf(raw: unknown): 'page' | 'action' {
  const t = Array.isArray(raw) ? raw[0] : raw;
  if (t !== 'page' && t !== 'action')
    throw new AppError(400, 'BAD_REQUEST', 'Invalid presence type');
  return t;
}
opsRouter.post('/presence/:type/:id', (req, res) => {
  const type = presenceTypeOf(req.params['type']);
  const present = heartbeat(type, parseId(req.params['id']), req.auth!.username);
  res.json({ data: present });
});
opsRouter.delete('/presence/:type/:id', (req, res) => {
  leave(presenceTypeOf(req.params['type']), parseId(req.params['id']), req.auth!.username);
  res.status(204).end();
});

// GET /api/admin/apps/:appId/audit.csv — audit trail as a CSV download (idea 7, governance/compliance).
// File response (no { data } wrapper) — a deliberate, documented exception analogous to file exports.
opsRouter.get('/apps/:appId/audit.csv', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const result = await pool.query(
    `SELECT id, created_at, username, verantwortlich, ausfuehrend, action, object_type, object_id, before, after
     FROM app.audit_log WHERE app_id = $1 ORDER BY created_at DESC LIMIT 10000`,
    [appId]
  );
  const csv = toCsv(result.rows as Record<string, unknown>[], [
    { key: 'id', header: 'id' },
    { key: 'created_at', header: 'created_at' },
    { key: 'username', header: 'username' },
    { key: 'action', header: 'action' },
    { key: 'object_type', header: 'object_type' },
    { key: 'object_id', header: 'object_id' },
    { key: 'before', header: 'before' },
    { key: 'after', header: 'after' },
  ]);
  res.setHeader('Content-Type', 'text/csv; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="audit-app-${appId}.csv"`);
  res.send(csv);
});

// ── Factory state (ADR 0066) ─────────────────────────────────────────────────
// The designated shipped state of an app and the return path to it — whole or page by page.

// GET /api/admin/apps/:appId/factory — deviation report against the factory state
opsRouter.get('/apps/:appId/factory', async (req, res) => {
  const appId = parseId(req.params['appId']);
  res.json({ data: await diffAgainstFactory(appId) });
});

// POST /api/admin/apps/:appId/factory — lock the CURRENT state as the factory state.
// Deliberately a separate, explicit step: whoever triggers it declares the present state the
// new starting point — the old return path is no longer designated afterwards.
opsRouter.post('/apps/:appId/factory', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const title = String((req.body as { title?: unknown }).title ?? '').trim() || undefined;
  const result = await captureFactoryState(appId, req.auth!.username, title);
  await audit({
    appId,
    username: req.auth!.username,
    action: 'capture_factory',
    objectType: 'application_version',
    objectId: result.versionId,
  });
  res.status(201).json({ data: result });
});

// POST /api/admin/apps/:appId/factory/reset { scope: 'app' | 'pages', slugs?: [] }
// `app` restores the whole state (via the existing restore path, which creates a
// backup version beforehand); `pages` resets only the named pages and leaves all other
// customizations in place — the case the mechanism exists for.
opsRouter.post('/apps/:appId/factory/reset', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const body = req.body as { scope?: unknown; slugs?: unknown };
  const scope = body.scope === 'pages' ? 'pages' : 'app';

  if (scope === 'pages') {
    const slugs = Array.isArray(body.slugs) ? body.slugs.map((s) => String(s)) : [];
    if (slugs.length === 0) throw new AppError(400, 'BAD_REQUEST', 'slugs (array) is required');
    const result = await resetPagesToFactory(appId, slugs);
    await audit({
      appId,
      username: req.auth!.username,
      action: 'reset_factory',
      objectType: 'application_page',
      after: { scope, reset: result.reset, missing: result.missing },
    });
    res.json({ data: { scope, ...result } });
    return;
  }

  const factory = await getFactoryState(appId);
  if (!factory)
    throw new AppError(404, 'NOT_FOUND', 'This app has no factory state').withMessageKey(
      'serverErrors.ops.noFactoryState'
    );
  let restored;
  try {
    restored = await restoreAppVersion(
      appId,
      factory.id,
      req.auth!.username,
      'Vor dem Zurücksetzen auf den Werkszustand',
      (body as { confirmLoss?: unknown }).confirmLoss === true
    );
  } catch (err) {
    if (err instanceof SchemaLossError) throw schemaLossConflict(err);
    throw err;
  }
  await audit({
    appId,
    username: req.auth!.username,
    action: 'reset_factory',
    objectType: 'application',
    after: { scope, ...restored },
  });
  res.json({ data: { scope, ...restored } });
});

// ── App Export / Import (Phase 15) ────────────────────────────────────────────

/** Largest acceptable app with data (ZIP). */
const MAX_APP_PACKAGE_BYTES = 2 * 1024 ** 3;

// GET /api/admin/apps/:appId/export — serialize the whole app as a JSON bundle (no secrets)
opsRouter.get('/apps/:appId/export', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const bundle = buendelFuerAussen(await exportApp(appId));
  res.json({ data: bundle });
});

/**
 * Origin of an import from the request (ADR 0174): only an explicit `origin=factory` — which the
 * operations scripts of the factory bundles set — switches off the bolt. Everything else, even a
 * typo, is a file.
 */
function importOrigin(raw: unknown): ImportOrigin {
  const value = Array.isArray(raw) ? raw[0] : raw;
  return value === 'factory' ? 'factory' : 'file';
}

// POST /api/admin/apps/import/preview — what a bundle brings along and what the import stores
// deactivated; creates nothing. The UI shows this before the import for confirmation.
opsRouter.post('/apps/import/preview', validateBody(appBundleSchema), async (req, res) => {
  const bundle = req.body as AppBundle;
  const [globalKeys, existing] = await Promise.all([
    loadGlobalSecretKeys(),
    pool.query('SELECT 1 FROM app.application WHERE slug = $1', [bundle.application.slug]),
  ]);
  res.json({
    data: {
      ...buildImportPreview(
        bundle,
        importOrigin(req.query['origin']),
        globalKeys,
        resolveLocale(req)
      ),
      slugTaken: existing.rows.length > 0,
    },
  });
});

// POST /api/admin/apps/import?slug=… — create a new app from a bundle (transactional, ID-remapped)
opsRouter.post('/apps/import', validateBody(appBundleSchema), async (req, res) => {
  const bundle = req.body as AppBundle;
  const slugQuery = req.query['slug'];
  const slug = Array.isArray(slugQuery) ? slugQuery[0] : slugQuery;
  const origin = importOrigin(req.query['origin']);

  try {
    const result = await importApp(bundle, {
      ...(typeof slug === 'string' && slug ? { slug } : {}),
      username: req.auth!.username,
      origin,
    });
    await audit({
      appId: result.appId,
      username: req.auth!.username,
      action: 'import',
      objectType: 'application',
      objectId: result.slug,
      after: {
        pages: bundle.pages.length,
        origin,
        deactivated: result.deactivated,
        ...(result.schemaRewrite ? { schemaRewrite: result.schemaRewrite } : {}),
        ...(result.pathRewrite ? { pathRewrite: result.pathRewrite } : {}),
      },
    });
    res.status(201).json({ data: result });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new AppError(
        409,
        'CONFLICT',
        `An app with that slug already exists — pass a different ?slug`
      );
    }
    throw err;
  }
});

// POST /api/admin/apps/:appId/export/package — the app **with data** as a ZIP (ADR 0241): manifest,
// bundle and JSON lines per table, streamed from a consistent snapshot. An outflow of
// personal data — logged with tables and row counts.
opsRouter.post('/apps/:appId/export/package', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const slug = await pool.query<{ slug: string }>(
    'SELECT slug FROM app.application WHERE id = $1',
    [appId]
  );
  if (!slug.rows[0]) throw new AppError(404, 'NOT_FOUND', 'App not found');
  res.setHeader('Content-Type', 'application/zip');
  res.setHeader(
    'Content-Disposition',
    `attachment; filename="morfira-${slug.rows[0].slug}-mit-daten.zip"`
  );
  try {
    await exportAppPackage(appId, res, req.auth!.username);
  } catch (err) {
    // The headers are already on their way — a JSON error response would no longer work. Abort,
    // so that the browser does not save a half file as finished.
    logger.error({ err, appId }, 'App package export failed');
    res.destroy(err instanceof Error ? err : new Error(String(err)));
  }
});

// POST /api/admin/apps/import/package?slug=…&origin=… — create an app **with data** from a ZIP
// (ADR 0241). The body is the ZIP itself; it flows into a temporary file, not into
// memory (past the JSON limit of 1 MB). Data all or nothing — otherwise no app.
opsRouter.post('/apps/import/package', async (req, res) => {
  const slugQuery = req.query['slug'];
  const slug = Array.isArray(slugQuery) ? slugQuery[0] : slugQuery;
  const origin = importOrigin(req.query['origin']);
  const upload = await receiveToTempFile(req, MAX_APP_PACKAGE_BYTES);
  try {
    const result = await importAppPackage(upload.file, {
      ...(typeof slug === 'string' && slug ? { slug } : {}),
      username: req.auth!.username,
      origin,
    });
    res.status(201).json({ data: result });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new AppError(
        409,
        'CONFLICT',
        'An app with that slug already exists — pass a different ?slug'
      );
    }
    throw err;
  } finally {
    await upload.cleanup();
  }
});

// POST /api/admin/apps/:appId/git/export { directory } — writes the app bundle as a canonical
// JSON file (<slug>.json) into a directory that the operator versions with git (P3.7r).
opsRouter.post('/apps/:appId/git/export', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const directory = String((req.body as { directory?: unknown }).directory ?? '').trim();
  if (!directory) throw new AppError(400, 'BAD_REQUEST', 'directory is required');
  const result = await exportAppToDir(appId, directory);
  await audit({
    appId,
    username: req.auth!.username,
    action: 'export',
    objectType: 'application',
    after: { gitFile: result.file },
  });
  res.json({ data: result });
});

// POST /api/admin/git/import { directory, filename, slug? } — creates an app from a canonical
// bundle file in the directory (e.g. after a git pull). Top-level path (no appId yet).
opsRouter.post('/git/import', async (req, res) => {
  const body = req.body as { directory?: unknown; filename?: unknown; slug?: unknown };
  const directory = String(body.directory ?? '').trim();
  const filename = String(body.filename ?? '').trim();
  if (!directory || !filename) {
    throw new AppError(400, 'BAD_REQUEST', 'directory and filename are required');
  }
  try {
    const created = await importAppFromDir(directory, filename, {
      username: req.auth!.username,
      ...(typeof body.slug === 'string' && body.slug.trim() ? { slug: body.slug.trim() } : {}),
    });
    res.status(201).json({ data: created });
  } catch (err) {
    if (isUniqueViolation(err)) {
      throw new AppError(
        409,
        'CONFLICT',
        'An app with that slug already exists — pass a different slug'
      );
    }
    throw err;
  }
});

// POST /api/admin/git/push { directory, message? } — commits + pushes the git-versioned directory
// to its configured remote (system git, P3.7r). Remote/credentials come from the host git config.
opsRouter.post('/git/push', async (req, res) => {
  const body = req.body as { directory?: unknown; message?: unknown };
  const directory = String(body.directory ?? '').trim();
  if (!directory) throw new AppError(400, 'BAD_REQUEST', 'directory is required');
  const message = String(body.message ?? '').trim() || 'Morfira app sync';
  res.json({ data: { output: await gitPush(directory, message) } });
});

// POST /api/admin/git/pull { directory } — fast-forward pull of the directory (afterwards via /git/import).
opsRouter.post('/git/pull', async (req, res) => {
  const directory = String((req.body as { directory?: unknown }).directory ?? '').trim();
  if (!directory) throw new AppError(400, 'BAD_REQUEST', 'directory is required');
  res.json({ data: { output: await gitPull(directory) } });
});

// ── AI Builder Agent (Phase 16) ───────────────────────────────────────────────
// Admin-only, rate-limited. The agent acts ONLY through validated, audited tools — no raw SQL write.

const aiChatLimiter = aiLimiter();

// GET /api/admin/ai-agent/status[?appId=] — whether AI is configured (so the UI can show a hint).
// With `appId` app-own LLM connections (migration 108) also count — without the scope the
// endpoint reported falsely “not configured” for an app whose only connection is app-own.
opsRouter.get('/ai-agent/status', async (req, res) => {
  const appId = Number(req.query['appId']);
  const scope = Number.isInteger(appId) ? { appId } : {};
  res.json({ data: { configured: await isAiConfigured(scope) } });
});

// GET /api/admin/ai/models[?appId=][&purpose=builder] — the models of the visible LLM connections
// (UI selection). With `appId` the app-own connections are added (migration 108) — and of the
// global ones only what the app may use remains: the default AI and the released models
// (ADR 0223). `purpose=builder` is the selection of the build agent, which needs no grant.
opsRouter.get('/ai/models', async (req, res) => {
  const appId = Number(req.query['appId']);
  const onlyUsable = req.query['purpose'] !== 'builder';
  res.json({
    data: await listAvailableModels(Number.isInteger(appId) ? appId : null, { onlyUsable }),
  });
});

// ── Cross-app branding (header logo + system name, instance-wide) ─────────────

// GET /api/admin/instance-settings — the current branding (for the “App-übergreifend” (cross-app) administration page).
opsRouter.get('/instance-settings', async (_req, res) => {
  res.json({ data: await getBranding() });
});

// PUT /api/admin/instance-settings { logoUrl?, title?, appSwitcher?, appearance?, startApp?, idleMinutes? } —
// instance-wide UI settings (empty value = delete, unknown mode = default).
opsRouter.put('/instance-settings', async (req, res) => {
  const body = req.body as {
    logoUrl?: unknown;
    title?: unknown;
    appSwitcher?: unknown;
    appearance?: unknown;
    startApp?: unknown;
    idleMinutes?: unknown;
    aiMailNotice?: unknown;
  };
  const patch: {
    logoUrl?: string | null;
    title?: string | null;
    appSwitcher?: string | null;
    appearance?: Appearance | null;
    startApp?: number | null;
    idleMinutes?: number | null;
    aiMailNotice?: boolean | null;
  } = {};
  if (body.logoUrl !== undefined) {
    if (body.logoUrl !== null && typeof body.logoUrl !== 'string') {
      throw new AppError(400, 'BAD_REQUEST', 'logoUrl must be a string or null');
    }
    const url = typeof body.logoUrl === 'string' ? body.logoUrl.trim() : '';
    if (url && !isSafeLogoUrl(url)) {
      throw new AppError(400, 'BAD_REQUEST', 'logoUrl must be an http(s) or data:image URL');
    }
    patch.logoUrl = url || null;
  }
  if (body.title !== undefined) {
    if (body.title !== null && typeof body.title !== 'string') {
      throw new AppError(400, 'BAD_REQUEST', 'title must be a string or null');
    }
    patch.title = typeof body.title === 'string' ? body.title.trim() || null : null;
  }
  if (body.appSwitcher !== undefined) {
    if (body.appSwitcher !== null && typeof body.appSwitcher !== 'string') {
      throw new AppError(400, 'BAD_REQUEST', 'appSwitcher must be a string or null');
    }
    if (
      typeof body.appSwitcher === 'string' &&
      !(APP_SWITCHER_MODES as readonly string[]).includes(body.appSwitcher)
    ) {
      // A typo should stand out instead of silently falling back to the default — otherwise the admin
      // would have saved a setting that never takes effect.
      throw new AppError(
        400,
        'BAD_REQUEST',
        `appSwitcher must be one of: ${APP_SWITCHER_MODES.join(', ')}`
      );
    }
    patch.appSwitcher = typeof body.appSwitcher === 'string' ? body.appSwitcher : null;
  }
  if (body.appearance !== undefined) {
    if (body.appearance === null) {
      patch.appearance = null;
    } else {
      // The same reason as with the mode above: a rejected value is feedback, a silently
      // discarded one would be a setting that never takes effect.
      const geprueft = appearanceSchema.safeParse(body.appearance);
      if (!geprueft.success) {
        throw new AppError(400, 'BAD_REQUEST', `appearance invalid: ${geprueft.error.message}`);
      }
      patch.appearance = geprueft.data;
    }
  }
  if (body.startApp !== undefined) {
    if (body.startApp === null) {
      patch.startApp = null;
    } else {
      if (
        typeof body.startApp !== 'number' ||
        !Number.isSafeInteger(body.startApp) ||
        body.startApp < 1
      ) {
        throw new AppError(400, 'BAD_REQUEST', 'startApp must be an app id or null');
      }
      // A start app that does not exist would never take effect — the shell would silently fall back to the first app,
      // and the admin would consider their setting effective (ADR 0352).
      // A built-in part that lives in the administration (ADR 0452) is no app of the users — the
      // shell would silently skip it as the start app.
      const app = await pool.query(
        `SELECT 1 FROM app.application WHERE id = $1 AND is_active = true
            AND (system_key IS NULL OR system_key <> ALL($2::text[]))`,
        [body.startApp, BESTANDTEILE_IN_DER_VERWALTUNG]
      );
      if (!app.rows?.length) {
        throw new AppError(
          400,
          'BAD_REQUEST',
          `startApp ${body.startApp} is not an active app of this installation`
        );
      }
      patch.startApp = body.startApp;
    }
  }
  // Sign-out after silence (ADR 0616): whole minutes, 0 = never. Refused instead of corrected — a
  // value the admin did not mean must not silently become the default.
  if (body.idleMinutes !== undefined) {
    if (body.idleMinutes === null) {
      patch.idleMinutes = null;
    } else {
      if (
        typeof body.idleMinutes !== 'number' ||
        !Number.isInteger(body.idleMinutes) ||
        body.idleMinutes < 0 ||
        body.idleMinutes > MAX_IDLE_MINUTES
      ) {
        throw new AppError(
          400,
          'BAD_REQUEST',
          `idleMinutes must be a whole number from 0 to ${MAX_IDLE_MINUTES}, or null`
        );
      }
      patch.idleMinutes = body.idleMinutes;
    }
  }
  // The AI note at the end of e-mails (ADR 0618): a switch, nothing else.
  if (body.aiMailNotice !== undefined) {
    if (body.aiMailNotice !== null && typeof body.aiMailNotice !== 'boolean') {
      throw new AppError(400, 'BAD_REQUEST', 'aiMailNotice must be true, false or null');
    }
    patch.aiMailNotice = body.aiMailNotice;
  }
  const branding = await setBranding(patch, req.auth?.username);
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'instance_setting',
    after: {
      branding: { logo: !!branding.logoUrl, title: branding.title },
      appearance: branding.appearance,
      startApp: branding.startApp,
      idleMinutes: branding.idleMinutes,
      aiMailNotice: branding.aiMailNotice,
    },
  });
  res.json({ data: branding });
});

// GET /api/admin/instance-settings/features — the instance-wide module switches (for the editor).
opsRouter.get('/instance-settings/features', async (_req, res) => {
  res.json({ data: await getFeatureFlags() });
});

// PUT /api/admin/instance-settings/features { ai?, publicApps?, … } — schaltet Module an/aus.
opsRouter.put('/instance-settings/features', async (req, res) => {
  const body = req.body as Record<string, unknown>;
  const patch: Partial<FeatureFlags> = {};
  for (const key of FEATURE_KEYS) {
    const value = body[key];
    if (value === undefined) continue;
    if (typeof value !== 'boolean') {
      throw new AppError(400, 'BAD_REQUEST', `Feature flag '${key}' must be a boolean`);
    }
    patch[key] = value;
  }
  const flags = await setFeatureFlags(patch, req.auth?.username);
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'instance_setting',
    after: { features: flags },
  });
  res.json({ data: flags });
});

// GET /api/admin/ai/default-model — the chosen default model + the available ones (one call for the UI).
opsRouter.get('/ai/default-model', async (_req, res) => {
  const [model, models] = await Promise.all([
    getDefaultModel(),
    listAvailableModels().catch(() => [] as AiModelOption[]),
  ]);
  res.json({ data: { model, models } });
});

// PUT /api/admin/ai/default-model { model } — sets the instance-wide default model (no wiring).
opsRouter.put('/ai/default-model', async (req, res) => {
  const model = (req.body as { model?: unknown }).model;
  if (typeof model !== 'string' || !model.trim()) {
    throw new AppError(400, 'BAD_REQUEST', 'model (string) is required');
  }
  await setDefaultModel(model.trim(), req.auth?.username);
  res.json({ data: { model: model.trim() } });
});

// GET /api/admin/ai/function-models — default model per function (+ function keys + available models).
opsRouter.get('/ai/function-models', async (_req, res) => {
  const [functions, models] = await Promise.all([
    getFunctionDefaultModels(),
    listAvailableModels().catch(() => [] as AiModelOption[]),
  ]);
  // `inherits`: functions that inherit another one without a setting of their own (ADR 0247) — the UI then
  // says “like agent” instead of “(global)”.
  res.json({ data: { functions, keys: AI_FUNCTION_KEYS, inherits: AI_FUNCTION_INHERITS, models } });
});

// PUT /api/admin/ai/function-models { fnKey, model } — set the default model of a function (empty = delete).
opsRouter.put('/ai/function-models', async (req, res) => {
  const { fnKey, model } = req.body as { fnKey?: unknown; model?: unknown };
  if (typeof fnKey !== 'string' || !isAiFunctionKey(fnKey)) {
    throw new AppError(400, 'BAD_REQUEST', `fnKey must be one of: ${AI_FUNCTION_KEYS.join(', ')}`);
  }
  if (typeof model !== 'string') {
    throw new AppError(400, 'BAD_REQUEST', 'model (string) is required (empty string clears it)');
  }
  await setFunctionDefaultModel(fnKey, model.trim(), req.auth?.username);
  res.json({ data: { fnKey, model: model.trim() } });
});

// Builder guardrails (N4, ADR 0041): checkpoint + diff around every builder run + self-repair.
// Before the run, save the current state as a bundle; `runAgent` runs with `selfRepair` (validates the
// built app and feeds defects back in a limited way); afterwards — only if tools ran and something
// changed — diff before/after and persist the before state as a revertible checkpoint.
// Read-only chats (questions only) produce no checkpoint and no diff.
// UI context (ADR 0086): what the admin currently has open travels as an honest part of the last
// user message — not in the (frozen, cached) system prompt and not as a special channel.
export function applyUiContext(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  context: AiChatInput['context'],
  kennungen: { appId: number | null; pageId: number | null } = { appId: null, pageId: null }
): Array<{ role: 'user' | 'assistant'; content: string }> {
  if (!context || (!context.pageSlug && !context.selectedElement && !context.diagnostics)) {
    return messages;
  }
  const parts: string[] = [];
  if (context.pageSlug) {
    // With the identifiers: without them the agent guessed its first call — `pageId: "__placeholder__"`,
    // `appId: 0`, `pageId: "Bücher"` — and in five of six runs on the page
    // “Bücher” wasted one to three steps of its budget before it looked things up (2026-10-30).
    const ids = [
      ...(kennungen.pageId != null ? [`pageId ${kennungen.pageId}`] : []),
      ...(kennungen.appId != null ? [`appId ${kennungen.appId}`] : []),
    ];
    parts.push(`open page: "${context.pageSlug}"${ids.length > 0 ? ` (${ids.join(', ')})` : ''}`);
  }
  if (context.selectedElement) {
    const el = context.selectedElement;
    parts.push(
      `selected element in the editor: ${el.type} #${el.id}${el.ref ? ` (ref "${el.ref}")` : ''}`
    );
  }
  let note = parts.length > 0 ? `\n\n[UI context: ${parts.join('; ')}]` : '';
  // The diagnostics bundle as a **separate** block (ADR 0146): one line would have made it unreadable,
  // and the assistant should read it first — hence the instruction for it stands next to it.
  if (context.diagnostics) {
    note += `\n\n${DIAGNOSE_BLOCK_KOPF}\n${kappeDiagnose(context.diagnostics)}`;
  }
  const lastUser = messages.map((m) => m.role).lastIndexOf('user');
  if (lastUser === -1) return messages;
  return messages.map((m, i) => (i === lastUser ? { ...m, content: m.content + note } : m));
}

/** App and page identifier for the UI context — the page via its slug in THIS app. */
async function uiKontextKennungen(
  appId: number | null | undefined,
  context: AiChatInput['context']
): Promise<{ appId: number | null; pageId: number | null }> {
  if (appId == null || !context?.pageSlug) return { appId: appId ?? null, pageId: null };
  const res = await pool.query<{ id: number }>(
    'SELECT id FROM app.application_page WHERE app_id = $1 AND slug = $2',
    [appId, context.pageSlug]
  );
  return { appId, pageId: res.rows[0]?.id ?? null };
}

const DIAGNOSE_BLOCK_KOPF =
  '[Runtime diagnostics bundle of the page the admin is looking at — read this FIRST: it is what ' +
  'the user actually sees. Name cause and location from it; only reproduce what it does not show.]';

/** How much bundle may go into a message. Beyond that it is truncated — and that is stated too. */
const DIAGNOSE_MAX = 20_000;

/**
 * Truncates the bundle and **says so** (like the tool outputs, ADR 0084). A silently
 * truncated attachment is worse than a short one: the model would take half the trace for the
 * whole and conclude something that did not happen.
 */
export function kappeDiagnose(text: string, max = DIAGNOSE_MAX): string {
  if (text.length <= max) return text;
  return `${text.slice(0, max)}\n\n[truncated: true — only the most recent part of the trace is shown]`;
}

/**
 * The run together with the tally of its data changes (ADR 0252): if it touched records, the
 * UI learns of it — and offers the rollback. A counting error costs only the display, never the
 * response.
 */
async function buildWithGuardrails(
  ...args: Parameters<typeof buildWithGuardrailsInner>
): Promise<
  Awaited<ReturnType<typeof buildWithGuardrailsInner>> & { dataChanges?: LaufAenderungen }
> {
  const result = await buildWithGuardrailsInner(...args);
  if (result.runId == null) return result;
  const dataChanges = await laufAenderungen(result.runId).catch(() => null);
  return dataChanges ? { ...result, dataChanges } : result;
}

async function buildWithGuardrailsInner(
  messages: Array<{ role: 'user' | 'assistant'; content: string }>,
  appId: number | null,
  username: string,
  onEvent?: Parameters<typeof runAgent>[2],
  model?: string,
  lockToApp?: boolean,
  humanMessage?: string,
  sitzung?: Sitzung,
  // The person's language (AP9): the agent answers and writes app texts in it.
  sprache: string = betriebsSprache()
) {
  // The run is created **before** the agent (ADR 0120): only that way do the tools carry its
  // identifier into their audit entries while they write — and a run that crashes along the way
  // still leaves a row.
  const begonnen = Date.now();
  const runId = await startAiRun({
    appId,
    username,
    kind: 'builder',
    prompt: messages.filter((m) => m.role === 'user').at(-1)?.content ?? '',
    budget: agentBudget(true),
    ...(model ? { model } : {}),
    systemPrompt: buildSystemPrompt(sprache),
  });

  const before = appId != null ? await exportApp(appId) : null;
  let result: Awaited<ReturnType<typeof runAgent>>;
  try {
    // Every turn of the agent is counted individually and carries the identifier of this run (ADR 0180);
    // the row in `ai_run` remains the one bracket with total, tools and checkpoint.
    // And every data change carries it into the history (ADR 0251) — the basis of the rollback.
    result = await runInAiRun(
      runId,
      () =>
        runInDatenLauf(runId, () =>
          runAgent(
            messages,
            {
              appId,
              username,
              runId,
              // Bind only if an app is involved — without one the binding would be pointless.
              ...(lockToApp === true && appId != null ? { lockedAppId: appId } : {}),
              // Consent to a delete tool depends only on what the human wrote (ADR 0169).
              ...(humanMessage !== undefined ? { humanMessage } : {}),
              // As whom `look_at_page` opens the page (ADR 0396).
              ...(sitzung ? { sitzung } : {}),
            },
            onEvent,
            {
              selfRepair: true,
              sprache,
              ...(model ? { model } : {}),
            }
          )
        ),
      'bau-assistent'
    );
  } catch (err) {
    // The crash belongs in the log too — otherwise exactly the run you are looking for is missing.
    await finishAiRun(runId, {
      durationMs: Date.now() - begonnen,
      // A quota block before the first step is a limit, not a crash (ADR 0181).
      stopReason: isAiBudgetExhausted(err) ? 'budget_exhausted' : 'error',
      reply: err instanceof Error ? err.message : String(err),
    });
    throw err;
  }

  const nachtragen = async (checkpointId?: number): Promise<void> =>
    finishAiRun(runId, {
      iterations: result.iterations,
      ...(result.budget !== undefined ? { budget: result.budget } : {}),
      toolCalls: result.toolCalls,
      durationMs: Date.now() - begonnen,
      reply: result.reply,
      ...(result.stopReason ? { stopReason: result.stopReason } : {}),
      ...(result.usage ? { usage: result.usage } : {}),
      ...(result.model ? { model: result.model } : {}),
      ...(checkpointId !== undefined ? { checkpointId } : {}),
    });

  if (appId == null || !before || result.toolCalls.length === 0) {
    await nachtragen();
    return { ...result, runId };
  }

  const after = await exportApp(appId);
  const diff = diffAppBundles(before, after);
  if (!diff.hasChanges) {
    await nachtragen();
    return { ...result, runId };
  }

  const ts = new Date().toISOString().slice(0, 16).replace('T', ' ');
  const checkpoint = await createAppVersionFromSnapshot(
    appId,
    before,
    `⟳ Vor KI-Bau ${ts}`,
    'Automatischer Checkpoint vor einem KI-Builder-Lauf (N4, ADR 0041).',
    username
  );
  await nachtragen(checkpoint.id);
  return {
    ...result,
    runId,
    diff,
    checkpoint: { id: checkpoint.id, version: checkpoint.version },
  };
}

/**
 * The human's last message, **as they wrote it** (ADR 0169) — before `applyUiContext`.
 * The attached UI context and the diagnostics bundle carry runtime data (error texts, trace) that
 * they did not write; a consent must never come from them.
 */
function humanText(body: AiChatInput): string | undefined {
  return body.messages.filter((m) => m.role === 'user').at(-1)?.content;
}

/**
 * A thread from another app scope is not continued (demo findings L1/A13): after an app switch the panel had
 * silently continued the app-free thread of a foreign app, and the assistant received its history
 * as context. Runs BEFORE the agent so that no step begins with a foreign
 * history.
 */
/**
 * The thread follows the app that its run created (GL2, ADR 0501): if the global administration
 * (without `appId`) continues a thread that an earlier run attached to its new app, the turn runs in
 * this app — with budget, acceptance and return point. Otherwise it would fail on the scope lock, or
 * every further build step would again need an `appId`.
 */
async function fadenFolgtApp(username: string, body: AiChatInput): Promise<void> {
  if (body.appId != null || body.conversationId == null) return;
  const app = await appDesFadens(username, body.conversationId);
  if (app != null) body.appId = app;
}

/** After the turn: if a run without an app created exactly one app, the thread belongs to it from now on (GL2). */
async function fadenUmziehen(
  username: string,
  body: AiChatInput,
  result: { createdApps?: number[] | undefined },
  conversationId: number | null
): Promise<{ followsApp?: { appId: number; slug: string } }> {
  const neu = result.createdApps;
  if (body.appId != null || conversationId == null || neu?.length !== 1) return {};
  if (!(await fadenAnApp(username, conversationId, neu[0]!))) return {};
  const slug = (
    await pool.query<{ slug: string }>('SELECT slug FROM app.application WHERE id = $1', [neu[0]])
  ).rows[0]?.slug;
  return slug ? { followsApp: { appId: neu[0]!, slug } } : {};
}

async function assertConversationScope(username: string, body: AiChatInput): Promise<void> {
  if (body.conversationId == null) return;
  if (await conversationInOtherScope(username, body.conversationId, body.appId ?? null)) {
    throw new AppError(
      409,
      'CONFLICT',
      'This conversation thread belongs to another app. Please start a new chat.'
    ).withMessageKey('serverErrors.ops.threadOtherApp');
  }
}

/** The human's wording, without attached UI context and diagnostics block — this is how it is stored. */
function storedMessages(body: AiChatInput): Array<{ role: 'user' | 'assistant'; content: string }> {
  return body.messages.map((m) => ({ role: m.role, content: m.content }));
}

// Persistence of a turn (ADR 0086, E2): for a known thread append only the new exchange,
// otherwise store the whole request as a new thread. Errors here must never bring down the response —
// the chat is more important than its log (as with the audit log).
async function persistTurn(
  username: string,
  body: AiChatInput,
  sentMessages: Array<{ role: 'user' | 'assistant'; content: string }>,
  result: Awaited<ReturnType<typeof buildWithGuardrails>>
): Promise<number | null> {
  try {
    const assistant: StoredChatMessage = {
      role: 'assistant',
      content: result.reply,
      ...(('diff' in result && result.diff) ||
      ('checkpoint' in result && result.checkpoint) ||
      result.unresolvedIssues?.length ||
      result.stopReason ||
      ('runId' in result && result.runId) ||
      result.usage
        ? {
            build: {
              ...('diff' in result && result.diff ? { diff: result.diff } : {}),
              ...('checkpoint' in result && result.checkpoint
                ? { checkpoint: result.checkpoint }
                : {}),
              // The reason for the abort travels into the thread (ADR 0119) — otherwise after
              // a reload the panel would again show only the English fallback text.
              ...(result.stopReason ? { stopReason: result.stopReason } : {}),
              // The reply is the model's summary, not the fallback (ADR 0389).
              ...('stopSummary' in result && result.stopSummary ? { stopSummary: true } : {}),
              // The reason for an abort in the middle of a run (ADR 0409) — still readable after reloading.
              ...(result.stopError ? { stopError: result.stopError } : {}),
              // The identifier of the run (ADR 0120): from here the path leads to the complete
              // log — model, tool history, usage, state of the system prompt.
              ...('runId' in result && result.runId ? { runId: result.runId } : {}),
              // The data tally travels along (ADR 0252): after reloading the rollback remains
              // reachable.
              ...(result.dataChanges ? { dataChanges: result.dataChanges } : {}),
              ...(result.unresolvedIssues?.length
                ? { unresolvedIssues: result.unresolvedIssues }
                : {}),
              ...(result.usage ? { usage: result.usage, iterations: result.iterations } : {}),
            },
          }
        : {}),
    };
    const lastUser = sentMessages[sentMessages.length - 1];
    const turn: StoredChatMessage[] =
      body.conversationId != null && lastUser
        ? [lastUser, assistant]
        : [...sentMessages, assistant];
    return await appendTurn(username, body.appId ?? null, body.conversationId ?? null, turn);
  } catch (err) {
    console.error('AI conversation persist failed:', err);
    return null;
  }
}

// ── Conversation threads (ADR 0086) — per admin, app-filtered ─────────────────

// GET /api/admin/ai-agent/conversations[?appId=] — the own threads, newest first.
opsRouter.get('/ai-agent/conversations', async (req, res) => {
  const appIdRaw = Number(req.query['appId']);
  const appId = Number.isInteger(appIdRaw) ? appIdRaw : null;
  res.json({ data: await listConversations(req.auth!.username, appId) });
});

// GET /api/admin/ai-agent/conversations/:id — one own thread with the full log.
opsRouter.get('/ai-agent/conversations/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const conv = await getConversation(req.auth!.username, id);
  if (!conv) throw new AppError(404, 'NOT_FOUND', 'Conversation not found');
  // The verdicts travel along (ADR 0121): without them every rating would be invisible after the next
  // page load — you would rate twice or not at all.
  const ratings = await ratingsForConversation(id, req.auth!.username);
  res.json({ data: { ...conv, ratings } });
});

/**
 * POST /api/admin/ai-runs/:id/rating — the verdict on a run (ADR 0121).
 *
 * Only the **own** run is rated, and only that (decision E3). The boundary lies in the
 * query; a foreign run answers like a non-existent one — whoever wanted to search should not learn from the
 * response whether it exists.
 */
// GET /api/admin/ai-runs[?appId=&limit=] — the own runs, newest first (ADR 0129).
// For twenty-six runs there was only the way via `psql`; a test bench cannot
// work with that. Visibility as with the verdict: own runs (E3), enforced in the query.
opsRouter.get('/ai-runs', async (req, res) => {
  const appIdRaw = req.query['appId'];
  const limitRaw = req.query['limit'];
  const appId = typeof appIdRaw === 'string' && appIdRaw !== '' ? Number(appIdRaw) : undefined;
  if (appId !== undefined && !Number.isInteger(appId)) {
    throw new AppError(400, 'BAD_REQUEST', 'appId must be a number');
  }
  const limit = typeof limitRaw === 'string' && limitRaw !== '' ? Number(limitRaw) : undefined;
  if (limit !== undefined && !Number.isInteger(limit)) {
    throw new AppError(400, 'BAD_REQUEST', 'limit must be a number');
  }
  res.json({
    data: await listAiRuns(req.auth!.username, {
      ...(appId !== undefined ? { appId } : {}),
      ...(limit !== undefined ? { limit } : {}),
    }),
  });
});

// GET /api/admin/ai-runs/:id — a run with tool trace including outcome (ADR 0127) and reply.
opsRouter.get('/ai-runs/:id', async (req, res) => {
  const lauf = await getAiRun(parseId(req.params['id']), req.auth!.username);
  if (!lauf) throw new AppError(404, 'NOT_FOUND', 'Run not found');
  res.json({ data: lauf });
});

/**
 * GET|POST /api/admin/ai-runs/:id/data-rollback — roll back the data changes of a run
 * (ADR 0251). GET is the preview (per record: delete, restore, conflict …), POST
 * executes. Only the **own** run, as with the verdict (E3): a foreign one answers like a non-existent one.
 * Exception since ADR 0254: the runs of the MCP accesses — the operator is responsible for those.
 */
async function eigenerLauf(req: Request): Promise<number> {
  const id = parseId(req.params['id']);
  if (!(await laufZuruecknehmbarFuer(id, req.auth!.username))) {
    throw new AppError(404, 'NOT_FOUND', 'Run not found');
  }
  return id;
}

opsRouter.get('/ai-runs/:id/data-rollback', async (req, res) => {
  const id = await eigenerLauf(req);
  res.json({
    data: await laufRuecknehmen(id, { ausfuehren: false, username: req.auth!.username }),
  });
});

opsRouter.post('/ai-runs/:id/data-rollback', async (req, res) => {
  const id = await eigenerLauf(req);
  const posten = await laufRuecknehmen(id, { ausfuehren: true, username: req.auth!.username });
  await audit({
    username: req.auth!.username,
    runId: id,
    action: 'restore',
    objectType: 'ai_run_data',
    objectId: id,
    after: {
      zurueckgenommen: posten.filter(
        (p) => p.ergebnis === 'loeschen' || p.ergebnis === 'wiederherstellen'
      ).length,
      offen: posten.filter((p) => !['loeschen', 'wiederherstellen', 'bereits'].includes(p.ergebnis))
        .length,
    },
  });
  res.json({ data: posten });
});

opsRouter.post('/ai-runs/:id/rating', async (req, res) => {
  const id = parseId(req.params['id']);
  const body = req.body as { rating?: string; expectation?: string };
  if (body.rating !== 'up' && body.rating !== 'down') {
    throw new AppError(400, 'BAD_REQUEST', "rating must be 'up' or 'down'");
  }
  const ok = await rateAiRun(id, req.auth!.username, body.rating, body.expectation);
  if (!ok) throw new AppError(404, 'NOT_FOUND', 'Run not found');
  res.json({ data: { id, rating: body.rating } });
});

// DELETE /api/admin/ai-agent/conversations/:id — only the own one.
opsRouter.delete('/ai-agent/conversations/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  if (!(await deleteConversation(req.auth!.username, id))) {
    throw new AppError(404, 'NOT_FOUND', 'Conversation not found');
  }
  res.status(204).end();
});

// POST /api/admin/ai-agent/chat — run one assistant turn (may invoke several tools internally)
opsRouter.post('/ai-agent/chat', aiChatLimiter, validateBody(aiChatSchema), async (req, res) => {
  const body = req.body as AiChatInput;
  if (!(await isAiConfigured(body.appId != null ? { appId: body.appId } : {}))) {
    throw new AppError(
      503,
      'AI_NOT_CONFIGURED',
      'AI is not configured (no LLM provider available)'
    );
  }
  await fadenFolgtApp(req.auth!.username, body);
  await assertConversationScope(req.auth!.username, body);
  const sent = applyUiContext(
    body.messages.map((m) => ({ role: m.role, content: m.content })),
    body.context,
    await uiKontextKennungen(body.appId, body.context)
  );
  const result = await buildWithGuardrails(
    sent,
    body.appId ?? null,
    req.auth!.username,
    undefined,
    body.model,
    body.lockToApp,
    humanText(body),
    sitzungAus(req.auth!),
    resolveLocale(req)
  );
  const conversationId = await persistTurn(req.auth!.username, body, storedMessages(body), result);
  // The thread arises only here — the run therefore gets its assignment added afterwards (B8).
  await linkAiRunConversation('runId' in result ? result.runId : null, conversationId);
  const folgt = await fadenUmziehen(req.auth!.username, body, result, conversationId);
  res.json({
    data: { ...result, ...(conversationId != null ? { conversationId } : {}), ...folgt },
  });
});

// POST /api/admin/ai-agent/chat/stream — like /ai-agent/chat, but streams the tool progress via SSE
// (`data:{type:'tool',name}` … then `data:{done,reply,toolCalls,iterations}`). So a long build shows
// live progress and does not block on a single long request (robust against proxy timeouts,
// ADR 0016). Guards run before the header is sent; afterwards errors travel as `data:{error}`.
opsRouter.post(
  '/ai-agent/chat/stream',
  aiChatLimiter,
  validateBody(aiChatSchema),
  async (req, res) => {
    const body = req.body as AiChatInput;
    if (!(await isAiConfigured(body.appId != null ? { appId: body.appId } : {}))) {
      throw new AppError(
        503,
        'AI_NOT_CONFIGURED',
        'AI is not configured (no LLM provider available)'
      );
    }
    await fadenFolgtApp(req.auth!.username, body);
    await assertConversationScope(req.auth!.username, body);
    const sent = applyUiContext(
      body.messages.map((m) => ({ role: m.role, content: m.content })),
      body.context,
      await uiKontextKennungen(body.appId, body.context)
    );
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no'); // proxy buffering off per response (like the SSE nginx block)
    res.flushHeaders?.();
    const send = (obj: unknown) => res.write(`data: ${JSON.stringify(obj)}\n\n`);
    try {
      const result = await buildWithGuardrails(
        sent,
        body.appId ?? null,
        req.auth!.username,
        (ev) => send(ev),
        body.model,
        body.lockToApp,
        humanText(body),
        sitzungAus(req.auth!),
        resolveLocale(req)
      );
      const conversationId = await persistTurn(
        req.auth!.username,
        body,
        storedMessages(body),
        result
      );
      // The thread arises only here — the run therefore gets its assignment added afterwards (B8).
      await linkAiRunConversation('runId' in result ? result.runId : null, conversationId);
      const folgt = await fadenUmziehen(req.auth!.username, body, result, conversationId);
      send({
        done: true,
        ...result,
        ...(conversationId != null ? { conversationId } : {}),
        ...folgt,
      });
    } catch (err) {
      send({ error: err instanceof Error ? err.message : String(err) });
    } finally {
      res.end();
    }
  }
);

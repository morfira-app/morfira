import { Router } from 'express';
import { SchemaLossError, schemaLossConflict } from '../../services/records/ddl.js';

import { renameApp } from '../../services/app-rename.js';
import { createApplication } from '../../services/app-create.js';
import { dropAppSchema } from '../../services/app-schema.js';
import {
  ForeignQueriesError,
  foreignQueriesOf,
  type ForeignUsage,
} from '../../services/records/saved-queries.js';
import {
  foreignUsagesOfApp,
  type CollectionUsage,
} from '../../services/records/collection-usages.js';

import { logger } from '../../logger.js';
import {
  validateBody,
  AppError,
  pool,
  createApplicationSchema,
  updateApplicationSchema,
  renameApplicationSchema,
  createAppVersionSchema,
  createAppVersionFromSnapshot,
  appBundleSchema,
  restoreAppVersionSchema,
  deleteAppResources,
  audit,
  parseId,
  createAppVersion,
  listAppVersions,
  restoreAppVersion,
} from './shared.js';
import type {
  AppBundle,
  CreateApplicationInput,
  UpdateApplicationInput,
  RenameApplicationInput,
  CreateAppVersionInput,
  RestoreAppVersionInput,
} from './shared.js';
import { pruefePersonen } from '../../services/app-personen.js';
import { pruefeFremdesBuendel } from '../../services/app-transfer.js';
import { bestandteilStaende } from '../../services/bestandteile.js';
import { FREMD_BESCHREIBUNG_ALT } from '../../services/app-versioning.js';

/** For the follow-up question and 409: what it is, where it lies — without the finding paths. */
function toForeignUsage(u: CollectionUsage): ForeignUsage {
  return {
    objectType: u.objectType,
    objectId: u.objectId,
    name: u.name,
    appId: u.appId,
    ...(u.appName !== undefined ? { appName: u.appName } : {}),
    ...(u.pageName !== undefined ? { pageName: u.pageName } : {}),
  };
}

export const appsRouter = Router();

// ── Applications (Global Admin) ───────────────────────────────────────────────

// GET /api/admin/bestandteile — which app carries each built-in part and how the reconciliation went
// (ADR 0452). The pages of the Core administration in Administration find their app here, not via
// `/api/apps`; if it is missing, the page says why instead of “page not found”.
appsRouter.get('/bestandteile', async (_req, res) => {
  res.json({ data: await bestandteilStaende() });
});

// GET /api/admin/apps — list ALL applications (incl. inactive) for management
appsRouter.get('/apps', async (_req, res) => {
  const result = await pool.query(
    'SELECT id, slug, name, meta, is_active, is_public, assistant_always_confirm, db_schema, system_key, created_at FROM app.application ORDER BY name'
  );
  res.json({ data: result.rows.map(mapApplication) });
});

// POST /api/admin/apps — create a new application
appsRouter.post('/apps', validateBody(createApplicationSchema), async (req, res) => {
  // The same path as the `create_app` tool of the build assistant (finding D1).
  const created = await createApplication(req.body as CreateApplicationInput, {
    username: req.auth!.username,
  });
  res.status(201).json({ data: mapApplication(created) });
});

// PUT /api/admin/apps/:appId — update name, meta and/or active flag
appsRouter.put('/apps/:appId', validateBody(updateApplicationSchema), async (req, res) => {
  const appId = parseId(req.params['appId']);
  const { name, meta, isActive, isPublic, assistantAlwaysConfirm } =
    req.body as UpdateApplicationInput;
  // The person mapping (ADR 0393) points to a table and a text field of this app — otherwise
  // `${user.RECORD}` would stay silently empty.
  if (meta?.persons) await pruefePersonen(appId, meta.persons);

  const sets: string[] = [];
  const values: unknown[] = [];
  if (name !== undefined) {
    sets.push(`name = $${sets.length + 1}`);
    values.push(name);
  }
  if (meta !== undefined) {
    sets.push(`meta = $${sets.length + 1}`);
    values.push(JSON.stringify(meta));
  }
  if (isActive !== undefined) {
    sets.push(`is_active = $${sets.length + 1}`);
    values.push(isActive);
  }
  if (isPublic !== undefined) {
    sets.push(`is_public = $${sets.length + 1}`);
    values.push(isPublic);
  }
  if (assistantAlwaysConfirm !== undefined) {
    sets.push(`assistant_always_confirm = $${sets.length + 1}`);
    values.push(assistantAlwaysConfirm);
  }

  values.push(appId);
  const result = await pool.query(
    `UPDATE app.application SET ${sets.join(', ')} WHERE id = $${values.length}
     RETURNING id, slug, name, meta, is_active, is_public, assistant_always_confirm, db_schema, system_key, created_at`,
    values
  );

  if (result.rows.length === 0) throw new AppError(404, 'NOT_FOUND', 'App not found');
  await audit({
    appId,
    username: req.auth!.username,
    action: 'update',
    objectType: 'application',
    objectId: appId,
    after: { name, meta, isActive, isPublic, assistantAlwaysConfirm },
  });
  res.json({ data: mapApplication(result.rows[0] as Record<string, unknown>) });
});

// POST /api/admin/apps/:appId/rename — change URL slug and/or database schema (ADR 0269).
// `dryRun: true` returns the plan (what moves along, what blocks) without writing.
appsRouter.post('/apps/:appId/rename', validateBody(renameApplicationSchema), async (req, res) => {
  const appId = parseId(req.params['appId']);
  const { slug, dbSchema, dryRun } = req.body as RenameApplicationInput;
  const plan = await renameApp(appId, { slug, dbSchema, dryRun }, { username: req.auth!.username });
  res.json({ data: plan });
});

// GET /api/admin/apps/:appId/delete-preview — what deleting hits outside the app (ADR 0224):
// saved queries of other apps that hang on its tables via a grant. The UI
// names them in the follow-up question before deleting.
appsRouter.get('/apps/:appId/delete-preview', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const found = await pool.query<{ db_schema: string | null }>(
    'SELECT db_schema FROM app.application WHERE id = $1',
    [appId]
  );
  const app = found.rows[0];
  if (!app) throw new AppError(404, 'NOT_FOUND', 'App not found');
  const foreignQueries = app.db_schema ? await foreignQueriesOf(pool, app.db_schema) : [];
  // References from other apps via a grant (ADR 0236) — sources, forms, steps, workflows.
  const foreignUsages = (await foreignUsagesOfApp(pool, appId)).map(toForeignUsage);
  res.json({ data: { foreignQueries, foreignUsages } });
});

// DELETE /api/admin/apps/:appId — hard delete: removes the app and every object that
// belongs to it. The DB does the cascade (FKs ON DELETE CASCADE on all app-scoped tables,
// see migration 039); we only clean up the on-disk resource bytes, which the DB can't reach.
// Deactivating ("soft delete") is done via PUT { isActive: false } instead.
//
// If saved queries of **other** apps hang on its tables (ADR 0224), the route answers
// without `?foreignQueries=orphan` with 409 and the list — never silently dragged along. Once confirmed, their
// views go with the schema; the rows stay behind in their app as “nicht angelegt" (not created).
appsRouter.delete('/apps/:appId', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const found = await pool.query<{ slug: string; name: string; db_schema: string | null }>(
    'SELECT slug, name, db_schema FROM app.application WHERE id = $1',
    [appId]
  );
  const app = found.rows[0];
  if (!app) throw new AppError(404, 'NOT_FOUND', 'App not found');

  // What the app must retain (ADR 0320): locked or retention-bound records
  // and files. The database rejects the deletion anyway (trigger on the app row) — here beforehand,
  // so that no deletion log arises and the response says where.
  const kept = await pool.query<{ collection: string | null; records: string }>(
    'SELECT collection, records FROM app.app_aufbewahrung($1)',
    [appId]
  );
  if (kept.rows.length > 0) {
    const liste = kept.rows.map((r) => `${r.collection ?? 'files'}: ${r.records}`).join(', ');
    throw new AppError(
      409,
      'RECORD_PROTECTED',
      `The app still holds records or files that must be kept (${liste})`,
      {
        kept: kept.rows.map((r) => ({ collection: r.collection, records: Number(r.records) })),
      }
    );
  }

  const foreign = app.db_schema ? await foreignQueriesOf(pool, app.db_schema) : [];
  const usages = (await foreignUsagesOfApp(pool, appId)).map(toForeignUsage);
  if ((foreign.length > 0 || usages.length > 0) && req.query['foreignQueries'] !== 'orphan') {
    throw new ForeignQueriesError(foreign, usages);
  }

  // Audit before the delete so the app_id FK is still valid; the cascade then sets it NULL,
  // keeping the audit entry as a trail of the removal.
  await audit({
    appId,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'application',
    objectId: app.slug,
    before: {
      name: app.name,
      ...(foreign.length > 0
        ? { orphanedQueries: foreign.map((q) => `${q.schema}.${q.name}`) }
        : {}),
      ...(usages.length > 0
        ? {
            brokenUsages: usages.map((u) => `${u.appName ?? 'workflow'}/${u.objectType}/${u.name}`),
          }
        : {}),
    },
  });

  await pool.query('DELETE FROM app.application WHERE id = $1', [appId]);
  // The model defaults of the app are instance settings without a foreign key (ADR 0470) — they
  // go with the app.
  await pool.query("DELETE FROM app.instance_setting WHERE key LIKE 'ai.app.' || $1 || '.%'", [
    String(appId),
  ]);
  await deleteAppResources(appId); // remove orphaned resource files on disk (tolerant)
  // The schema of the app goes with it (ADR 0210) — the row is already gone, so tolerant: a
  // remaining schema disturbs no other app and appears in the log.
  if (app.db_schema) {
    await dropAppSchema(app.db_schema).catch((err: unknown) =>
      logger.error({ err, appId, dbSchema: app.db_schema }, 'App schema could not be dropped')
    );
  }

  res.json({ data: { id: appId } });
});

// ── App-wide versions (migration 057) ─────────────────────────────────────────
// An entry is a snapshot of the WHOLE app state (export bundle) saved by the admin, with a
// short/long text. Restore resets the app configuration to this state (records/history
// stay). The path space stays disjoint from /apps/:appId because `/versions` is a segment of its own.

// GET /api/admin/apps/:appId/versions — list saved versions (newest first, no snapshot payload)
appsRouter.get('/apps/:appId/versions', async (req, res) => {
  res.json({ data: await listAppVersions(parseId(req.params['appId'])) });
});

// POST /api/admin/apps/:appId/versions — snapshot the current app state as a new version
appsRouter.post('/apps/:appId/versions', validateBody(createAppVersionSchema), async (req, res) => {
  const appId = parseId(req.params['appId']);
  const { title, description } = req.body as CreateAppVersionInput;
  const entry = await createAppVersion(appId, title, description ?? null, req.auth!.username);
  await audit({
    appId,
    username: req.auth!.username,
    action: 'create',
    objectType: 'application_version',
    objectId: entry.id,
    after: { version: entry.version, title },
  });
  res.status(201).json({ data: entry });
});

// POST /api/admin/apps/:appId/versions/from-bundle?title=… — store a FOREIGN bundle as a version.
//
// The gap this closes: there was only “save current state" and “my own version back". An
// updated release bundle thus got into the system only via `apps/import` — and that creates a
// NEW app. Whoever wanted to lift a running app to a new state had to delete it and import it
// anew; all role assignments, records and the app ID would have gone along.
//
// Here the bundle is only **stored**, not applied: only the subsequent restore replaces the
// state — and it creates a backup version beforehand. Two steps, so that between “imported"
// and “adopted" someone can still take a look.
appsRouter.post(
  '/apps/:appId/versions/from-bundle',
  validateBody(appBundleSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const bundle = req.body as AppBundle;
    const titleQuery = req.query['title'];
    const title = String(Array.isArray(titleQuery) ? titleQuery[0] : (titleQuery ?? '')).trim();
    if (!title) throw new AppError(400, 'BAD_REQUEST', 'title (query) is required');

    // Foreign — unless the operations scripts declare a release (`origin=factory`, as with import,
    // ADR 0174). The retrieval decides on this statement (ADR 0444 § 11, final round R1).
    const originQuery = req.query['origin'];
    const herkunft =
      (Array.isArray(originQuery) ? originQuery[0] : originQuery) === 'factory' ? 'werk' : 'fremd';
    // Checked already on storing, like an import — a bundle that the import rejected is not
    // stored (webhook, account, connector schema); the retrieval strikes the confirmations.
    pruefeFremdesBuendel(bundle);
    const entry = await createAppVersionFromSnapshot(
      appId,
      bundle,
      title,
      herkunft === 'werk'
        ? 'Aus einer eingespielten Auslieferung — noch nicht angewandt (Restore folgt separat).'
        : FREMD_BESCHREIBUNG_ALT,
      req.auth!.username,
      herkunft
    );
    await audit({
      appId,
      username: req.auth!.username,
      action: 'create',
      objectType: 'application_version',
      objectId: entry.id,
      after: { version: entry.version, title, fromBundle: true, herkunft },
    });
    res.status(201).json({ data: entry });
  }
);

// POST /api/admin/apps/:appId/versions/:versionId/restore — roll the app config back to a version
appsRouter.post(
  '/apps/:appId/versions/:versionId/restore',
  validateBody(restoreAppVersionSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const versionId = parseId(req.params['versionId']);
    const { keepTitle, confirmLoss } = req.body as RestoreAppVersionInput;
    let result;
    try {
      result = await restoreAppVersion(
        appId,
        versionId,
        req.auth!.username,
        keepTitle,
        confirmLoss === true
      );
    } catch (err) {
      if (err instanceof SchemaLossError) throw schemaLossConflict(err);
      throw err;
    }
    await audit({
      appId,
      username: req.auth!.username,
      action: 'restore',
      objectType: 'application_version',
      objectId: versionId,
      after: result,
    });
    res.json({ data: result });
  }
);

// ── Query Test (CP-4.6) ───────────────────────────────────────────────────────

// POST /api/admin/test-query — run an ad-hoc SQL query with token resolution.

function mapApplication(row: Record<string, unknown>) {
  return {
    id: row['id'] as number,
    slug: row['slug'] as string,
    name: row['name'] as string,
    meta: row['meta'] as Record<string, unknown>,
    isActive: row['is_active'] as boolean,
    isPublic: (row['is_public'] as boolean | undefined) ?? false,
    assistantAlwaysConfirm: (row['assistant_always_confirm'] as boolean | undefined) ?? false,
    ...(row['db_schema'] ? { dbSchema: row['db_schema'] as string } : {}),
    // Built-in part of Morfira (ADR 0450): the UI offers nothing on it that the server locks.
    ...(row['system_key'] ? { systemKey: row['system_key'] as string } : {}),
    createdAt: (row['created_at'] as Date).toISOString(),
  };
}

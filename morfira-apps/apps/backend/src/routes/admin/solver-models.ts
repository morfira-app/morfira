import { Router } from 'express';

import {
  buildSolverPrompt,
  createSolverModelSchema,
  updateSolverModelSchema,
} from '@morfira/zod-schemas';

import { AppError, audit, parseId } from './shared.js';
import {
  deleteSolverModel,
  getSolverModel,
  listSolverModels,
  updateSolverModel,
  upsertSolverModel,
} from '../../services/solver/index.js';

/**
 * Administration of the stored optimization models (`application_solver_model`, ADR 0147).
 *
 * Admin-only like the whole `/api/admin` branch — and especially justified here for the same reason as with the
 * calculation rules: whoever writes a model determines **what** is calculated. A user
 * may supply values, not constraints.
 */
export const solverModelsRouter = Router();

const BASE = '/apps/:appId/solver-models';

solverModelsRouter.get(BASE, async (req, res) => {
  res.json({ data: await listSolverModels(parseId(req.params['appId'])) });
});

solverModelsRouter.get(`${BASE}/:name`, async (req, res) => {
  const appId = parseId(req.params['appId']);
  const name = String(req.params['name']);
  const model = await getSolverModel(appId, name);
  if (!model) throw new AppError(404, 'NOT_FOUND', `solver model '${name}' not found`);
  res.json({ data: model });
});

/**
 * The **generated** prompt for a model (ADR 0149).
 *
 * It is created anew on every retrieval from the stored structure — so it cannot
 * go stale. A maintained text would have lied by the first renamed parameter.
 *
 * The caller may pass along the text building blocks of the frame (`?locale=` does not suffice for that: the
 * UI knows its translations, the server knows only the defaults). Without a specification the
 * German default applies — matching the model descriptions, which as a rule are German.
 */
solverModelsRouter.get(`${BASE}/:name/prompt`, async (req, res) => {
  const appId = parseId(req.params['appId']);
  const name = String(req.params['name']);
  const model = await getSolverModel(appId, name);
  if (!model) throw new AppError(404, 'NOT_FOUND', `solver model '${name}' not found`);
  res.json({ data: buildSolverPrompt(model.structure) });
});

solverModelsRouter.put(`${BASE}/:name`, async (req, res) => {
  const appId = parseId(req.params['appId']);
  const name = String(req.params['name']);
  // The path carries the name; a differing name in the body would be a second truth.
  const parsed = createSolverModelSchema.safeParse({ ...(req.body as object), name });
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'invalid solver model', {
      issues: parsed.error.issues,
    });
  }

  const saved = await upsertSolverModel(appId, parsed.data, req.auth!.username);

  // The hash is in the log, not the structure: the entry should prove WHICH version was
  // saved — the structure itself is held by the table, and it can be large.
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'solver_model',
    objectId: `${appId}/${name}`,
    after: {
      structureHash: saved.structure_hash,
      engineDefault: saved.engine_default,
      isActive: saved.is_active,
    },
  });

  res.json({ data: saved });
});

solverModelsRouter.patch(`${BASE}/:name`, async (req, res) => {
  const appId = parseId(req.params['appId']);
  const name = String(req.params['name']);
  const parsed = updateSolverModelSchema.safeParse(req.body);
  if (!parsed.success) {
    throw new AppError(400, 'VALIDATION_ERROR', 'invalid solver model patch', {
      issues: parsed.error.issues,
    });
  }

  const saved = await updateSolverModel(appId, name, parsed.data, req.auth!.username);
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'solver_model',
    objectId: `${appId}/${name}`,
    after: {
      structureHash: saved.structure_hash,
      engineDefault: saved.engine_default,
      isActive: saved.is_active,
    },
  });
  res.json({ data: saved });
});

solverModelsRouter.delete(`${BASE}/:name`, async (req, res) => {
  const appId = parseId(req.params['appId']);
  const name = String(req.params['name']);
  const removed = await deleteSolverModel(appId, name);
  if (!removed) throw new AppError(404, 'NOT_FOUND', `solver model '${name}' not found`);
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'solver_model',
    objectId: `${appId}/${name}`,
  });
  res.json({ data: { deleted: true } });
});

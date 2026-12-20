import { Router } from 'express';

import { AppError, audit, parseId } from './shared.js';
import {
  deleteJsFunction,
  getJsFunction,
  listJsFunctions,
  runJsFunction,
  upsertJsFunction,
} from '../../services/js-functions.js';

/**
 * Administration of the stored calculation rules (`application_js_function`, ADR 0068).
 *
 * Admin-only like the whole `/api/admin` branch — and especially justified here: whoever writes a
 * calculation rule determines what is calculated in an action. The **test run**
 * (`POST …/:name/run`) is the place where a human checks LLM-generated code before it goes
 * live; without it “checked” would remain an intention.
 */
export const jsFunctionsRouter = Router();

const BASE = '/apps/:appId/js-functions';

jsFunctionsRouter.get(BASE, async (req, res) => {
  res.json({ data: await listJsFunctions(parseId(req.params['appId'])) });
});

jsFunctionsRouter.get(`${BASE}/:name`, async (req, res) => {
  const appId = parseId(req.params['appId']);
  const name = String(req.params['name']);
  const fn = await getJsFunction(appId, name);
  if (!fn) throw new AppError(404, 'NOT_FOUND', `js function '${name}' not found`);
  res.json({ data: fn });
});

jsFunctionsRouter.put(`${BASE}/:name`, async (req, res) => {
  const appId = parseId(req.params['appId']);
  const name = String(req.params['name']);
  const body = req.body as {
    description?: unknown;
    code?: unknown;
    inputExample?: unknown;
    timeoutMs?: unknown;
    isActive?: unknown;
  };
  if (typeof body.code !== 'string' || body.code.trim() === '') {
    throw new AppError(400, 'VALIDATION_ERROR', 'code is required');
  }

  const saved = await upsertJsFunction(
    appId,
    {
      name,
      code: body.code,
      description: typeof body.description === 'string' ? body.description : null,
      inputExample: body.inputExample,
      ...(typeof body.timeoutMs === 'number' ? { timeoutMs: body.timeoutMs } : {}),
      ...(typeof body.isActive === 'boolean' ? { isActive: body.isActive } : {}),
    },
    req.auth!.username
  );

  // The hash is in the log, not the code: an audit entry should prove WHICH version was
  // saved — the source text itself is held by the table, and it can be large.
  await audit({
    username: req.auth!.username,
    action: 'update',
    objectType: 'js_function',
    objectId: `${appId}/${name}`,
    after: { codeHash: saved.code_hash, isActive: saved.is_active, timeoutMs: saved.timeout_ms },
  });

  res.json({ data: saved });
});

jsFunctionsRouter.delete(`${BASE}/:name`, async (req, res) => {
  const appId = parseId(req.params['appId']);
  const name = String(req.params['name']);
  const removed = await deleteJsFunction(appId, name);
  if (!removed) throw new AppError(404, 'NOT_FOUND', `js function '${name}' not found`);
  await audit({
    username: req.auth!.username,
    action: 'delete',
    objectType: 'js_function',
    objectId: `${appId}/${name}`,
  });
  res.json({ data: { deleted: true } });
});

/**
 * Test run against the **stored** version. Deliberately not against code sent along: otherwise
 * the human would check something other than what later runs — and exactly this gap the artifact is meant to
 * close. Whoever wants to test a change saves it first.
 */
jsFunctionsRouter.post(`${BASE}/:name/run`, async (req, res) => {
  const appId = parseId(req.params['appId']);
  const name = String(req.params['name']);
  const body = req.body as { input?: unknown };
  const result = await runJsFunction(appId, name, body.input ?? null);
  res.json({ data: result });
});

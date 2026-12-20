import { Router } from 'express';

import { AppError, audit, parseId, pool } from './shared.js';
import {
  AI_FUNCTION_INHERITS,
  AI_FUNCTION_KEYS,
  getDefaultModel,
  getFunctionDefaultModels,
  isAiFunctionKey,
  listAvailableModels,
  type AiFunctionKey,
  type AiModelOption,
} from '../../services/ai/llm-client.js';
import { findConnectionBySlug, parseModelRef } from '../../services/ai/llm-connections.js';
import {
  isLlmGranted,
  isStandardLlm,
  loadLlmGrants,
  loadLlmStandard,
} from '../../services/ai/llm-grants.js';
import {
  appModelKey,
  loadAppModelStandards,
  type AppModelStandards,
} from '../../services/ai/app-standards.js';
import { deleteInstanceSetting, setInstanceSetting } from '../../services/instance-settings.js';
import { kiUebersicht } from '../../services/ai/ki-nutzung.js';
import { resolveLocale } from '../../middleware/auth.js';

/**
 * **Model defaults per app** (ADR 0470): which model applies in this
 * app when a step or element specifies none — in general and per function. The choice is made only
 * from what the instance allows the app (default AI + grants, ADR 0223/0468); setting it creates
 * **no** grant (E4 follow-up question): the instance gives the permission, the app chooses.
 */
export const appKiStandardsRouter = Router();

async function assertApp(appId: number): Promise<void> {
  const r = await pool.query('SELECT 1 FROM app.application WHERE id = $1', [appId]);
  if (r.rowCount === 0) throw new AppError(404, 'NOT_FOUND', 'App not found');
}

/** Why a model is (no longer) selectable for this app — `null` if it is selectable. */
export async function warumNichtErlaubt(appId: number, ref: string): Promise<string | null> {
  const { slug, model } = parseModelRef(ref);
  if (!slug) return 'ohne-verbindung';
  const conn = await findConnectionBySlug(slug);
  if (!conn) return 'verbindung-fehlt';
  if (!conn.isActive) return 'verbindung-inaktiv';
  const [std, grants] = await Promise.all([loadLlmStandard(), loadLlmGrants(appId)]);
  return isStandardLlm(std, conn, model) || isLlmGranted(grants, conn, model)
    ? null
    : 'nicht-freigegeben';
}

// GET /api/admin/apps/:appId/ki-standards — the defaults of the app, those of the instance beside them (what
// applies without an explicit choice), the selectable models and which settings are no longer selectable.
appKiStandardsRouter.get('/apps/:appId/ki-standards', async (req, res) => {
  const appId = parseId(req.params['appId']);
  await assertApp(appId);
  const [app, instanzModel, instanzFunktionen, models] = await Promise.all([
    loadAppModelStandards(appId),
    getDefaultModel(),
    getFunctionDefaultModels(),
    listAvailableModels(appId, { onlyUsable: true }).catch(() => [] as AiModelOption[]),
  ]);
  const gesetzt: Array<{ fn: AiFunctionKey | null; model: string }> = [
    ...(app.model ? [{ fn: null, model: app.model }] : []),
    ...(Object.entries(app.functions) as Array<[AiFunctionKey, string]>).map(([fn, model]) => ({
      fn,
      model,
    })),
  ];
  const ungueltig = (
    await Promise.all(
      gesetzt.map(async (g) => {
        const grund = await warumNichtErlaubt(appId, g.model);
        return grund ? { ...g, grund } : null;
      })
    )
  ).filter((x): x is NonNullable<typeof x> => x !== null);
  res.json({
    data: {
      app: app satisfies AppModelStandards,
      instanz: { model: instanzModel, functions: instanzFunktionen },
      keys: AI_FUNCTION_KEYS,
      inherits: AI_FUNCTION_INHERITS,
      models,
      ungueltig,
    },
  });
});

// PUT /api/admin/apps/:appId/ki-standards { fnKey: string | null, model: string } — `fnKey: null`
// sets the general default model of the app; an empty `model` deletes (then the instance applies).
appKiStandardsRouter.put('/apps/:appId/ki-standards', async (req, res) => {
  const appId = parseId(req.params['appId']);
  await assertApp(appId);
  const { fnKey, model } = req.body as { fnKey?: unknown; model?: unknown };
  if (fnKey !== null && (typeof fnKey !== 'string' || !isAiFunctionKey(fnKey))) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `fnKey must be null or one of: ${AI_FUNCTION_KEYS.join(', ')}`
    );
  }
  if (typeof model !== 'string') {
    throw new AppError(400, 'BAD_REQUEST', 'model (string) is required (empty string clears it)');
  }
  const fn = fnKey as AiFunctionKey | null;
  const key = appModelKey(appId, fn);
  const wert = model.trim();
  const vorher = await loadAppModelStandards(appId);
  const alt = fn ? (vorher.functions[fn] ?? null) : vorher.model;
  if (!wert) {
    await deleteInstanceSetting(key);
  } else {
    // An app default names its connection (`@slug/…`): otherwise it would again depend on the
    // default connection of the instance — exactly the divergence that ADR 0467 reports.
    const grund = await warumNichtErlaubt(appId, wert);
    if (grund) {
      const text: Record<string, { text: string; key: string }> = {
        'ohne-verbindung': {
          text: `"${wert}" names no connection — expected @connection/model.`,
          key: 'serverErrors.appKiStandards.noConnection',
        },
        'verbindung-fehlt': {
          text: `The connection of "${wert}" does not exist.`,
          key: 'serverErrors.appKiStandards.connectionMissing',
        },
        'verbindung-inaktiv': {
          text: `The connection of "${wert}" is inactive.`,
          key: 'serverErrors.appKiStandards.connectionInactive',
        },
        'nicht-freigegeben': {
          text:
            `"${wert}" is not granted for this app — grant it first under "AI & knowledge › ` +
            'AI models › Grants".',
          key: 'serverErrors.appKiStandards.notGranted',
        },
      };
      const eintrag = text[grund];
      const fehler = new AppError(400, 'VALIDATION_ERROR', eintrag?.text ?? grund);
      throw eintrag ? fehler.withMessageKey(eintrag.key, { model: wert }) : fehler;
    }
    await setInstanceSetting(key, wert, req.auth?.username);
  }
  await audit({
    appId,
    username: req.auth!.username,
    action: 'update',
    objectType: 'ai_app_standard',
    objectId: fn ?? 'default',
    before: { modell: alt },
    after: { modell: wert || null },
  });
  res.json({ data: { fnKey: fn, model: wert || null } });
});

// GET /api/admin/apps/:appId/ki-nutzung — where the app uses AI (with a verdict per place), which
// grants no place needs, and which quota applies to it (ADR 0471). Read-only.
appKiStandardsRouter.get('/apps/:appId/ki-nutzung', async (req, res) => {
  const appId = parseId(req.params['appId']);
  await assertApp(appId);
  res.json({ data: await kiUebersicht(appId, resolveLocale(req)) });
});

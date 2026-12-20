import { Router } from 'express';
import { llmGrantInputSchema } from '@morfira/zod-schemas';
import type { LlmGrantInput } from '@morfira/zod-schemas';

import { validateBody, AppError, audit, parseId, pool } from './shared.js';
import {
  ENV_CONNECTION_SLUG,
  formatModelRef,
  listLlmConnections,
} from '../../services/ai/llm-connections.js';
import { loadLlmStandard } from '../../services/ai/llm-grants.js';

/**
 * Grants of global AI connections for an app (ADR 0223) — the same design as the
 * connector grants (ADR 0222): one row in `application_llm_grant`, effective immediately (the
 * runtime checks it on every model call), audited. Maintained since ADR 0468 in **one**
 * matrix of the instance (“KI & Wissen › KI-Modelle › Freigaben” (AI & Knowledge › AI models › grants), `GET /llm-grants`); the app shows
 * its grants in the “Datenzugriff” (data access) tab only read-only. Unlike with the connectors there is
 * a default view: the instance's default AI is free without a grant, the response names it,
 * so that the UI can label it that way.
 */
export const llmGrantsRouter = Router();

async function assertApp(appId: number): Promise<void> {
  const r = await pool.query('SELECT 1 FROM app.application WHERE id = $1', [appId]);
  if (r.rowCount === 0) throw new AppError(404, 'NOT_FOUND', 'App not found');
}

interface GrantRow {
  id: number;
  connection_slug: string;
  model: string | null;
  erteilt_von: string | null;
  erteilt_am: Date | null;
}

/** The default AI as an identifier (`@connection/model`) — for display and comparison. */
function standardBezeichner(models: ReadonlySet<string>): string[] {
  return [...models].map((k) => {
    const [slug = '', model = ''] = k.split('\n');
    return formatModelRef(slug, model);
  });
}

const isoOderNull = (d: Date | null): string | null => (d ? new Date(d).toISOString() : null);

// GET /api/admin/llm-grants — the matrix of the instance (ADR 0468): all apps, all global
// connections, all grants and the free default AI in one response. Writing happens via the
// per-app routes below — a grant remains one row per app, connection and model.
llmGrantsRouter.get('/llm-grants', async (_req, res) => {
  const [connections, std, apps, grants] = await Promise.all([
    listLlmConnections(null),
    loadLlmStandard(),
    pool.query<{ id: number; slug: string; name: string; system_key: string | null }>(
      'SELECT id, slug, name, system_key FROM app.application ORDER BY name, id'
    ),
    pool.query<GrantRow & { app_id: number }>(
      `SELECT id, app_id, connection_slug, model, erteilt_von, erteilt_am
         FROM app.application_llm_grant
        ORDER BY app_id, connection_slug, model NULLS FIRST`
    ),
  ]);
  res.json({
    data: {
      standard: { connectionSlug: std.connectionSlug, models: standardBezeichner(std.models) },
      apps: (apps.rows ?? []).map((a) => ({
        id: a.id,
        slug: a.slug,
        name: a.name,
        bestandteil: a.system_key !== null,
      })),
      connections: connections.map((c) => ({
        slug: c.slug,
        name: c.name,
        isActive: c.isActive,
        isStandard: c.slug === std.connectionSlug,
      })),
      grants: (grants.rows ?? []).map((g) => ({
        id: g.id,
        appId: g.app_id,
        connectionSlug: g.connection_slug,
        model: g.model,
        erteiltVon: g.erteilt_von,
        erteiltAm: isoOderNull(g.erteilt_am),
      })),
    },
  });
});

// GET /api/admin/apps/:appId/llm-grants — the global connections, each with their grants, and
// the default AI of the instance (free for every app).
llmGrantsRouter.get('/apps/:appId/llm-grants', async (req, res) => {
  const appId = parseId(req.params['appId']);
  await assertApp(appId);
  const [connections, std, grants] = await Promise.all([
    listLlmConnections(null),
    loadLlmStandard(),
    pool.query<GrantRow>(
      `SELECT id, connection_slug, model, erteilt_von, erteilt_am
         FROM app.application_llm_grant WHERE app_id = $1
        ORDER BY connection_slug, model NULLS FIRST`,
      [appId]
    ),
  ]);
  res.json({
    data: {
      standard: { connectionSlug: std.connectionSlug, models: standardBezeichner(std.models) },
      connections: connections.map((c) => ({
        slug: c.slug,
        name: c.name,
        isActive: c.isActive,
        isStandard: c.slug === std.connectionSlug,
        grants: (grants.rows ?? [])
          .filter((g) => g.connection_slug === c.slug)
          .map((g) => ({
            id: g.id,
            model: g.model,
            erteiltVon: g.erteilt_von,
            erteiltAm: isoOderNull(g.erteilt_am),
          })),
      })),
    },
  });
});

// POST /api/admin/apps/:appId/llm-grants { connectionSlug, model? } — release a model (or all models)
// of a global connection for the app.
llmGrantsRouter.post(
  '/apps/:appId/llm-grants',
  validateBody(llmGrantInputSchema),
  async (req, res) => {
    const appId = parseId(req.params['appId']);
    const { connectionSlug, model } = req.body as LlmGrantInput;
    await assertApp(appId);
    // Only global connections (including `env`) — an app-own one needs no grant, a foreign one
    // the app must not see at all.
    const conn = (await listLlmConnections(null)).find((c) => c.slug === connectionSlug);
    if (!conn) {
      throw new AppError(
        400,
        'VALIDATION_ERROR',
        `No global AI connection "${connectionSlug}"`
      ).withMessageKey('serverErrors.llmGrants.noGlobalConnection', { connectionSlug });
    }
    const row = await pool.query<{ id: number }>(
      `INSERT INTO app.application_llm_grant
         (app_id, connection_slug, llm_connection_id, model, erteilt_von)
       VALUES ($1, $2, $3, $4, $5)
       ON CONFLICT (app_id, connection_slug, (coalesce(model, '')))
       DO UPDATE SET erteilt_von = EXCLUDED.erteilt_von, erteilt_am = now()
       RETURNING id`,
      [
        appId,
        conn.slug,
        conn.slug === ENV_CONNECTION_SLUG ? null : conn.id,
        model ?? null,
        req.auth!.username,
      ]
    );
    await audit({
      appId,
      username: req.auth!.username,
      action: 'grant',
      objectType: 'llm_grant',
      objectId: conn.slug,
      after: { verbindung: conn.slug, modell: model ?? null },
    });
    res.status(201).json({ data: { id: row.rows[0]!.id } });
  }
);

// DELETE /api/admin/apps/:appId/llm-grants/:grantId — withdraw the grant (effective on the next call).
llmGrantsRouter.delete('/apps/:appId/llm-grants/:grantId', async (req, res) => {
  const appId = parseId(req.params['appId']);
  const grantId = parseId(req.params['grantId']);
  const del = await pool.query<{ connection_slug: string; model: string | null }>(
    `DELETE FROM app.application_llm_grant WHERE id = $1 AND app_id = $2
     RETURNING connection_slug, model`,
    [grantId, appId]
  );
  const weg = del.rows[0];
  if (!weg) throw new AppError(404, 'NOT_FOUND', 'Grant not found');
  await audit({
    appId,
    username: req.auth!.username,
    action: 'revoke',
    objectType: 'llm_grant',
    objectId: weg.connection_slug,
    before: { verbindung: weg.connection_slug, modell: weg.model },
  });
  res.json({ data: { id: grantId } });
});

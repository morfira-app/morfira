import { Router } from 'express';
import type { FileAction, PiiAction } from '@morfira/builder-shared';
import {
  createLlmConnectionSchema,
  updateLlmConnectionSchema,
  type CreateLlmConnectionInput,
  type UpdateLlmConnectionInput,
} from '@morfira/zod-schemas';

import {
  AppError,
  audit,
  isUniqueViolation,
  parseId,
  parseScope,
  pool,
  setSecret,
  validateBody,
} from './shared.js';
import { nameVergeben } from '../../middleware/error-handler.js';
import {
  AI_DEFAULT_CONNECTION_KEY,
  ENV_CONNECTION_SLUG,
  connectionDataLocation,
  connectionFileAction,
  connectionPiiAction,
  findConnectionBySlug,
  listLlmConnections,
} from '../../services/ai/llm-connections.js';
import { probeLlmConnection, vergissModelllisten } from '../../services/ai/llm-client.js';
import {
  ladeModellStandards,
  standardUeberdeckungen,
} from '../../services/ai/standard-ueberdeckung.js';
import { listLlmProviderTypes } from '../../services/ai/providers/registry.js';
import {
  deleteInstanceSetting,
  getInstanceSetting,
  setInstanceSetting,
} from '../../services/instance-settings.js';

/**
 * Administration of the **LLM connections** (migration 108, ADR 0065) — app-scoped under `/apps/:appId/…` and
 * cross-app under `/global/…`, like the data sources (migration 107). The same rules: the database holds
 * only connection metadata, the key travels as `secret_ref` via the secrets seam.
 */
export const llmRouter = Router();

const SCOPED = (suffix: string): string[] => [`/apps/:appId/${suffix}`, `/global/${suffix}`];

/**
 * Accepts a key passed in plain text, stores it **encrypted** in the
 * secret store and returns the reference that is saved on the connection.
 *
 * This way the plain text never lands in a column that would keep it (coding rule 15e) — and the
 * operator does not have to first create a secret and type out its name just to set up
 * a connection. The name is derived from the slug and thus stable: saving again
 * rotates the same entry instead of leaving another one behind with every change.
 */
async function storeApiKey(
  appId: number | null,
  slug: string,
  apiKey: string,
  username: string
): Promise<string> {
  const key = `${slug.replace(/[^a-z0-9]+/g, '_')}_api_key`;
  await setSecret(appId, key, apiKey, username);
  return `db:${key}`;
}

/** The connection as the UI sees it — never with a resolved key. */
interface ConnectionDto {
  id: number;
  name: string;
  slug: string;
  provider: string;
  config: Record<string, unknown>;
  secret_ref: string | null;
  is_active: boolean;
  is_global: boolean;
  /** The implicit env connection cannot be changed — it is in the `.env`, not in the DB. */
  is_env: boolean;
  /**
   * Does the connection leave the house? The **effective** classification (ADR 0186) — set or derived
   * from the address —, so that the UI does not have to guess itself.
   */
  data_location: 'local' | 'external';
  data_location_source: 'admin' | 'address';
  /** What happens to personal-data patterns (ADR 0255) — effective, not just stored. */
  pii_action: PiiAction;
  pii_action_source: 'admin' | 'default' | 'local';
  /** Whether images and PDFs go out (ADR 0256) — effective, not just stored. */
  file_action: FileAction;
  file_action_source: 'admin' | 'default' | 'local';
  /**
   * Only at instance level, only for global connections: the apps with a grant (ADR 0223)
   * — otherwise the admin would take a connection to be usable everywhere that, outside the default AI,
   * only granted apps can reach.
   */
  granted_apps?: string[];
}

// GET /api/admin/apps/:appId/llm-connections | /api/admin/global/llm-connections
llmRouter.get(SCOPED('llm-connections'), async (req, res) => {
  const appId = parseScope(req.params['appId']);
  const connections = await listLlmConnections(appId);
  const [defaultSlug, modellStandards, freigaben] = await Promise.all([
    getInstanceSetting(AI_DEFAULT_CONNECTION_KEY),
    ladeModellStandards(),
    appId === null
      ? pool.query<{ connection_slug: string; apps: string[] }>(
          `SELECT g.connection_slug, array_agg(DISTINCT a.name ORDER BY a.name) AS apps
             FROM app.application_llm_grant g JOIN app.application a ON a.id = g.app_id
            GROUP BY g.connection_slug`
        )
      : Promise.resolve(null),
  ]);
  const grantedApps = new Map(
    (freigaben?.rows ?? []).map((r) => [r.connection_slug, r.apps] as const)
  );
  const data: ConnectionDto[] = connections.map((c) => {
    const ort = connectionDataLocation(c);
    const pii = connectionPiiAction(c, ort.location);
    const dateien = connectionFileAction(c, ort.location);
    return {
      id: c.id,
      name: c.name,
      slug: c.slug,
      provider: c.provider,
      config: c.config,
      secret_ref: c.secretRef,
      is_active: c.isActive,
      is_global: c.appId === null,
      is_env: c.slug === ENV_CONNECTION_SLUG,
      data_location: ort.location,
      data_location_source: ort.source,
      pii_action: pii.action,
      pii_action_source: pii.source,
      file_action: dateien.action,
      file_action_source: dateien.source,
      ...(appId === null && c.appId === null
        ? { granted_apps: grantedApps.get(c.slug) ?? [] }
        : {}),
    };
  });
  res.json({
    data: {
      connections: data,
      providers: listLlmProviderTypes(),
      defaultSlug,
      // Which model defaults cover the instance's default connection (ADR 0467): the
      // UI would otherwise mark a connection as “Default” that calls without a model never reach.
      // A default connection per app no longer exists since ADR 0470.
      defaultOverriddenBy: standardUeberdeckungen(defaultSlug, modellStandards),
    },
  });
});

// POST /api/admin/global/llm-connections — create only in the instance (ADR 0469); the app path
// answers 400 with the place where it works.
llmRouter.post(
  SCOPED('llm-connections'),
  validateBody(createLlmConnectionSchema),
  async (req, res) => {
    const appId = parseScope(req.params['appId']);
    // Only the instance creates connections (ADR 0469): provider, key and data location are the operator's
    // business; which app uses a connection is stated by the grant (ADR 0468). The database
    // holds the same bolt (`llm_connection_nur_global`, migration 275) — here with an understandable response.
    if (appId !== null) {
      throw new AppError(
        400,
        'BAD_REQUEST',
        'AI connections are created at instance level (AI & Knowledge › AI models › Connections); ' +
          'grants decide which app uses them.'
      ).withMessageKey('serverErrors.llm.connectionsAtInstance');
    }
    const { name, slug, provider, config, secretRef, apiKey } =
      req.body as CreateLlmConnectionInput;
    if (slug === ENV_CONNECTION_SLUG) {
      throw new AppError(400, 'BAD_REQUEST', `The slug '${ENV_CONNECTION_SLUG}' is reserved`);
    }
    // A plain-text key sent along wins: it is stored encrypted, only the resulting
    // reference is saved.
    const ref = apiKey
      ? await storeApiKey(appId, slug, apiKey, req.auth!.username)
      : (secretRef ?? null);
    try {
      const result = await pool.query(
        `INSERT INTO app.llm_connection (app_id, name, slug, provider, config, secret_ref, created_by)
       VALUES ($1, $2, $3, $4, $5, $6, $7)
       RETURNING id, name, slug, provider, config, secret_ref, is_active`,
        [appId, name, slug, provider, JSON.stringify(config), ref, req.auth!.username]
      );
      const created = result.rows[0] as Record<string, unknown>;
      vergissModelllisten();
      await audit({
        appId,
        username: req.auth!.username,
        action: 'create',
        objectType: 'llm_connection',
        objectId: created['id'] as number,
        after: { name, slug, provider, global: appId === null },
      });
      res.status(201).json({ data: created });
    } catch (err) {
      if (isUniqueViolation(err)) {
        // The slug is unique instance-wide because it appears in stored model identifiers.
        throw nameVergeben(`An LLM connection with slug "${slug}" already exists`, slug);
      }
      throw err;
    }
  }
);

// PUT /api/admin/llm-connections/:id — update (the slug stays: it is embedded in stored configs)
llmRouter.put('/llm-connections/:id', validateBody(updateLlmConnectionSchema), async (req, res) => {
  const id = parseId(req.params['id']);
  const { name, provider, config, secretRef, apiKey, isActive } =
    req.body as UpdateLlmConnectionInput;
  const sets: string[] = [];
  const values: unknown[] = [];
  // The secret name hangs on the slug, which the update path does not change — so read it from the row.
  let effectiveSecretRef = secretRef;
  if (apiKey) {
    const owner = await pool.query<{ app_id: number | null; slug: string }>(
      'SELECT app_id, slug FROM app.llm_connection WHERE id = $1',
      [id]
    );
    const row = owner.rows[0];
    if (!row) throw new AppError(404, 'NOT_FOUND', 'LLM connection not found');
    effectiveSecretRef = await storeApiKey(row.app_id, row.slug, apiKey, req.auth!.username);
  }
  if (name !== undefined) {
    sets.push(`name = $${sets.length + 1}`);
    values.push(name);
  }
  if (provider !== undefined) {
    sets.push(`provider = $${sets.length + 1}`);
    values.push(provider);
  }
  if (config !== undefined) {
    sets.push(`config = $${sets.length + 1}`);
    values.push(JSON.stringify(config));
  }
  if (effectiveSecretRef !== undefined) {
    sets.push(`secret_ref = $${sets.length + 1}`);
    values.push(effectiveSecretRef);
  }
  if (isActive !== undefined) {
    sets.push(`is_active = $${sets.length + 1}`);
    values.push(isActive);
  }
  if (sets.length === 0) throw new AppError(400, 'BAD_REQUEST', 'No fields to update');
  sets.push('updated_at = NOW()');
  values.push(id);
  const result = await pool.query(
    `UPDATE app.llm_connection SET ${sets.join(', ')} WHERE id = $${values.length}
     RETURNING id, app_id, name, slug, provider, config, secret_ref, is_active`,
    values
  );
  const row = result.rows[0] as { app_id: number | null } | undefined;
  if (!row) throw new AppError(404, 'NOT_FOUND', 'LLM connection not found');
  // A new key under the same reference did not change the storage key (ADR 0492).
  vergissModelllisten();
  await audit({
    appId: row.app_id,
    username: req.auth!.username,
    action: 'update',
    objectType: 'llm_connection',
    objectId: id,
  });
  res.json({ data: row });
});

// DELETE /api/admin/llm-connections/:id — real deletion (unlike the connector, no soft delete:
// a connection has no history that anything hangs on; its slug should become free again).
llmRouter.delete('/llm-connections/:id', async (req, res) => {
  const id = parseId(req.params['id']);
  const result = await pool.query<{ id: number; app_id: number | null; slug: string }>(
    'DELETE FROM app.llm_connection WHERE id = $1 RETURNING id, app_id, slug',
    [id]
  );
  const row = result.rows[0];
  if (!row) throw new AppError(404, 'NOT_FOUND', 'LLM connection not found');
  vergissModelllisten();
  // A deleted connection must not remain as the default — otherwise every AI call would run
  // into “connection does not exist” without anything conspicuous being visible in the UI.
  if ((await getInstanceSetting(AI_DEFAULT_CONNECTION_KEY)) === row.slug) {
    await deleteInstanceSetting(AI_DEFAULT_CONNECTION_KEY);
  }
  await audit({
    appId: row.app_id,
    username: req.auth!.username,
    action: 'delete',
    objectType: 'llm_connection',
    objectId: id,
  });
  res.json({ data: { id } });
});

/**
 * POST /api/admin/llm-connections/:slug/test — really talks to the backend.
 *
 * The test **always** makes a real, authenticated call (a one-word answer with a
 * tiny token limit). A model list alone does not suffice: OpenRouter's `/models` is
 * **public** — the test reported “connection successful” and had never touched the key;
 * the first real chat would then have failed with 401. That is the kind of false alarm that is worse
 * than no test at all. The model count comes in addition, where the driver provides it.
 */
llmRouter.post('/llm-connections/:slug/test', async (req, res) => {
  const slugParam = req.params['slug'];
  const slug = Array.isArray(slugParam) ? (slugParam[0] ?? '') : (slugParam ?? '');
  const conn = await findConnectionBySlug(slug);
  if (!conn) throw new AppError(404, 'NOT_FOUND', 'LLM connection not found');

  try {
    // The call itself lies in the facade: it is a model call like any other and therefore goes
    // through the counting point (ADR 0180).
    const { models, reply } = await probeLlmConnection(conn);
    // Whoever tests wants to see today's state — also in the model selection (ADR 0492).
    vergissModelllisten();
    res.json({
      data: {
        ok: true,
        ...(models !== undefined ? { models } : {}),
        reply: reply.slice(0, 80),
      },
    });
  } catch (err) {
    throw new AppError(
      400,
      'CONNECTOR_ERROR',
      err instanceof Error ? err.message : 'LLM connection test failed'
    );
  }
});

// PUT /api/admin/global/llm-default { slug } — which connection applies when a model identifier
// names none. Empty slug = delete the setting. The app path answers 400 (ADR 0470): an app
// chooses a default model (`…/apps/:appId/ki-standards`) that names its connection itself.
llmRouter.put(SCOPED('llm-default'), async (req, res) => {
  const appId = parseScope(req.params['appId']);
  if (appId !== null) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      'An app no longer has a default connection, but model defaults (AI of this app).'
    ).withMessageKey('serverErrors.llm.noAppDefaultConnection');
  }
  const raw = (req.body as { slug?: unknown }).slug;
  if (typeof raw !== 'string') throw new AppError(400, 'BAD_REQUEST', 'slug (string) is required');
  const slug = raw.trim();
  const key = AI_DEFAULT_CONNECTION_KEY;
  if (!slug) {
    await deleteInstanceSetting(key);
    res.json({ data: { slug: null } });
    return;
  }
  const conn = await findConnectionBySlug(slug);
  if (!conn) throw new AppError(404, 'NOT_FOUND', `LLM connection '${slug}' not found`);
  await setInstanceSetting(key, slug, req.auth?.username);
  res.json({ data: { slug } });
});

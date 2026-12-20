import type { PoolClient } from 'pg';

import { pool } from '../../db/pool.js';
import { AppError } from '../../middleware/error-handler.js';
import { AI_DEFAULT_MODEL_KEY } from '../instance-settings.js';
import type { AiUsageKind } from './cost-bearer.js';
import { instanceDefaultConnection, parseModelRef, type LlmConnection } from './llm-connections.js';

/**
 * Grants of global AI connections (ADR 0223) — the same design as the global connectors
 * (ADR 0222), with one deliberately decided exception: **the instance's default AI
 * stays free.** Every app uses it without a grant; it is limited via the
 * AI quota (ADR 0181). Every **further** model of a global connection — another model
 * of the default connection, another connection, a Core setup — needs a row in
 * `application_llm_grant`.
 *
 * “Default” means technically: every instance-wide set default model (`ai.default_model`,
 * `ai.default_model.<function>`) and — as long as `ai.default_model` is missing — the own default model
 * of the instance's default connection (`ai.default_connection`, otherwise the first active one — the same
 * rule as `resolveLlm` without an app). These are exactly the targets on which a call lands that chooses
 * none itself — and which only an admin can set. An app-specific default connection does **not** count: if it points to a global one,
 * that one needs the grant (the administration creates it when setting).
 *
 * It is checked at the one choke point of all model calls (`llm-client.ts`), after the choice of
 * connection and model and **before** driver, secret and quota.
 */

/** A model of the default AI — connection + model name, as one key. */
const schluessel = (slug: string, model: string): string => `${slug}\n${model}`;

/** The instance's default AI: what every app uses without a grant. */
export interface LlmStandard {
  /** The instance's default connection (`null` if none is set up). */
  connectionSlug: string | null;
  /**
   * Connections whose **own** default model belongs to the default AI: the default connection,
   * as long as no global default model overrides it, and every one that a setting
   * names without a model (`@<slug>`).
   */
  defaultModelOf: ReadonlySet<string>;
  /** The explicitly set default models (connection + model). */
  models: ReadonlySet<string>;
}

export interface LlmGrant {
  connectionSlug: string;
  /** `null` = all models of the connection. */
  model: string | null;
}

/** Kinds that need no grant — with a reason, not out of convenience. */
const OHNE_FREIGABE: ReadonlySet<AiUsageKind> = new Set<AiUsageKind>([
  // The build agent is a tool of the global admin (reachable only behind `requireAdmin`), not a
  // use by the app: it chooses its model while building, and a grant it can give itself
  // anyway would protect nothing — it would only couple the choice of the build model to what
  // the app may do at runtime (and would shut down the test bench, which builds on throwaway apps).
  'builder',
  // The image verdict of the test bench (ADR 0481/0492) is the same: a measuring instrument of the global
  // admin (`/api/admin/pruefstand/sicht-urteil`, behind `requireAdmin`, no tool of the assistant,
  // no MCP path). The `appId` only assigns the usage to the measured app — the app does not use the model.
  // Without this line every verdict via a throwaway or reference app ran into 403, while the
  // status reported “images allowed” (model runs 2026-11-20, F1). PII and file rules still apply.
  'sicht',
  // The connection test checks exactly one connection for the administration (does not run via
  // the checkpoint anyway, is listed here for completeness).
  'probe',
]);

/** The default model that a connection brings itself (`config.defaultModel`). */
function eigenesStandardmodell(conn: LlmConnection): string | null {
  const m = conn.config['defaultModel'];
  return typeof m === 'string' && m !== '' ? m : null;
}

/** The instance's default AI — one query of the settings plus the default connection. */
export async function loadLlmStandard(): Promise<LlmStandard> {
  const [conn, settings] = await Promise.all([
    instanceDefaultConnection(),
    pool.query<{ key: string; value: string }>(
      'SELECT key, value FROM app.instance_setting WHERE key = $1 OR key LIKE $2',
      [AI_DEFAULT_MODEL_KEY, `${AI_DEFAULT_MODEL_KEY}.%`]
    ),
  ]);
  const rows = settings?.rows ?? [];
  const connectionSlug = conn?.slug ?? null;
  // A global default model overrides that of the connection: no call without a choice of its own reaches
  // it then — so it is not “default” either.
  const ueberdeckt = rows.some((r) => r.key === AI_DEFAULT_MODEL_KEY && r.value !== '');
  const defaultModelOf = new Set<string>(connectionSlug && !ueberdeckt ? [connectionSlug] : []);
  const models = new Set<string>();
  const eigenes = conn ? eigenesStandardmodell(conn) : null;
  if (connectionSlug && eigenes && !ueberdeckt) models.add(schluessel(connectionSlug, eigenes));
  for (const { value } of rows) {
    const ref = parseModelRef(value);
    const slug = ref.slug ?? connectionSlug;
    if (!slug) continue;
    // `@<slug>` without a model means the default model of this connection.
    if (ref.model) models.add(schluessel(slug, ref.model));
    else defaultModelOf.add(slug);
  }
  return { connectionSlug, defaultModelOf, models };
}

/** The model the call actually runs with: the chosen one, otherwise that of the connection. */
export function wirksamesModell(conn: LlmConnection, model: string | undefined): string | null {
  return model !== undefined && model !== '' ? model : eigenesStandardmodell(conn);
}

/** Does this call belong to the instance's default AI? */
export function isStandardLlm(
  std: LlmStandard,
  conn: LlmConnection,
  model: string | undefined
): boolean {
  const wirksam = wirksamesModell(conn, model);
  if (std.defaultModelOf.has(conn.slug) && wirksam === eigenesStandardmodell(conn)) return true;
  return wirksam !== null && std.models.has(schluessel(conn.slug, wirksam));
}

/** Does one of the grants cover this call? `model IS NULL` releases the whole connection. */
export function isLlmGranted(
  grants: readonly LlmGrant[],
  conn: LlmConnection,
  model: string | undefined
): boolean {
  const wirksam = wirksamesModell(conn, model);
  return grants.some(
    (g) => g.connectionSlug === conn.slug && (g.model === null || g.model === wirksam)
  );
}

/** The grants of an app. */
export async function loadLlmGrants(appId: number): Promise<LlmGrant[]> {
  const res = await pool.query<{ connection_slug: string; model: string | null }>(
    'SELECT connection_slug, model FROM app.application_llm_grant WHERE app_id = $1',
    [appId]
  );
  return (res?.rows ?? []).map((r) => ({ connectionSlug: r.connection_slug, model: r.model }));
}

/**
 * Aborts with an explanation if an app wants to use a model of a global connection without a grant.
 * Free are: calls without an app (instance-wide workflow, administration), the app's own
 * connections, the instance's default AI and the kinds in `OHNE_FREIGABE`.
 */
export async function assertLlmUsable(
  scope: { appId: number | null; kind: AiUsageKind },
  conn: LlmConnection,
  model: string | undefined
): Promise<void> {
  if (scope.appId === null || conn.appId !== null || OHNE_FREIGABE.has(scope.kind)) return;
  const [std, grants] = await Promise.all([loadLlmStandard(), loadLlmGrants(scope.appId)]);
  if (isStandardLlm(std, conn, model) || isLlmGranted(grants, conn, model)) return;
  const wirksam = wirksamesModell(conn, model);
  const was = wirksam ? `The model "${wirksam}" of the` : 'The';
  const tail =
    'is not granted for this app — without a grant an app only uses the instance default AI. ' +
    'An administrator grants it under "AI & knowledge › AI models › Grants".';
  throw new AppError(
    403,
    'LLM_NOT_GRANTED',
    `${was} global AI connection "${conn.name}" ${tail}`
  ).withMessageKey(
    wirksam ? 'serverErrors.llmGrants.notGrantedModel' : 'serverErrors.llmGrants.notGranted',
    wirksam ? { model: wirksam, connection: conn.name } : { connection: conn.name }
  );
}

/**
 * Creates the grants for an app's use of global AI connections (SQL function from
 * migration 177 — the same rule as for the existing data). For import, version rollback and setting
 * an app-specific default connection: what the app brings along is what the admin who imports it wants.
 */
export async function grantUsedGlobalLlms(
  db: Pick<PoolClient, 'query'>,
  appId: number,
  von: string
): Promise<number> {
  const res = await db.query<{ n: number }>('SELECT app.globale_llm_freigeben($1, $2) AS n', [
    appId,
    von,
  ]);
  return Number(res.rows[0]?.n ?? 0);
}

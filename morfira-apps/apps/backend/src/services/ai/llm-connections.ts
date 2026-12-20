import {
  defaultDataLocation,
  effectiveFileAction,
  effectivePiiAction,
  isDataLocation,
  isFileAction,
  isPiiAction,
  type DataLocation,
  type FileAction,
  type PiiAction,
} from '@morfira/builder-shared';
import { pool } from '../../db/pool.js';
import { readLegacyAiEnv } from '../../config.js';
import { AppError } from '../../middleware/error-handler.js';
import { resolveSecret } from '../secrets/index.js';
import { getInstanceSetting } from '../instance-settings.js';
import { createLlmProvider, getLlmProviderMeta } from './providers/registry.js';
import type { LlmConnectionConfig, LlmProvider } from './providers/types.js';
import './providers/anthropic.js'; // registers the shipped anthropic driver as a side effect
import './providers/openai-compatible.js'; // registers the OpenAI-compatible driver (Core, Ollama, OpenRouter …)

/**
 * LLM **connections**: which language model backend this instance talks to — and with which
 * credentials (migration 108, ADR 0065).
 *
 * Before, there was exactly one, chosen via `AI_PROVIDER` and read from `process.env` at process
 * start. Now a connection is a record like a connector; several exist side by side,
 * app-specific or global (`app_id IS NULL`, like migration 107).
 *
 * No cache: an LLM call takes seconds, querying the connection table milliseconds — a
 * cache saves nothing here and would only bring an invalidation question that could not be answered without process-local,
 * authoritative state (multi-tenancy guardrail).
 */

/**
 * Settings key of the instance's default connection. A default connection **per app** has not existed
 * since ADR 0470 — an app chooses a default **model** that names its connection.
 */
export const AI_DEFAULT_CONNECTION_KEY = 'ai.default_connection';

/** Slug of the implicit connection from the process environment (see `envConnection`). */
export const ENV_CONNECTION_SLUG = 'env';
/**
 * Name of the env connection — English and stable like every server text (ADR 0591); the frontend
 * shows it in the person's language (`llm.envConnectionName`, `verbindungsName`). Not stored anywhere:
 * the connection is built from the environment on every read.
 */
export const ENV_CONNECTION_NAME = 'Environment (.env)';

export interface LlmConnection {
  /** `0` for the implicit env connection — it has no row in the database. */
  id: number;
  appId: number | null;
  name: string;
  slug: string;
  provider: string;
  config: Record<string, unknown>;
  secretRef: string | null;
  isActive: boolean;
}

interface DbRow {
  id: number;
  app_id: number | null;
  name: string;
  slug: string;
  provider: string;
  config: Record<string, unknown>;
  secret_ref: string | null;
  is_active: boolean;
}

function toConnection(r: DbRow): LlmConnection {
  return {
    id: r.id,
    appId: r.app_id,
    name: r.name,
    slug: r.slug,
    provider: r.provider,
    config: r.config ?? {},
    secretRef: r.secret_ref,
    isActive: r.is_active,
  };
}

/**
 * The connection that results from the **process environment** — the existing state before migration 108.
 *
 * Without it every existing deployment would lose its AI on update: there the configuration is in
 * the `.env`, and nobody has created a connection. It therefore appears as a regular (non-
 * deletable) connection with the slug `env` and behaves like any other. If the env configuration is missing,
 * it simply does not exist.
 */
export function envConnection(): LlmConnection | null {
  const env = readLegacyAiEnv();
  if (env.provider === 'openai-compatible' && !env.openAiBaseUrl) return null;
  if (env.provider === 'anthropic' && !env.anthropicApiKey) return null;

  const config: Record<string, unknown> = {
    ...(env.openAiBaseUrl ? { baseUrl: env.openAiBaseUrl } : {}),
    ...(env.model ? { defaultModel: env.model } : {}),
    // The env connection historically pointed to Morfira Core — there passing on the identity is
    // necessary (ADR-018), so that Core's knowledge ACL applies. New connections decide that themselves.
    forwardEndUser: true,
  };
  if (env.requestTimeoutSeconds > 0) config['timeoutSeconds'] = env.requestTimeoutSeconds;
  if (env.agentMaxTokens > 0) config['agentMaxTokens'] = env.agentMaxTokens;
  if (env.chatMaxTokens > 0) config['chatMaxTokens'] = env.chatMaxTokens;

  return {
    id: 0,
    appId: null,
    name: ENV_CONNECTION_NAME,
    slug: ENV_CONNECTION_SLUG,
    provider: env.provider,
    config,
    secretRef: env.provider === 'anthropic' ? 'env:ANTHROPIC_API_KEY' : 'env:AI_OPENAI_API_KEY',
    isActive: true,
  };
}

/**
 * All connections visible to a scope: the app's **own**, the **global** ones and the
 * implicit env connection. Order = display order (global first, then app-specific).
 */
export async function listLlmConnections(
  appId: number | null,
  { activeOnly = false }: { activeOnly?: boolean } = {}
): Promise<LlmConnection[]> {
  const where = appId === null ? 'app_id IS NULL' : '(app_id = $1 OR app_id IS NULL)';
  const res = await pool.query<DbRow>(
    `SELECT id, app_id, name, slug, provider, config, secret_ref, is_active
     FROM app.llm_connection
     WHERE ${where}${activeOnly ? ' AND is_active = true' : ''}
     ORDER BY (app_id IS NULL) DESC, name`,
    appId === null ? [] : [appId]
  );
  const env = envConnection();
  return [...(env ? [env] : []), ...res.rows.map(toConnection)];
}

/** A connection by its slug (unique instance-wide) — including the env connection. */
export async function findConnectionBySlug(slug: string): Promise<LlmConnection | null> {
  if (slug === ENV_CONNECTION_SLUG) return envConnection();
  const res = await pool.query<DbRow>(
    `SELECT id, app_id, name, slug, provider, config, secret_ref, is_active
     FROM app.llm_connection WHERE slug = $1`,
    [slug]
  );
  const row = res.rows[0];
  return row ? toConnection(row) : null;
}

/**
 * May a call from `appId` use this connection? Only the **global** ones (`app_id IS NULL`,
 * plus the env connection) and the app's **own** — the same view as `listLlmConnections`
 * (ADR 0172). The slug is unique instance-wide, and the model identifier `@<slug>/…` may come from the
 * end user: without this check a viewer of app A could run through the connection of
 * app B — on its key and its bill. Without an app scope (administration, workflows that are themselves
 * cross-app) it stays with the instance-wide lookup.
 */
function visibleInScope(conn: LlmConnection, appId: number | null): boolean {
  return appId === null || conn.appId === null || conn.appId === appId;
}

/**
 * Splits a model identifier into **connection + model**.
 *
 * `@openrouter/anthropic/claude-sonnet-4` → connection `openrouter`, model
 * `anthropic/claude-sonnet-4`. The leading `@` is necessary because model names themselves contain slashes
 * (OpenRouter) and colons (Ollama: `llama3:8b`) — without an unambiguous character
 * any separator would sooner or later become part of a real model name. An identifier without `@` means, as before,
 * only the model; the connection then follows from the default settings.
 */
export function parseModelRef(ref: string | undefined): { slug?: string; model?: string } {
  if (!ref) return {};
  if (!ref.startsWith('@')) return { model: ref };
  const slash = ref.indexOf('/');
  if (slash < 0) return { slug: ref.slice(1) };
  const model = ref.slice(slash + 1);
  return { slug: ref.slice(1, slash), ...(model ? { model } : {}) };
}

/** Reassembles the identifier (UI + model lists). */
export function formatModelRef(slug: string, model: string): string {
  return `@${slug}/${model}`;
}

/**
 * Which connection applies if the model identifier names none: the instance's default, otherwise —
 * if there is only one at all — exactly that one. The last step is deliberate: an operator with exactly
 * one backend should not have to configure anything. (Since ADR 0470 an app chooses a default model that
 * names its connection itself, instead of a default connection of its own.)
 */
async function defaultConnection(appId: number | null): Promise<LlmConnection | null> {
  const settingSlug = await getInstanceSetting(AI_DEFAULT_CONNECTION_KEY);
  if (settingSlug) {
    const byslug = await findConnectionBySlug(settingSlug);
    if (byslug?.isActive && visibleInScope(byslug, appId)) return byslug;
  }
  const all = await listLlmConnections(appId, { activeOnly: true });
  return all.length === 1 ? (all[0] as LlmConnection) : (all[0] ?? null);
}

/**
 * The default connection of the **instance** — the connection of the default AI that every app uses without
 * a grant (ADR 0223). The same rule as without an app scope: setting, otherwise the first active one.
 */
export function instanceDefaultConnection(): Promise<LlmConnection | null> {
  return defaultConnection(null);
}

/** The connection configuration with **resolved** key (exists only for the duration of the call). */
export async function buildProviderConfig(conn: LlmConnection): Promise<LlmConnectionConfig> {
  const cfg = conn.config;
  const apiKey = await resolveSecret(
    conn.secretRef,
    conn.appId === null ? {} : { appId: conn.appId }
  );
  const num = (key: string): number | undefined => {
    const v = cfg[key];
    return typeof v === 'number' && v > 0 ? v : undefined;
  };
  const timeoutSeconds = num('timeoutSeconds');
  const out: LlmConnectionConfig = {};
  if (typeof cfg['baseUrl'] === 'string' && cfg['baseUrl']) out.baseUrl = cfg['baseUrl'];
  if (apiKey) out.apiKey = apiKey;
  if (typeof cfg['defaultModel'] === 'string' && cfg['defaultModel']) {
    out.defaultModel = cfg['defaultModel'];
  }
  if (cfg['headers'] && typeof cfg['headers'] === 'object') {
    out.headers = cfg['headers'] as Record<string, string>;
  }
  if (timeoutSeconds !== undefined) out.timeoutMs = timeoutSeconds * 1000;
  const agentMax = num('agentMaxTokens');
  if (agentMax !== undefined) out.agentMaxTokens = agentMax;
  const chatMax = num('chatMaxTokens');
  if (chatMax !== undefined) out.chatMaxTokens = chatMax;
  if (cfg['forwardEndUser'] === true) out.forwardEndUser = true;
  if (cfg['denkenAus'] === 'reasoning_effort' || cfg['denkenAus'] === 'enable_thinking') {
    out.denkenAus = cfg['denkenAus'];
  }
  // In the house (Core, Ollama, vLLM): the ID and “Morfira counts itself” may go along (ADR 0463).
  if (connectionDataLocation(conn).location === 'local') out.eigeneAnlage = true;
  return out;
}

/** The classification of a connection and where it comes from (ADR 0186). */
export interface ConnectionDataLocation {
  location: DataLocation;
  /** `admin`: set on the connection · `address`: default from the address. */
  source: 'admin' | 'address';
}

/**
 * Does this connection leave the house? (ADR 0186.)
 *
 * A setting by the admin (`config.dataLocation`) wins. Otherwise the default from the address
 * (`defaultDataLocation`): loopback, private networks and service names of the bundle are in the house. The
 * address counts only if the driver reads it (`needsBaseUrl`) — the Anthropic driver
 * always talks to its provider, an entered local address would change nothing about that. An
 * unknown driver type counts as external.
 *
 * The env connection follows the same rule from its address (`AI_OPENAI_BASE_URL`; by default
 * `http://core-backend:8000/v1` ⇒ local — the Core path, E5). It cannot be set here:
 * it has no row, its configuration is in the `.env`.
 */
export function connectionDataLocation(conn: LlmConnection): ConnectionDataLocation {
  const fest = conn.config['dataLocation'];
  if (isDataLocation(fest)) return { location: fest, source: 'admin' };
  const baseUrl = conn.config['baseUrl'];
  const liestAdresse = getLlmProviderMeta(conn.provider)?.needsBaseUrl === true;
  return {
    location: defaultDataLocation(typeof baseUrl === 'string' ? baseUrl : null, liestAdresse),
    source: 'address',
  };
}

/** What happens with personal-data patterns and where the rule comes from (ADR 0255). */
export interface ConnectionPiiAction {
  action: PiiAction;
  /** `admin`: set on the connection · `default`: default · `local`: local, never takes effect. */
  source: 'admin' | 'default' | 'local';
}

/**
 * The effective PII action of a connection (ADR 0255): locally `off` always applies — a setting on
 * a local connection would stay without effect, so it is not reported as effective either. Externally
 * the admin's setting (`config.piiAction`) wins, otherwise the default `pseudonymize` (E1, E7).
 */
export function connectionPiiAction(
  conn: LlmConnection,
  location: DataLocation = connectionDataLocation(conn).location
): ConnectionPiiAction {
  if (location === 'local') return { action: 'off', source: 'local' };
  const fest = conn.config['piiAction'];
  return {
    action: effectivePiiAction(location, fest),
    source: isPiiAction(fest) ? 'admin' : 'default',
  };
}

export interface ConnectionFileAction {
  action: FileAction;
  /** `admin` = set on the connection, `default` = default `block`, `local` = has no effect. */
  source: 'admin' | 'default' | 'local';
}

/**
 * Whether images and PDFs go to this connection (ADR 0256). Locally always `allow`; externally the
 * admin's setting (`config.fileAction`), otherwise `block` — a scan cannot be filtered.
 */
export function connectionFileAction(
  conn: LlmConnection,
  location: DataLocation = connectionDataLocation(conn).location
): ConnectionFileAction {
  if (location === 'local') return { action: 'allow', source: 'local' };
  const fest = conn.config['fileAction'];
  return {
    action: effectiveFileAction(location, fest),
    source: isFileAction(fest) ? 'admin' : 'default',
  };
}

/** A ready-to-use provider instance for this connection. */
export async function instantiate(conn: LlmConnection): Promise<LlmProvider> {
  const provider = createLlmProvider(conn.provider, await buildProviderConfig(conn));
  if (!provider) {
    throw new AppError(
      503,
      'AI_NOT_CONFIGURED',
      `No LLM driver registered for provider '${conn.provider}'`
    );
  }
  return provider;
}

export interface ResolvedLlm {
  provider: LlmProvider;
  connection: LlmConnection;
  /** The model name **without** connection prefix — the way the backend expects it. */
  model?: string;
}

/** Connection and model of a call — chosen, but still without driver and without secret. */
export type LlmTarget = Omit<ResolvedLlm, 'provider'>;

/**
 * Chooses connection **and** model for a call: first the prefix in the identifier, otherwise the
 * scope's default connection. Without a configured connection a clean 503 instead of a
 * runtime error deep in the driver. Still without driver: whoever wants to check before the secret (the
 * grant of a global connection, ADR 0223) has connection and model in hand here.
 */
export async function resolveLlmTarget(
  modelRef: string | undefined,
  appId: number | null = null
): Promise<LlmTarget> {
  const { slug, model } = parseModelRef(modelRef);
  const found = slug ? await findConnectionBySlug(slug) : await defaultConnection(appId);
  // A foreign app connection reports itself like one that does not exist: the response should not
  // reveal which slugs other apps have created (ADR 0172).
  const connection = found && visibleInScope(found, appId) ? found : null;
  if (!connection) {
    throw new AppError(
      503,
      'AI_NOT_CONFIGURED',
      slug
        ? `LLM connection '${slug}' does not exist`
        : 'AI is not configured (no LLM connection set up)'
    );
  }
  if (!connection.isActive) {
    throw new AppError(503, 'AI_NOT_CONFIGURED', `LLM connection '${connection.slug}' is inactive`);
  }
  return { connection, ...(model ? { model } : {}) };
}

/** The ready-to-use driver of a chosen connection — a clean 503 if something is missing. */
export async function instantiateConfigured(connection: LlmConnection): Promise<LlmProvider> {
  const provider = await instantiate(connection);
  if (!provider.isConfigured()) {
    throw new AppError(
      503,
      'AI_NOT_CONFIGURED',
      `LLM connection '${connection.slug}' is incomplete (missing base URL or API key)`
    );
  }
  return provider;
}

/** Connection, model **and** driver in one step (`resolveLlmTarget` + `instantiateConfigured`). */
export async function resolveLlm(
  modelRef: string | undefined,
  appId: number | null = null
): Promise<ResolvedLlm> {
  const target = await resolveLlmTarget(modelRef, appId);
  return { ...target, provider: await instantiateConfigured(target.connection) };
}

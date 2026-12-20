import { istCoreVerbindung } from '@morfira/zod-schemas';

import { buildProviderConfig, listLlmConnections, type LlmConnection } from './llm-connections.js';

/**
 * What the commissioning status needs to know about Morfira Core — and only Core itself can
 * answer (Core ADR-022):
 *
 * - **Does the key Apps talks with carry `act_as`?** Without it Core ignores the identity that is sent
 *   along (ADR-018): every Apps user is anonymous, private notes are impossible, documents with
 *   access restrictions are invisible to everyone. That was the actual state of every standard installation —
 *   nothing reported it.
 * - **Does the knowledge base search by meaning?** The test embedder counts letters; its hits look
 *   like search results and even worsen note search (spike V2: 4 instead of 7 of 12).
 *
 * “Morfira Core” is the connection that passes on the identity (`forwardEndUser`) — the same
 * property that identifies it as an own facility (`openai-compatible.ts`). A third-party provider
 * is never asked: it does not know the endpoint, and would otherwise get requests for no reason.
 */

export interface CoreCollectionStatus {
  name: string;
  embedderPlugin: string;
  embeddingDim: number;
  /** `null`: the embedder plugin is not loaded in Core — then no search is possible at all. */
  semantic: boolean | null;
  chunks: number;
  migrationRunning: boolean;
}

/** A Core model: does it leave the house, and how does Core protect it (Core ADR-050/051/052)? */
export interface CorePrivacyModel {
  name: string;
  dataLocation: 'local' | 'external';
  /** `set` = fixed on the model, `derived` = from the address. */
  dataLocationSource: 'set' | 'derived';
  piiAction: 'pseudonymize' | 'redact' | 'block' | 'measure' | 'off';
  fileAction: 'block' | 'allow';
}

/** A Core setup and the models it calls (`partial`: an agent may have more). */
export interface CorePrivacySetup {
  slug: string;
  mode: string;
  models: string[];
  partial: boolean;
  guardrail: boolean;
}

export interface CorePrivacy {
  models: CorePrivacyModel[];
  setups: CorePrivacySetup[];
}

/** A check of Core. Network probes (embedder, models) come from Core's cache (Core
 *  ADR-072): `checkedAt` says when probing happened, `pending` that there is no result yet. */
export interface CoreOperationsCheck {
  name: string;
  status: string;
  /** English fallback; the UI formulates `key` with `data` in the person's language (ADR 0591). */
  detail: string;
  /** Stable reason of Core, unique across its checks — `betriebsCheck.detail.core.<key>`. */
  key?: string;
  /** The check's raw values, only the plain ones (strings, numbers, booleans) — lists and objects
   *  of Core are not needed for the sentence. */
  data?: Record<string, string | number | boolean>;
  checkedAt?: string;
  pending?: boolean;
}

/** Core's operating state (Core ADR-064) — reported only for keys with `act_as`/`admin`. */
export interface CoreOperations {
  status: string;
  checks: CoreOperationsCheck[];
}

export interface CoreSetupStatus {
  identity: { subject: string | null; scopes: string[]; actAs: boolean };
  collections: CoreCollectionStatus[];
  /** `null`: a Core before ADR-052 does not yet report the data protection situation. */
  privacy: CorePrivacy | null;
  /** `fehlt` (missing): Core does not report it (before ADR-064, or the key carries no `act_as`);
   *  `null`: Core could not determine it. */
  operations: CoreOperations | null | 'fehlt';
}

export type CoreStatusResult =
  | { kind: 'no-core' }
  | { kind: 'unreachable'; connection: string; reason: string }
  | { kind: 'ok'; connection: string; status: CoreSetupStatus };

/** The status question must not hold up the start screen — a slow Core is a finding. */
const TIMEOUT_MS = 3000;

export function findCoreConnection(connections: LlmConnection[]): LlmConnection | undefined {
  return connections.find(istCoreVerbindung);
}

const isRecord = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

const PII_AKTIONEN = ['pseudonymize', 'redact', 'block', 'measure', 'off'] as const;

/**
 * Pure: the `privacy` part (Core ADR-052). An unknown value is not sugarcoated: an
 * unknown action counts as `off`, an unknown file rule as `allow`, an unknown
 * classification as `external` — when in doubt the interface warns instead of claiming protection.
 */
export function parseCorePrivacy(raw: unknown): CorePrivacy | null {
  if (!isRecord(raw) || !Array.isArray(raw['models']) || !Array.isArray(raw['setups'])) return null;
  return {
    models: raw['models'].filter(isRecord).map((m) => ({
      name: String(m['name'] ?? ''),
      dataLocation: m['data_location'] === 'local' ? 'local' : 'external',
      dataLocationSource: m['data_location_source'] === 'set' ? 'set' : 'derived',
      piiAction: (PII_AKTIONEN as readonly unknown[]).includes(m['pii_action'])
        ? (m['pii_action'] as CorePrivacyModel['piiAction'])
        : 'off',
      fileAction: m['file_action'] === 'block' ? 'block' : 'allow',
    })),
    setups: raw['setups'].filter(isRecord).map((s) => ({
      slug: String(s['slug'] ?? ''),
      mode: String(s['mode'] ?? ''),
      models: Array.isArray(s['models']) ? s['models'].map(String) : [],
      partial: s['partial'] === true,
      guardrail: s['guardrail'] === true,
    })),
  };
}

/** The plain values of a check's data — what a sentence can show. */
function schlichteWerte(data: Record<string, unknown>): Record<string, string | number | boolean> {
  const out: Record<string, string | number | boolean> = {};
  for (const [k, v] of Object.entries(data)) {
    if (typeof v === 'string' || typeof v === 'number' || typeof v === 'boolean') out[k] = v;
  }
  return out;
}

/** Pure: the `operations` part (Core ADR-064). An unknown status stays as it is — the operations check
 *  makes it “not checkable”, never “OK”. */
export function parseCoreOperations(raw: unknown): CoreOperations | null {
  if (!isRecord(raw) || typeof raw['status'] !== 'string' || !Array.isArray(raw['checks']))
    return null;
  return {
    status: raw['status'],
    checks: raw['checks'].filter(isRecord).map(
      (c): CoreOperationsCheck => ({
        name: String(c['name'] ?? ''),
        status: String(c['status'] ?? ''),
        detail: String(c['detail'] ?? ''),
        ...(typeof c['key'] === 'string' && /^[A-Za-z][A-Za-z0-9]*$/.test(c['key'])
          ? { key: c['key'] }
          : {}),
        ...(isRecord(c['data']) ? { data: schlichteWerte(c['data']) } : {}),
        ...(typeof c['checked_at'] === 'string' ? { checkedAt: c['checked_at'] } : {}),
        ...(c['pending'] === true ? { pending: true } : {}),
      })
    ),
  };
}

/** Pure: the response of `GET /v1/morfira/setup-status` in our own shape — `null` if it is foreign. */
export function parseCoreStatus(body: unknown): CoreSetupStatus | null {
  if (!isRecord(body) || !isRecord(body['identity']) || !isRecord(body['knowledge'])) return null;
  const identity = body['identity'];
  const collections = body['knowledge']['collections'];
  if (typeof identity['act_as'] !== 'boolean' || !Array.isArray(collections)) return null;
  return {
    identity: {
      subject: typeof identity['subject'] === 'string' ? identity['subject'] : null,
      scopes: Array.isArray(identity['scopes'])
        ? identity['scopes'].filter((s): s is string => typeof s === 'string')
        : [],
      actAs: identity['act_as'],
    },
    collections: collections.filter(isRecord).map((c) => ({
      name: String(c['name'] ?? ''),
      embedderPlugin: String(c['embedder_plugin'] ?? ''),
      embeddingDim: Number(c['embedding_dim'] ?? 0),
      semantic: typeof c['semantic'] === 'boolean' ? c['semantic'] : null,
      chunks: Number(c['chunks'] ?? 0),
      migrationRunning: c['migration_running'] === true,
    })),
    privacy: parseCorePrivacy(body['privacy']),
    operations: 'operations' in body ? parseCoreOperations(body['operations']) : 'fehlt',
  };
}

export async function fetchCoreSetupStatus(
  fetchImpl: typeof fetch = fetch
): Promise<CoreStatusResult> {
  const core = findCoreConnection(await listLlmConnections(null, { activeOnly: true }));
  if (!core) return { kind: 'no-core' };
  const cfg = await buildProviderConfig(core);
  if (!cfg.baseUrl) return { kind: 'unreachable', connection: core.name, reason: 'no base URL' };

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), TIMEOUT_MS);
  try {
    const res = await fetchImpl(`${cfg.baseUrl.replace(/\/$/, '')}/morfira/setup-status`, {
      headers: cfg.apiKey ? { Authorization: `Bearer ${cfg.apiKey}` } : {},
      signal: controller.signal,
    });
    if (!res.ok)
      return { kind: 'unreachable', connection: core.name, reason: `HTTP ${res.status}` };
    const status = parseCoreStatus(await res.json());
    return status
      ? { kind: 'ok', connection: core.name, status }
      : { kind: 'unreachable', connection: core.name, reason: 'unexpected answer' };
  } catch (err) {
    const reason = controller.signal.aborted
      ? 'timeout'
      : err instanceof Error
        ? err.message
        : 'request failed';
    return { kind: 'unreachable', connection: core.name, reason };
  } finally {
    clearTimeout(timer);
  }
}

/**
 * How a Core setup stands (PII protection in the AI path):
 *
 * - `local` — every called model stays in the house;
 * - `protected` — at least one leaves it, and every external one protects text (placeholders,
 *   redaction or blocking);
 * - `unprotected` — an external model only counts or does not check at all;
 * - `unknown` — a called model is not in Core's list (deleted, deactivated).
 *
 * `filesAllowed`: an external model accepts images and PDFs. `partial` passes through: an agent
 * may have sub-agents with models of their own, the statement then holds “at least”.
 */
export type CoreSetupLage = 'local' | 'protected' | 'unprotected' | 'unknown';

export interface CorePrivacySetupView extends CorePrivacySetup {
  lage: CoreSetupLage;
  filesAllowed: boolean;
  external: string[];
}

export function bewerteCoreSetups(privacy: CorePrivacy): CorePrivacySetupView[] {
  const modelle = new Map(privacy.models.map((m) => [m.name, m] as const));
  return privacy.setups.map((s) => {
    const gerufen = s.models.map((n) => modelle.get(n));
    const extern = gerufen.filter(
      (m): m is CorePrivacyModel => m !== undefined && m.dataLocation === 'external'
    );
    const lage: CoreSetupLage = gerufen.some((m) => m === undefined)
      ? 'unknown'
      : extern.some((m) => m.piiAction === 'off' || m.piiAction === 'measure')
        ? 'unprotected'
        : extern.length > 0
          ? 'protected'
          : 'local';
    return {
      ...s,
      lage,
      filesAllowed: extern.some((m) => m.fileAction === 'allow'),
      external: extern.map((m) => m.name),
    };
  });
}

export type CorePrivacyResult =
  | { kind: 'no-core' }
  | { kind: 'unreachable'; connection: string; reason: string }
  | { kind: 'outdated'; connection: string }
  | {
      kind: 'ok';
      connection: string;
      models: CorePrivacyModel[];
      setups: CorePrivacySetupView[];
    };

/** Core's data protection situation for the “KI-Verbrauch” (AI usage) tab — never an exception. */
export async function fetchCorePrivacy(
  fetchImpl: typeof fetch = fetch
): Promise<CorePrivacyResult> {
  const r = await fetchCoreSetupStatus(fetchImpl);
  if (r.kind !== 'ok') return r;
  if (!r.status.privacy) return { kind: 'outdated', connection: r.connection };
  return {
    kind: 'ok',
    connection: r.connection,
    models: r.status.privacy.models,
    setups: bewerteCoreSetups(r.status.privacy),
  };
}

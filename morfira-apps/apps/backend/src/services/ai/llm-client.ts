import type { DataLocation } from '@morfira/builder-shared';
import { istCoreVerbindung } from '@morfira/zod-schemas';
import type {
  LlmAgentParams,
  LlmAgentTurn,
  LlmChatDelta,
  LlmChatParams,
  LlmChatResult,
  LlmContentBlock,
  LlmProvider,
  LlmUsage,
} from './providers/types.js';
import {
  AI_DEFAULT_MODEL_KEY,
  deleteInstanceSetting,
  getInstanceSetting,
  setInstanceSetting,
} from '../instance-settings.js';
import { assertFeatureEnabled } from '../feature-flags.js';
import { AppError } from '../../middleware/error-handler.js';
import { alsAnbieterFehler } from './anbieter-fehler.js';
import {
  connectionDataLocation,
  connectionFileAction,
  connectionPiiAction,
  formatModelRef,
  instantiate,
  instantiateConfigured,
  listLlmConnections,
  parseModelRef,
  resolveLlmTarget,
  type LlmConnection,
} from './llm-connections.js';
import {
  assertLlmUsable,
  isLlmGranted,
  isStandardLlm,
  loadLlmGrants,
  loadLlmStandard,
} from './llm-grants.js';
import { currentCostBearer, UNKNOWN_BEARER, type AiUsageKind } from './cost-bearer.js';
import { estimateTokens, recordAiUsage } from './ai-usage.js';
import { assertWithinAiBudget } from './ai-budget.js';
import { kostenErmitteln } from './ai-cost.js';
import { appDefaultModelFor, loadAppModelStandards } from './app-standards.js';
import { bildSchranke } from './bild-regel.js';
import { AI_FUNCTION_INHERITS, AI_FUNCTION_KEYS, type AiFunctionKey } from './ai-functions.js';
import {
  dateiBloecke,
  dateienGesperrt,
  PiiRueckhalter,
  schuetzeAgent,
  schuetzeChat,
  turnZurueck,
  zuordnungDesLaufs,
  zurueckuebersetzen,
  type PiiNachweis,
  type PiiSchutzAktion,
  type PiiSchutzErgebnis,
  type PiiZuordnung,
} from './pii-schutz.js';

/**
 * Provider-neutral LLM facade (G2). Dispatches exclusively via the provider registry
 * (`registerLlmProvider`) — no `if (provider === …)` (coding rule 15d).
 *
 * Since migration 108 every call additionally chooses its **connection**: which backend with which
 * credentials (`llm-connections.ts`). Before, there was exactly one per deployment, from `process.env`.
 * The choice is in the model identifier (`@<slug>/<model>`) or follows from the
 * scope's default connection — callers that know an app pass it along via `scope`, so that
 * app-specific connections apply.
 *
 * **The one counting point** (ADR 0180): every model call of the platform goes through one of the
 * functions here, and each writes exactly one usage row (`ai_usage`) — bearer from the
 * context (`cost-bearer.ts`), kind from `scope.kind`, model, connection, tokens, cost, duration.
 * No provider is called past this file (guard `ki-verbrauch-zaehlstelle.test.ts`).
 * It determines the cost at call time (ADR 0182): reported provider cost before the
 * price list, otherwise none — with the origin in the row.
 *
 * **The one checkpoint** (ADR 0181): before every model call — so before every step of an
 * agent too — `assertWithinAiBudget` checks the AI quota. If an enforcing rule is exhausted, there is
 * no call and no usage row, but `429 AI_BUDGET_EXHAUSTED`. The only exception is
 * the connection test of the administration (see `probeLlmConnection`).
 *
 * **The one grant check** (ADR 0223): after the choice of connection and model, before driver,
 * secret and quota, `assertLlmUsable` checks whether the app may use the model of a **global**
 * connection — only the instance's default AI is free, everything else needs a
 * grant in the matrix “KI & Wissen › KI-Modelle › Freigaben” (AI & Knowledge › AI models › Grants) (ADR 0468; otherwise `403 LLM_NOT_GRANTED`, without a model call and without a
 * usage row).
 *
 * **PII protection** (ADR 0186, 0255): if a call goes to a connection that leaves the house
 * (`connectionDataLocation`), its outgoing content is searched **before sending** for
 * personal-data patterns and handled according to the connection's action
 * (`connectionPiiAction`, default `pseudonymize`): values replaced by placeholders and the response —
 * text, stream, tool arguments — translated back, redacted, rejected, or only counted
 * (`pii-schutz.ts`). The **count** per type and the action are in the usage row, never a value.
 * Here and only here, so that no caller gets past it (like the counting).
 */

/** What an app makes a call for — helps decide which connection applies. */
export interface LlmAppScope {
  appId?: number;
}

/**
 * Call context of the facade: where the call comes from (app — for app-specific connections and the
 * assignment) and **what for** (`kind`). The kind is mandatory: a new caller that does not name it
 * does not compile — the record would otherwise get a row nobody knows what it was.
 */
export interface LlmScope extends LlmAppScope {
  kind: AiUsageKind;
}

/** Is a language model reachable at all? (The UI hides AI functions otherwise.) */
export async function isAiConfigured(scope: LlmAppScope = {}): Promise<boolean> {
  try {
    const conns = await listLlmConnections(scope.appId ?? null, { activeOnly: true });
    return conns.length > 0;
  } catch {
    // Without a reachable database the question “is AI configured” is answered with no — that is
    // the harmless answer (functions stay off), and the DB error reports itself elsewhere.
    return false;
  }
}

export { AI_FUNCTION_INHERITS, AI_FUNCTION_KEYS, type AiFunctionKey } from './ai-functions.js';

/**
 * Model default: first the app (ADR 0470: function → inherited function → general), then the instance
 * (function-specific `ai.default_model.<fnKey>` → inherited function → global).
 */
async function resolveDefaultModel(fnKey?: string, appId?: number | null): Promise<string | null> {
  if (appId !== undefined && appId !== null) {
    const app = appDefaultModelFor(await loadAppModelStandards(appId), fnKey);
    if (app) return app;
  }
  if (fnKey) {
    const fnDefault = await getInstanceSetting(`${AI_DEFAULT_MODEL_KEY}.${fnKey}`);
    if (fnDefault) return fnDefault;
    const erbt = AI_FUNCTION_INHERITS[fnKey as AiFunctionKey];
    if (erbt) {
      const geerbt = await getInstanceSetting(`${AI_DEFAULT_MODEL_KEY}.${erbt}`);
      if (geerbt) return geerbt;
    }
  }
  return getInstanceSetting(AI_DEFAULT_MODEL_KEY);
}

/**
 * The effective model reference of a call: `params.model` → defaults of the app (ADR 0470) →
 * function default of the instance (`fnKey`) → global default → none (then the connection's
 * default model decides). Because a default model may itself carry an `@<slug>/…`, this chain
 * chooses the connection at the same time.
 */
export async function effectiveModelRef(
  params: { model?: string },
  fnKey?: string,
  appId?: number | null
): Promise<string | undefined> {
  if (params.model !== undefined && params.model !== '') return params.model;
  return (await resolveDefaultModel(fnKey, appId)) ?? undefined;
}

/**
 * Sets the resolved model — or removes the field if none was chosen. Do not simply assign
 * `model: undefined`: with `exactOptionalPropertyTypes` “field missing” is something different from
 * “field is undefined”, and the driver distinguishes exactly by that whether it takes its default model.
 */
function withModel<T extends { model?: string }>(params: T, model: string | undefined): T {
  const next = { ...params };
  if (model) next.model = model;
  else delete next.model;
  return next;
}

// ── The counting point ────────────────────────────────────────────────────────────────────────

/** What the counting point needs to know about a call before it starts. */
interface Messung {
  kind: AiUsageKind;
  appId: number | null;
  connection: LlmConnection;
  /** The resolved model — without a statement the connection's default model. */
  model: string | undefined;
  /** Characters of the input, needed only for the estimate (hence counted only on demand). */
  eingabeZeichen: () => number;
  /** The connection test only: counted, but not checked against the quota (ADR 0181). */
  ohneKontingent?: true;
  /** Classification and PII protection of the call (ADR 0186, 0255) — determined before sending. */
  schutz: Schutz;
}

/** What the PII protection found for a call. */
interface Schutz {
  dataLocation: DataLocation;
  /** Record for `ai_usage`; `null` = not inspected (local or `off`). */
  pii: PiiNachweis | null;
  /** `block` with a hit: the call does not go out. */
  sperre: AppError | null;
  /** Only when pseudonymizing: the mapping with which the response is translated back. */
  zuordnung: PiiZuordnung | null;
}

/**
 * Applies the connection's PII protection to the outgoing content (ADR 0255) — before sending,
 * because it changes it. Detection is pure computation (~20 ms per 40k tokens, ADR 0186).
 */
function schuetze<P>(
  connection: LlmConnection,
  params: P,
  anwenden: (p: P, aktion: PiiSchutzAktion, z: PiiZuordnung) => PiiSchutzErgebnis<P>
): { params: P; schutz: Schutz } {
  const dataLocation = connectionDataLocation(connection).location;
  // Images and PDFs first (ADR 0256): no text filter can read a scan. By default a
  // call with a file does not go to an external connection — not even if the text protection is off.
  if (connectionFileAction(connection, dataLocation).action === 'block') {
    const dateien = dateiBloecke(params);
    if (dateien > 0) {
      return {
        params,
        schutz: { dataLocation, pii: null, sperre: dateienGesperrt(dateien), zuordnung: null },
      };
    }
  }
  const { action } = connectionPiiAction(connection, dataLocation);
  if (action === 'off') {
    return { params, schutz: { dataLocation, pii: null, sperre: null, zuordnung: null } };
  }
  const z = zuordnungDesLaufs();
  const r = anwenden(params, action, z);
  return {
    params: r.params,
    schutz: {
      dataLocation,
      pii: r.nachweis,
      sperre: r.sperre,
      zuordnung: action === 'pseudonymize' ? z : null,
    },
  };
}

function textZeichen(content: string | LlmContentBlock[]): number {
  if (typeof content === 'string') return content.length;
  // Images and documents do not count: their tokens depend on the provider, and the length of the
  // base64 text would be wrong by orders of magnitude. The estimate thus remains a lower bound.
  return content.reduce((n, b) => n + (b.type === 'text' ? b.text.length : 0), 0);
}

function chatZeichen(params: LlmChatParams): number {
  return params.messages.reduce((n, m) => n + textZeichen(m.content), params.system.length);
}

function agentZeichen(params: LlmAgentParams): number {
  let n = params.system.length + JSON.stringify(params.tools).length;
  for (const m of params.messages) {
    if ('text' in m) n += m.text.length;
    else if ('raw' in m) n += JSON.stringify(m.raw ?? '').length;
    else n += m.toolResults.reduce((k, r) => k + r.content.length, 0);
  }
  return n;
}

function modellDerVerbindung(connection: LlmConnection, model: string | undefined): string | null {
  if (model) return model;
  const standard = connection.config['defaultModel'];
  return typeof standard === 'string' && standard ? standard : null;
}

function schaetzung(eingabe: number, ausgabe: number): LlmUsage {
  return {
    inputTokens: estimateTokens(eingabe),
    outputTokens: estimateTokens(ausgabe),
    estimated: true,
  };
}

async function buchen(
  m: Messung,
  begonnen: number,
  usage: LlmUsage | undefined,
  fehler: { code: string } | null,
  schutz: Schutz
): Promise<void> {
  const traeger = currentCostBearer();
  const dauer = Date.now() - begonnen;
  const model = modellDerVerbindung(m.connection, m.model);
  // Cost at call time (ADR 0182): reported before price list before none. Never throws — a
  // failed price lookup writes the row without cost, instead of losing the record.
  const kosten = await kostenErmitteln(usage, m.connection.slug, model, m.connection.provider);
  await recordAiUsage({
    bearer: traeger?.bearer ?? UNKNOWN_BEARER,
    appId: m.appId ?? traeger?.appId ?? null,
    kind: m.kind,
    runId: traeger?.runId ?? null,
    actionId: traeger?.actionId ?? null,
    workflowId: traeger?.workflowId ?? null,
    model,
    connectionSlug: m.connection.slug,
    inputTokens: usage?.inputTokens ?? 0,
    outputTokens: usage?.outputTokens ?? 0,
    estimated: usage?.estimated === true,
    cost: kosten.cost,
    currency: kosten.currency,
    costSource: kosten.source,
    durationMs: dauer,
    ok: fehler === null,
    errorCode: fehler?.code ?? null,
    dataLocation: schutz.dataLocation,
    pii: schutz.pii,
    // With this call the ID traveled to Core (ADR 0463 § 2) — “Runs” jumps only then.
    anCore: istCoreVerbindung(m.connection),
  });
}

/**
 * Executes a provider call and books it — exactly once, on success as on error.
 *
 * - **If the provider reports no usage**, it is estimated from characters / 4 and the row is marked
 *   as estimated. The response to the caller stays as the provider gave it.
 * - **If the call fails**, a row is still created (`ok = false`, error code): on a
 *   timeout or an abort in the middle of the stream the model has computed, so the
 *   input (and what already came) is estimated; if the provider rejects, it stays at null.
 * - Booking itself never throws (`recordAiUsage`); an error of the call is still thrown —
 *   **sanitized** (ADR 0248): what a driver throws raw (SDK error with provider body, network error)
 *   becomes `AI_PROVIDER_ERROR` here. Every model call goes through this place; behind it
 *   every consumer — chat stream, run log, response — reads only the sanitized message.
 */
async function gemessen<T extends { usage?: LlmUsage }>(
  m: Messung,
  aufruf: () => Promise<T>,
  ausgabeZeichen: (r: T) => number,
  schonGestreamt: () => number = () => 0
): Promise<T> {
  // Before the call, not after: an agent thus checks before every step, and
  // a block costs no token. If the check throws, there was no model call — so no
  // usage row either (as with a failed connection choice).
  if (!m.ohneKontingent) await assertWithinAiBudget({ kind: m.kind, appId: m.appId });
  const begonnen = Date.now();
  const schutz = m.schutz;
  // `block` with a hit (ADR 0255): no call, but a row — the record should show what was
  // rejected. A call that fails afterwards is counted too: whether the content had already reached the
  // provider nobody knows here, so it counts as gone out.
  if (schutz.sperre) {
    await buchen(m, begonnen, undefined, { code: schutz.sperre.code }, schutz);
    throw schutz.sperre;
  }
  let ergebnis: T;
  try {
    ergebnis = await aufruf();
  } catch (roh) {
    const err = alsAnbieterFehler(roh, m.connection.slug);
    const code = err instanceof AppError ? err.code : 'INTERNAL_ERROR';
    const gestreamt = schonGestreamt();
    const hatGerechnet = code === 'AI_TIMEOUT' || gestreamt > 0;
    await buchen(
      m,
      begonnen,
      hatGerechnet ? schaetzung(m.eingabeZeichen(), gestreamt) : undefined,
      { code },
      schutz
    );
    throw err;
  }
  await buchen(
    m,
    begonnen,
    ergebnis.usage ?? schaetzung(m.eingabeZeichen(), ausgabeZeichen(ergebnis)),
    null,
    schutz
  );
  return ergebnis;
}

async function vorbereiten(
  params: { model?: string },
  fnKey: AiFunctionKey | undefined,
  scope: LlmScope
): Promise<{ provider: LlmProvider; connection: LlmConnection; model: string | undefined }> {
  await assertFeatureEnabled('ai');
  const appId = scope.appId ?? null;
  const { connection, model } = await resolveLlmTarget(
    await effectiveModelRef(params, fnKey, appId),
    appId
  );
  // Here and only here (ADR 0223): every model call of the platform goes through this place.
  await assertLlmUsable({ appId, kind: scope.kind }, connection, model);
  const provider = await instantiateConfigured(connection);
  return { provider, connection, model };
}

/** Tool-calling turn for the builder/runtime agent (phase 16) — function default usually `agent`. */
export async function createMessage(
  params: LlmAgentParams,
  fnKey: AiFunctionKey,
  scope: LlmScope
): Promise<LlmAgentTurn> {
  const { provider, connection, model } = await vorbereiten(params, fnKey, scope);
  // Screenshots from tool results (ADR 0490) only if this connection may receive them
  // (E4: PII protection off and files allowed) — the second wall behind the tool, before everything else.
  const { params: ohneVerboteneBilder } = bildSchranke(connection, params);
  const geschuetzt = schuetze(connection, ohneVerboteneBilder, schuetzeAgent);
  const roh = await gemessen(
    {
      kind: scope.kind,
      appId: scope.appId ?? null,
      connection,
      model,
      eingabeZeichen: () => agentZeichen(geschuetzt.params),
      schutz: geschuetzt.schutz,
    },
    () => provider.createAgentMessage(withModel(geschuetzt.params, model)),
    (t) => t.text.length + JSON.stringify(t.toolCalls).length
  );
  // Text and tool arguments with real values (L4) — the agent executes them right away.
  const z = geschuetzt.schutz.zuordnung;
  const turn = z ? turnZurueck(roh, z) : roh;
  // Pass the resolved model along: the caller did not choose it (default chain), but the
  // log must record what the run actually went against (ADR 0127, finding B22).
  return model ? { ...turn, model } : turn;
}

/**
 * Tool-less chat for the runtime elements `ai-chat`/`ai-summary` and the AI action/workflow steps.
 * No tool/write path — runtime users can never mutate via the LLM. `fnKey` chooses the function default.
 */
export async function createChatMessage(
  params: LlmChatParams,
  fnKey: AiFunctionKey | undefined,
  scope: LlmScope
): Promise<LlmChatResult> {
  const { provider, connection, model } = await vorbereiten(params, fnKey, scope);
  const geschuetzt = schuetze(connection, params, schuetzeChat);
  const r = await gemessen(
    {
      kind: scope.kind,
      appId: scope.appId ?? null,
      connection,
      model,
      eingabeZeichen: () => chatZeichen(geschuetzt.params),
      schutz: geschuetzt.schutz,
    },
    () => provider.createChatMessage(withModel(geschuetzt.params, model)),
    (r) => r.text.length
  );
  const z = geschuetzt.schutz.zuordnung;
  return z ? { ...r, text: zurueckuebersetzen(r.text, z) } : r;
}

/**
 * Streaming chat (runtime ai-chat element). Uses `createChatStream` of the chosen provider if
 * present; otherwise transparent fallback to `createChatMessage` (one delta with the full text) —
 * the caller does not have to treat streaming separately.
 */
export async function createChatStream(
  params: LlmChatParams,
  onDelta: LlmChatDelta,
  fnKey: AiFunctionKey | undefined,
  scope: LlmScope
): Promise<LlmChatResult> {
  const { provider, connection, model } = await vorbereiten(params, fnKey, scope);
  const geschuetzt = schuetze(connection, params, schuetzeChat);
  const p = withModel(geschuetzt.params, model);
  // When pseudonymizing, the stream runs through the holdback buffer: a placeholder may arrive
  // spread over several chunks and is only translated back in full (spike V3).
  const z = geschuetzt.schutz.zuordnung;
  const rueckhalter = z ? new PiiRueckhalter(z, onDelta) : null;
  const weiter = rueckhalter ? rueckhalter.delta : onDelta;
  // Count along what has already flowed: if the stream breaks off (timeout), no
  // provider reports usage any more — the estimate then needs what arrived until then.
  let gestreamt = 0;
  const zaehlend: LlmChatDelta = (text) => {
    gestreamt += text.length;
    weiter(text);
  };
  const r = await gemessen(
    {
      kind: scope.kind,
      appId: scope.appId ?? null,
      connection,
      model,
      eingabeZeichen: () => chatZeichen(geschuetzt.params),
      schutz: geschuetzt.schutz,
    },
    async () => {
      if (provider.createChatStream) return provider.createChatStream(p, zaehlend);
      const result = await provider.createChatMessage(p);
      zaehlend(result.text);
      return result;
    },
    (r) => r.text.length,
    () => gestreamt
  );
  if (!z || !rueckhalter) return r;
  rueckhalter.ende();
  return { ...r, text: zurueckuebersetzen(r.text, z) };
}

/**
 * The administration's connection test (`POST /api/admin/llm-connections/:slug/test`): a real,
 * authenticated call with a tiny token limit. It lives **here** and not in the route, because
 * it is a model call like any other and must therefore go through the counting point — before, it was
 * the one call past the facade (ADR 0180). It deliberately runs without function switch and
 * without default chain: exactly this connection is checked, even if the AI functions are off.
 *
 * And deliberately **without quota** (ADR 0181): it is counted, never blocked. Precisely when the
 * quota is exhausted, an admin may be setting up another connection (a local
 * model) — a test that then answers with 429 would make them switch blindly. It costs at most
 * eight output tokens and is reachable by admins only.
 */
export async function probeLlmConnection(
  conn: LlmConnection
): Promise<{ models?: number; reply: string }> {
  const provider = await instantiate(conn);
  if (!provider.isConfigured()) {
    throw new AppError(400, 'CONNECTOR_ERROR', 'Connection is incomplete (base URL or API key)');
  }
  // Models first (informative, and they supply the test model if none is stored).
  let models: number | undefined;
  let probeModel: string | undefined;
  if (provider.listModels) {
    const list = await provider.listModels();
    models = list.length;
    const defaultModel = conn.config['defaultModel'];
    probeModel = typeof defaultModel === 'string' && defaultModel ? defaultModel : list[0]?.id;
  }
  const params: LlmChatParams = {
    system: 'Answer with a single word.',
    messages: [{ role: 'user', content: 'ping' }],
    maxTokens: 8,
    ...(probeModel ? { model: probeModel } : {}),
  };
  const geschuetzt = schuetze(conn, params, schuetzeChat);
  const reply = await gemessen(
    {
      kind: 'probe',
      appId: conn.appId,
      connection: conn,
      model: probeModel,
      eingabeZeichen: () => chatZeichen(geschuetzt.params),
      ohneKontingent: true,
      schutz: geschuetzt.schutz,
    },
    () => provider.createChatMessage(geschuetzt.params),
    (r) => r.text.length
  );
  return { ...(models !== undefined ? { models } : {}), reply: reply.text };
}

/** A model in the selection: the full identifier plus the connection it comes from. */
export interface AiModelOption {
  /** Full reference including connection (`@openrouter/anthropic/claude-sonnet-4`). */
  id: string;
  kind: 'model' | 'setup';
  /** Display name of the connection — the UI groups by it. */
  connection: string;
  connectionSlug: string;
}

/**
 * Available models **across all visible connections** — the basis of every model dropdown.
 *
 * Each connection is queried individually and its failure absorbed individually: a gateway that is
 * just not answering must not empty the selection of the others. Connections without a listing
 * (Anthropic) contribute their default model, so that they are selectable at all.
 *
 * With `onlyUsable` (and an app) only what the app may use remains of the **global** connections
 * — the default AI and the granted models (ADR 0223): only what would not be rejected at
 * runtime with `LLM_NOT_GRANTED` is offered.
 */
export async function listAvailableModels(
  appId: number | null = null,
  { onlyUsable = false }: { onlyUsable?: boolean } = {}
): Promise<AiModelOption[]> {
  const alle = await listAllModels(appId);
  if (!onlyUsable || appId === null) return alle;
  const [connections, std, grants] = await Promise.all([
    listLlmConnections(appId, { activeOnly: true }),
    loadLlmStandard(),
    loadLlmGrants(appId),
  ]);
  const bySlug = new Map(connections.map((c) => [c.slug, c]));
  return alle.filter((opt) => {
    const conn = bySlug.get(opt.connectionSlug);
    if (!conn) return false;
    if (conn.appId !== null) return true;
    const { model } = parseModelRef(opt.id);
    return isStandardLlm(std, conn, model) || isLlmGranted(grants, conn, model);
  });
}

/**
 * Short-lived cache of the model lists per connection (ADR 0492). Every administration page loads the selection
 * (twice) — and until then every fetch went live to the provider (`GET /v1/models` at Anthropic, all
 * pages). Ten minutes suffice: a new model rarely appears, and whoever changes a connection
 * clears the cache (`vergissModelllisten`, routes of the connections). The key contains driver,
 * configuration and secret reference — a changed connection never hits an old entry.
 * Only a successful list is stored; an error asks again the next time.
 */
export const MODELLLISTE_TTL_MS = 10 * 60 * 1000;
const modelllisten = new Map<
  string,
  { bis: number; models: Array<{ id: string; kind: 'model' | 'setup' }> }
>();

const modelllisteSchluessel = (conn: LlmConnection): string =>
  JSON.stringify([conn.id, conn.slug, conn.provider, conn.secretRef, conn.config]);

/** Clears the cache of the model lists — after every change to a connection. */
export function vergissModelllisten(): void {
  modelllisten.clear();
}

async function listAllModels(appId: number | null): Promise<AiModelOption[]> {
  const connections = await listLlmConnections(appId, { activeOnly: true });
  const perConnection = await Promise.all(
    connections.map(async (conn): Promise<AiModelOption[]> => {
      const label = { connection: conn.name, connectionSlug: conn.slug };
      const alsOption = (m: { id: string; kind: 'model' | 'setup' }): AiModelOption => ({
        id: formatModelRef(conn.slug, m.id),
        kind: m.kind,
        ...label,
      });
      const schluessel = modelllisteSchluessel(conn);
      const gemerkt = modelllisten.get(schluessel);
      if (gemerkt && gemerkt.bis > Date.now()) return gemerkt.models.map(alsOption);
      try {
        const provider = await instantiate(conn);
        if (!provider.isConfigured()) return [];
        if (!provider.listModels) {
          const fallback = conn.config['defaultModel'];
          return typeof fallback === 'string' && fallback
            ? [{ id: formatModelRef(conn.slug, fallback), kind: 'model', ...label }]
            : [];
        }
        const models = await provider.listModels();
        modelllisten.set(schluessel, { bis: Date.now() + MODELLLISTE_TTL_MS, models });
        return models.map(alsOption);
      } catch (err) {
        console.warn(`[llm] listing models for connection '${conn.slug}' failed:`, err);
        return [];
      }
    })
  );
  return perConnection.flat();
}

/** The chosen default model (`null` = not set → connection's default model). */
export function getDefaultModel(): Promise<string | null> {
  return getInstanceSetting(AI_DEFAULT_MODEL_KEY);
}

/** Sets the instance-wide default model (maintainable in the UI). */
export function setDefaultModel(model: string, by?: string): Promise<void> {
  return setInstanceSetting(AI_DEFAULT_MODEL_KEY, model, by);
}

/** All set function default models as `{ <fnKey>: model }` (empty/unset ones are missing). */
export async function getFunctionDefaultModels(): Promise<Record<string, string>> {
  const entries = await Promise.all(
    AI_FUNCTION_KEYS.map(
      async (k) => [k, await getInstanceSetting(`${AI_DEFAULT_MODEL_KEY}.${k}`)] as const
    )
  );
  return Object.fromEntries(entries.filter(([, v]) => v).map(([k, v]) => [k, v as string]));
}

/** Sets (or deletes on an empty value) the default model of a function. */
export function setFunctionDefaultModel(fnKey: string, model: string, by?: string): Promise<void> {
  const key = `${AI_DEFAULT_MODEL_KEY}.${fnKey}`;
  return model ? setInstanceSetting(key, model, by) : deleteInstanceSetting(key);
}

/** Whitelist of valid function keys (for validation at the admin endpoint). */
export function isAiFunctionKey(k: string): k is AiFunctionKey {
  return (AI_FUNCTION_KEYS as readonly string[]).includes(k);
}

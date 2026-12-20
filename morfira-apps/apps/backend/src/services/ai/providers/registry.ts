import type {
  LlmConnectionConfig,
  LlmProvider,
  LlmProviderFactory,
  LlmProviderMeta,
} from './types.js';

/**
 * LLM provider registry (G2, plugin architecture analogous to the connector driver and secrets
 * registries, coding rule 15d). A new provider is data: `registerLlmProvider(type, factory, meta)` —
 * **no** `if (provider === …)` in the agent/chat core.
 *
 * Since migration 108 a **factory** is registered instead of a finished instance: the configuration
 * (base URL, key, default model) belongs to the individual connection, not to the driver. Before,
 * every driver read `process.env` at module load — so there was exactly one backend per deployment,
 * and a change needed a restart.
 */
interface Registered {
  factory: LlmProviderFactory;
  meta: LlmProviderMeta;
}

const providers = new Map<string, Registered>();

export function registerLlmProvider(
  type: string,
  factory: LlmProviderFactory,
  meta: LlmProviderMeta
): void {
  providers.set(type, { factory, meta });
}

/** Builds the provider instance of a connection; `undefined` for an unknown driver type. */
export function createLlmProvider(
  type: string,
  config: LlmConnectionConfig
): LlmProvider | undefined {
  return providers.get(type)?.factory(config);
}

/** All registered driver types with their form properties (feeds the connection UI). */
export function listLlmProviderTypes(): Array<{ type: string } & LlmProviderMeta> {
  return [...providers.entries()].map(([type, r]) => ({ type, ...r.meta }));
}

/** The description of a driver type (`undefined` for an unregistered one). */
export function getLlmProviderMeta(type: string): LlmProviderMeta | undefined {
  return providers.get(type)?.meta;
}

export function isLlmProviderType(type: string): boolean {
  return providers.has(type);
}

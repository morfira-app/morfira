/**
 * Registry of the **loaded** build-time plugins (Agentic Low Code, stage C / AL7, ADR 0003/0032).
 *
 * Holds only the identity (`key` + `version`) per loaded plugin — a pure in-memory index, no
 * authoritative state (HA seam untouched; with several replicas each process loads the same plugins
 * from the same `BACKEND_PLUGINS`). The `build-time-plugin` skill seam asks here whether a plugin declared in the
 * manifest is actually hooked in before it lets a skill be activated.
 *
 * Deliberately separate from the loader (`loader.ts`): this module is free of side effects and can therefore be imported
 * safely from the seam and from tests, without pulling in the loader's dynamic import path.
 */

export interface LoadedPlugin {
  key: string;
  version: string;
  /** Module specifier the plugin was loaded from (docs/diagnostics). */
  source: string;
}

const loaded = new Map<string, LoadedPlugin>();

export function recordLoadedPlugin(plugin: LoadedPlugin): void {
  loaded.set(plugin.key, plugin);
}

export function isPluginLoaded(key: string): boolean {
  return loaded.has(key);
}

export function getLoadedPlugin(key: string): LoadedPlugin | undefined {
  return loaded.get(key);
}

export function listLoadedPlugins(): LoadedPlugin[] {
  return [...loaded.values()].sort((a, b) => a.key.localeCompare(b.key));
}

/** For tests only: reset the index. */
export function __resetLoadedPlugins(): void {
  loaded.clear();
}

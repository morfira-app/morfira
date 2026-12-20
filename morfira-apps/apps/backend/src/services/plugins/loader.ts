import { buildTimePluginKeySchema, skillSemverSchema } from '@morfira/zod-schemas';
import { registerStep } from '../actions/registry.js';
import { registerLlmProvider } from '../ai/providers/registry.js';
import { registerAuthProvider } from '../auth/registry.js';
import { registerDriver } from '../connectors/registry.js';
import { registerFileParser } from '../file-parsers/registry.js';
import { registerSecretProvider } from '../secrets/registry.js';
import { registerSkillSeam } from '../skills/seam-registry.js';
import { registerWorkflowStep } from '../workflows/registry.js';
import { recordLoadedPlugin, type LoadedPlugin } from './registry.js';
import type { BuildTimePlugin, PluginRegistrationApi } from './types.js';

/**
 * Build-time plugin loader (Agentic Low Code, stage C / AL7, ADR 0003/0032).
 *
 * Hooks the in-process plugins configured by the operator (`BACKEND_PLUGINS`) into the
 * existing registries at **startup** — analogous to `initWorkflowTriggers`/`loadRevokedTokens` only from `index.ts`
 * (never from `createApp`/tests). A plugin is a module that delivers a `BuildTimePlugin` default export
 * (`{ key, version, register }`); `register` is handed the curated `register*` API.
 *
 * Fail-fast: a missing/invalid plugin is a **deployment error** and stops the startup
 * (like the startup guard) — no silent partial state. The dynamic import is injectable (tests).
 */

/** The curated build-time API: exactly the existing registry functions, no new special path. */
const pluginApi: PluginRegistrationApi = {
  registerStep,
  registerWorkflowStep,
  registerDriver,
  registerFileParser,
  registerSecretProvider,
  registerAuthProvider,
  registerLlmProvider,
  registerSkillSeam,
};

export type PluginImporter = (specifier: string) => Promise<unknown>;

/** Split a comma/whitespace-separated `BACKEND_PLUGINS` list into individual module specifiers (pure). */
export function parsePluginSpecifiers(raw: string | undefined): string[] {
  if (!raw) return [];
  return raw
    .split(',')
    .map((s) => s.trim())
    .filter((s) => s.length > 0);
}

function assertBuildTimePlugin(value: unknown, specifier: string): BuildTimePlugin {
  const mod = value as { default?: unknown; plugin?: unknown };
  const candidate = (mod.default ?? mod.plugin ?? value) as Partial<BuildTimePlugin>;
  if (typeof candidate !== 'object' || candidate === null) {
    throw new Error(`build-time plugin '${specifier}' has no plugin export`);
  }
  const keyOk = buildTimePluginKeySchema.safeParse(candidate.key);
  if (!keyOk.success) {
    throw new Error(`build-time plugin '${specifier}': invalid key (expected kebab-case)`);
  }
  const versionOk = skillSemverSchema.safeParse(candidate.version);
  if (!versionOk.success) {
    throw new Error(`build-time plugin '${specifier}' (${candidate.key}): invalid version (semver)`);
  }
  if (typeof candidate.register !== 'function') {
    throw new Error(`build-time plugin '${specifier}' (${candidate.key}): missing register() function`);
  }
  return candidate as BuildTimePlugin;
}

/**
 * Loads the given plugin modules, calls `register(api)` on each and remembers the loaded
 * identity. Throws on the first faulty plugin (fail-fast). Returns the loaded plugins.
 */
export async function loadBuildTimePlugins(
  specifiers: string[],
  importFn: PluginImporter = (s) => import(s)
): Promise<LoadedPlugin[]> {
  const result: LoadedPlugin[] = [];
  for (const specifier of specifiers) {
    let mod: unknown;
    try {
      mod = await importFn(specifier);
    } catch (err) {
      throw new Error(
        `failed to import build-time plugin '${specifier}': ${err instanceof Error ? err.message : String(err)}`,
        { cause: err }
      );
    }
    const plugin = assertBuildTimePlugin(mod, specifier);
    plugin.register(pluginApi);
    const loaded: LoadedPlugin = { key: plugin.key, version: plugin.version, source: specifier };
    recordLoadedPlugin(loaded);
    result.push(loaded);
    console.warn(`Loaded build-time plugin '${plugin.key}' v${plugin.version} (${specifier})`);
  }
  return result;
}

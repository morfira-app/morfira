import type { registerStep } from '../actions/registry.js';
import type { registerAuthProvider } from '../auth/registry.js';
import type { registerLlmProvider } from '../ai/providers/registry.js';
import type { registerDriver } from '../connectors/registry.js';
import type { registerFileParser } from '../file-parsers/registry.js';
import type { registerSecretProvider } from '../secrets/registry.js';
import type { registerSkillSeam } from '../skills/seam-registry.js';
import type { registerWorkflowStep } from '../workflows/registry.js';

/**
 * Build-time plugin contract (Agentic Low Code, stage C / AL7, ADR 0003/0032).
 *
 * The **escalation stage** for self-hosting operators who trust their own code: a
 * classic in-process npm plugin that is hooked at startup (via `BACKEND_PLUGINS`) into the **existing**
 * build-time registries. It gets **no** new core special case, but is handed exactly
 * the already existing `register*` functions as a curated API — a new step/driver/
 * provider thus remains a registry entry, just from an external package.
 *
 * **Trust model (deliberate).** Unlike WASM (AL5, sandboxed) or out-of-process (AL6,
 * process boundary), this code runs **fully in the backend main process** — no sandbox protection, redeploy
 * required. That is why it is not the default path, but only for code the operator trusts themselves.
 * A skill references such a plugin only declaratively (`build-time-plugin` seam) and declares
 * the `compute:native` capability for it.
 */
export interface PluginRegistrationApi {
  registerStep: typeof registerStep;
  registerWorkflowStep: typeof registerWorkflowStep;
  registerDriver: typeof registerDriver;
  registerFileParser: typeof registerFileParser;
  registerSecretProvider: typeof registerSecretProvider;
  registerAuthProvider: typeof registerAuthProvider;
  registerLlmProvider: typeof registerLlmProvider;
  registerSkillSeam: typeof registerSkillSeam;
}

export interface BuildTimePlugin {
  /** Stable kebab-case key; must match the `pluginKey` in the skill manifest. */
  key: string;
  /** semver of the plugin. */
  version: string;
  /** Called **once** on startup; calls the passed `register*` functions. */
  register: (api: PluginRegistrationApi) => void;
}

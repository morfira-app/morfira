/**
 * **The outline of “KI & Wissen › KI-Modelle” (AI & Knowledge › AI models)** (ADR 0462) —
 * a mixed entry (ADR 0461): the apps' tabs and pages of the Core administration in **one**
 * bar. The list sits next to the bundle like the one for “Betrieb” (operations) (`betrieb-gliederung.ts`), so that
 * tab bar, quick search and guard read the same one.
 *
 * - **Verbindungen** (connections) (apps): through which provider the apps reach a model, defaults per
 *   function — until ADR 0462 “Verbindungen › KI-Modelle” of the instance.
 * - **Freigaben** (grants) (apps, ADR 0468): which app may use which model of a global connection —
 *   one matrix of the instance; the default AI is free. Before that, per app in the “Datenzugriff” (data access) tab.
 * - **Modelle im Core** (models in Core), **Assistenten** (assistants), **Playground** (pages of the bundle, location from the outline
 *   `BESTANDTEIL_SEITEN_ORTE`). An assistant is a Core setup: model, knowledge and tools
 *   put together — not a model (L1).
 * - **Preise** (prices) (apps): price list and rates by which `ai_usage` calculates — until ADR 0462 a
 *   section in the AI usage.
 *
 * Both places of maintenance stay on equal footing (E1/E5 c): Core maintains the models in Core, the
 * apps maintain the connections; the entry shows both side by side, nothing is derived.
 */

/** The apps' tabs in “KI-Modelle” (AI models) — one component each in `AdminKiModellePage`. */
export type KiModelleReiter = 'connections' | 'grants' | 'prices';

/** The i18n key of the name per apps tab. */
export const KI_MODELLE_REITER_TITEL: Readonly<Record<KiModelleReiter, string>> = {
  connections: 'kiModelle.reiter.connections',
  grants: 'kiModelle.reiter.grants',
  prices: 'kiModelle.reiter.prices',
};

/**
 * All tabs in display order — apps' tabs or places of a built-in part (entry
 * `ai-models`). The connections come first: without them no app talks to a model, and
 * `/admin-global/ai-models` without a tab is the target of the setup step “KI” (AI).
 */
export const KI_MODELLE_REITER: readonly string[] = [
  'connections',
  'grants',
  'models',
  'setups',
  'prices',
  'playground',
];

/** Is the key an apps tab in “KI-Modelle” (AI models) (and not a place of a built-in part)? */
export function istKiModelleReiter(key: string): key is KiModelleReiter {
  return Object.prototype.hasOwnProperty.call(KI_MODELLE_REITER_TITEL, key);
}

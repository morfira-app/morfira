import { pool } from '../../db/pool.js';
import { AI_DEFAULT_MODEL_KEY } from '../instance-settings.js';
import { AI_FUNCTION_KEYS, type AiFunctionKey } from './llm-client.js';
import { parseModelRef } from './llm-connections.js';

/**
 * When the default **connection** does not apply (ADR 0467).
 *
 * The chain in `llm-client.ts` first resolves the **model** (`params.model` → `ai.default_model.<fn>`
 * → `ai.default_model`), then the **connection**: if the default model found carries an `@slug`,
 * that slug wins, and the default connection of app or instance does not come into play at all for
 * a call without its own model choice. It then applies only to model statements **without** a
 * connection. The administration still marked it as "Standard" (default) — so in the test copy an app
 * was set to `anthropic-api` while every call without a model went to `openrouter`.
 *
 * This function says which model defaults a given default connection overrides. It is pure; the
 * settings are read by `ladeModellStandards`.
 */
export interface StandardUeberdeckung {
  /** `null` = the general default model (`ai.default_model`), otherwise the function. */
  fn: AiFunctionKey | null;
  /** The stored identifier, e.g. `@openrouter/openai/gpt-4o-mini`. */
  model: string;
  /** The connection it names — which applies instead of the default connection. */
  slug: string;
}

const FUNKTIONEN: ReadonlySet<string> = new Set(AI_FUNCTION_KEYS);

export function standardUeberdeckungen(
  standardSlug: string | null,
  einstellungen: ReadonlyArray<{ key: string; value: string }>
): StandardUeberdeckung[] {
  if (!standardSlug) return [];
  const treffer: StandardUeberdeckung[] = [];
  for (const { key, value } of einstellungen) {
    let fn: AiFunctionKey | null;
    if (key === AI_DEFAULT_MODEL_KEY) fn = null;
    else if (key.startsWith(`${AI_DEFAULT_MODEL_KEY}.`)) {
      const rest = key.slice(AI_DEFAULT_MODEL_KEY.length + 1);
      // Real functions only: no other settings lie under the same prefix, but a remainder of a
      // removed function should not produce a warning about something that nothing reads any more.
      if (!FUNKTIONEN.has(rest)) continue;
      fn = rest as AiFunctionKey;
    } else continue;
    const { slug } = parseModelRef(value.trim() || undefined);
    if (slug && slug !== standardSlug) treffer.push({ fn, model: value, slug });
  }
  const rang = (fn: AiFunctionKey | null) => (fn === null ? -1 : AI_FUNCTION_KEYS.indexOf(fn));
  return treffer.sort((a, b) => rang(a.fn) - rang(b.fn));
}

/** The instance's model defaults — general and per function — as rows. */
export async function ladeModellStandards(): Promise<Array<{ key: string; value: string }>> {
  const res = await pool.query<{ key: string; value: string }>(
    'SELECT key, value FROM app.instance_setting WHERE key = $1 OR key LIKE $2',
    [AI_DEFAULT_MODEL_KEY, `${AI_DEFAULT_MODEL_KEY}.%`]
  );
  return res?.rows ?? [];
}

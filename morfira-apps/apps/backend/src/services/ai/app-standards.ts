import { pool } from '../../db/pool.js';
import { AI_FUNCTION_INHERITS, AI_FUNCTION_KEYS, type AiFunctionKey } from './ai-functions.js';

/**
 * **Model defaults per app** (ADR 0470): an app determines which
 * model applies when a step or element specifies none — in general and per function, chosen from
 * what the instance allows it (default AI + grants, ADR 0223/0468). They replace the app's
 * default **connection** (ADR 0065): a model names its connection itself (`@slug/…`), so
 * model and connection can no longer drift apart (ADR 0467).
 *
 * Stored as instance settings `ai.app.<id>.default_model[.<function>]` — deliberately **not**
 * under `ai.default_model.%`: the default AI (`loadLlmStandard`) and the message about the
 * overlap read that prefix as values of the instance.
 *
 * Order when a call names no model (`resolveDefaultModel` in `llm-client.ts`):
 * app function → app function it inherits from → app in general → the same chain of the instance.
 */

export const appModelKey = (appId: number, fn?: AiFunctionKey | null): string =>
  fn ? `ai.app.${appId}.default_model.${fn}` : `ai.app.${appId}.default_model`;

export interface AppModelStandards {
  /** General default model of the app (`null` = like the instance). */
  model: string | null;
  /** Gesetzte Funktionen; fehlende erben. */
  functions: Partial<Record<AiFunctionKey, string>>;
}

const FUNKTIONEN: ReadonlySet<string> = new Set(AI_FUNCTION_KEYS);

/** The model defaults of an app — one query. */
export async function loadAppModelStandards(appId: number): Promise<AppModelStandards> {
  const basis = appModelKey(appId);
  const res = await pool.query<{ key: string; value: string }>(
    'SELECT key, value FROM app.instance_setting WHERE key = $1 OR key LIKE $2',
    [basis, `${basis}.%`]
  );
  const out: AppModelStandards = { model: null, functions: {} };
  for (const { key, value } of res?.rows ?? []) {
    if (!value) continue;
    if (key === basis) out.model = value;
    else {
      const fn = key.slice(basis.length + 1);
      if (FUNKTIONEN.has(fn)) out.functions[fn as AiFunctionKey] = value;
    }
  }
  return out;
}

/**
 * The app's default model for a call without a model of its own — or `null`, then the instance's
 * chain applies. Purely over the loaded defaults, so that resolution and display read the same rule.
 */
export function appDefaultModelFor(standards: AppModelStandards, fnKey?: string): string | null {
  if (fnKey && FUNKTIONEN.has(fnKey)) {
    const eigen = standards.functions[fnKey as AiFunctionKey];
    if (eigen) return eigen;
    const erbt = AI_FUNCTION_INHERITS[fnKey as AiFunctionKey];
    if (erbt && standards.functions[erbt]) return standards.functions[erbt]!;
  }
  return standards.model;
}

/**
 * How `update_element` merges a config patch into the existing config (ADR 0404).
 *
 * Almost every element config is `{ options: {...} }`. Merged flat, every patch therefore replaced
 * **all** options: run 929 set `pageSize` on “Offene Störungen” and silently lost the
 * three row actions. Hence two levels:
 *
 * - Top level flat as before.
 * - `options` key by key. A value replaces the old one entirely, even an array
 *   (`rowActions`, `columns`); arrays are never merged.
 * - `null` removes the key, on both levels. There is no other way to get rid of an option like `fill`.
 *
 * `kept` names the options that the patch does not mention and that stay. The model sees
 * what it did not touch, instead of guessing.
 */

type Config = Record<string, unknown>;

function istObjekt(v: unknown): v is Config {
  return typeof v === 'object' && v !== null && !Array.isArray(v);
}

function ohneNull(o: Config): Config {
  return Object.fromEntries(Object.entries(o).filter(([, v]) => v !== null));
}

export function mergeElementConfig(
  before: Config,
  patch: Config
): { config: Config; kept: string[] } {
  const next: Config = ohneNull({ ...before, ...patch });
  const alt = before['options'];
  const neu = patch['options'];
  if (!istObjekt(alt) || !istObjekt(neu)) return { config: next, kept: [] };
  next['options'] = ohneNull({ ...alt, ...neu });
  return { config: next, kept: Object.keys(alt).filter((k) => !(k in neu)) };
}

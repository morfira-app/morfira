/**
 * Nested-path helpers for the element config edited in `ConfigForm`.
 *
 * `config_schema` field keys may be dotted (e.g. `options.pagination`,
 * `options.rowActions`) while the runtime reads the config nested
 * (`config.options.pagination`). These helpers read and write along that dotted
 * path so the editor produces the shape the elements actually consume — sibling
 * keys under the same parent are preserved.
 */

/** Reads a (possibly dotted) path out of the config; `undefined` if absent. */
export function getConfigValue(config: Record<string, unknown>, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = config;
  for (const part of parts) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/**
 * Builds an `updateConfig` patch that sets a (possibly dotted) field path,
 * preserving the other keys under the same top-level object. For a flat key the
 * patch is simply `{ [key]: value }` (unchanged behaviour).
 */
export function buildConfigPatch(
  config: Record<string, unknown>,
  fieldKey: string,
  value: unknown
): Record<string, unknown> {
  const parts = fieldKey.split('.');
  if (parts.length === 1) return { [fieldKey]: value };
  const [top, ...rest] = parts;
  const existing = config[top as string];
  const base =
    existing && typeof existing === 'object' && !Array.isArray(existing)
      ? (existing as Record<string, unknown>)
      : {};
  return { [top as string]: setDeep(base, rest, value) };
}

/** Immutably sets `path` (length ≥ 1) inside `obj`, preserving siblings. */
function setDeep(
  obj: Record<string, unknown>,
  path: string[],
  value: unknown
): Record<string, unknown> {
  const [head, ...tail] = path;
  const key = head as string;
  if (tail.length === 0) return { ...obj, [key]: value };
  const child = obj[key];
  const childBase =
    child && typeof child === 'object' && !Array.isArray(child)
      ? (child as Record<string, unknown>)
      : {};
  return { ...obj, [key]: setDeep(childBase, tail, value) };
}

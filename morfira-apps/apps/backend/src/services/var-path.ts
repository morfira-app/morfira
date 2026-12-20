/**
 * Access to a run variable — also to a subfield (`antwort.body`).
 *
 * `sourceKey`/`withKey` were flat names in the steps, while the token resolver had long been able to
 * do dot paths. That is exactly where the friction arose: `http_request` stores its answer as
 * `{ status, ok, body }`, and no step could reach `body` without inserting a `set_variable`
 * in between. A name without a dot behaves unchanged.
 *
 * Deliberately a separate, **dependency-free** module: it is needed equally by the file, document and
 * transform handlers, and none of them should collect the dependencies of the others
 * via this path.
 */
export function readVarPath(vars: Record<string, unknown>, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = vars;
  for (const part of parts) {
    if (current === null || typeof current !== 'object') return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/**
 * Like `readVarPath`, but for **foreign answers** whose keys themselves carry dots:
 * `@odata.nextLink` (Microsoft Graph, OData) is **one** key, not a path `@odata` → `nextLink`.
 * At every level the longest literally present key from the remaining parts wins; only
 * when none fits is it split at the dot as with `readVarPath`. A path without such a key
 * therefore returns the same as `readVarPath` — a separate function, so that its callers stay untouched
 * (ADR 0436).
 */
export function readResponsePath(value: unknown, path: string): unknown {
  const parts = path.split('.');
  let current: unknown = value;
  let i = 0;
  while (i < parts.length) {
    if (current === null || typeof current !== 'object') return undefined;
    const obj = current as Record<string, unknown>;
    let matched = false;
    for (let j = parts.length; j > i + 1; j--) {
      const key = parts.slice(i, j).join('.');
      if (Object.prototype.hasOwnProperty.call(obj, key)) {
        current = obj[key];
        i = j;
        matched = true;
        break;
      }
    }
    if (matched) continue;
    current = obj[parts[i]!];
    i += 1;
  }
  return current;
}

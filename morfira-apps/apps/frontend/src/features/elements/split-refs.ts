/**
 * Splits the comma list of a `reload_data` into ref names; empty entries are dropped.
 *
 * A file of its own without dependencies: the table actions need it without having to load the whole
 * action path (API client, navigation) for it.
 */
export function splitRefs(raw: string | string[] | undefined): string[] {
  return (Array.isArray(raw) ? raw.join(',') : (raw ?? ''))
    .split(',')
    .map((r) => r.trim())
    .filter((r) => r !== '');
}

/**
 * Adopts the result of a reload into the live data of the page (pure, ADR 0197).
 *
 * If no row list comes back for a **requested** element and no error either, the
 * server had nothing to query — e.g. because the address depended on a parameter that has gone
 * away (`/notes/${params.note_id}` after deleting). That means "empty", not "as before": until
 * 2026-10 the old rows stayed in place, and after deleting the editor kept showing the
 * deleted note including its buttons (rule 15i: an editor without a chosen note is empty).
 *
 * An **error**, by contrast, leaves the old rows in place — the error is shown next to them (B7).
 */
export function mergeReloaded<T>(
  prev: Record<number, T[]>,
  affectedIds: number[],
  data: Record<number, T[]>,
  errors: Record<number, unknown> = {}
): Record<number, T[]> {
  const next: Record<number, T[]> = { ...prev, ...data };
  for (const id of affectedIds) {
    if (!(id in data) && !(id in errors)) next[id] = [];
  }
  return next;
}

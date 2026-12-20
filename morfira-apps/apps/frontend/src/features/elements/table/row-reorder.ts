/**
 * Row reordering by dragging (ADR 0074) — the pure calculation behind it.
 *
 * **The position values are swapped, not reassigned.** A list with the positions
 * 10, 20, 30 keeps exactly these three values after moving, only assigned differently. There are
 * two reasons: renumbering to 1…n would write 500 records for **one** movement with 500 rows, and it would
 * destroy grown gaps that someone left deliberately (room for insertions is a common pattern in
 * maintained lists).
 *
 * So only what really changes is written: when dragging over three places that is three
 * records, not the whole list.
 *
 * **With ambiguous initial values** — positions missing, duplicated or not numbers — the
 * fallback rule `1…n` over the visible rows applies. There would be no other way to establish a reliable
 * order, and a list that behaves unpredictably when dragged is worse than one
 * that is renumbered once.
 */

export interface ReorderWrite {
  /** Key of the record to be written. */
  recordKey: string;
  /** New value of the sort field. */
  position: number;
}

/** The `record_key` under which the record store keeps a row. */
function recordKeyOf(row: Record<string, unknown>): string | undefined {
  const key = row['record_key'];
  return typeof key === 'string' && key !== '' ? key : undefined;
}

function positionOf(row: Record<string, unknown>, field: string): number | null {
  const raw = row[field];
  if (typeof raw === 'number' && Number.isFinite(raw)) return raw;
  if (typeof raw === 'string' && raw.trim() !== '') {
    const n = Number(raw);
    if (Number.isFinite(n)) return n;
  }
  return null;
}

/**
 * The position values that are assigned after moving — in ascending order.
 * If the existing values are usable (all numbers, no duplicates), **they** are used;
 * otherwise `1…n`.
 */
export function targetPositions(rows: readonly Record<string, unknown>[], field: string): number[] {
  const values = rows.map((r) => positionOf(r, field));
  const usable =
    values.every((v): v is number => v !== null) && new Set(values).size === values.length;
  return usable ? [...(values as number[])].sort((a, b) => a - b) : rows.map((_, i) => i + 1);
}

/**
 * What has to be written after a move. An empty result means: nothing to do —
 * same position, unknown indices or a row without a key.
 *
 * `rows` is the list **in the currently displayed order**; `from`/`to` are indices in it.
 */
export function computeReorderWrites(
  rows: readonly Record<string, unknown>[],
  from: number,
  to: number,
  field: string
): ReorderWrite[] {
  if (from === to) return [];
  if (from < 0 || to < 0 || from >= rows.length || to >= rows.length) return [];
  if (field === '') return [];

  const positions = targetPositions(rows, field);
  const moved = [...rows];
  const [taken] = moved.splice(from, 1);
  if (!taken) return [];
  moved.splice(to, 0, taken);

  const writes: ReorderWrite[] = [];
  moved.forEach((row, index) => {
    const position = positions[index];
    if (position === undefined) return;
    // Unchanged? Then no write — that is the reason why a movement over three
    // places costs three records and not the whole list.
    if (positionOf(row, field) === position) return;
    const recordKey = recordKeyOf(row);
    if (!recordKey) return;
    writes.push({ recordKey, position });
  });
  return writes;
}

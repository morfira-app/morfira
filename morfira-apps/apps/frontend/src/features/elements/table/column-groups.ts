/**
 * Column groups of the table (ADR 0203) — the pure parts.
 *
 * A group combines columns under a common heading and can be collapsed.
 * When collapsed, its **“stays visible” columns** remain — without a setting the first of the group —,
 * so that the group does not vanish without a trace and its button keeps a place.
 */

/** A group as it stands in the configuration (`options.columnGroups[]`). */
export interface ColumnGroupDef {
  title?: string;
  /** Field names of the columns that belong to the group. */
  columns?: string[];
  /** Columns that stay visible even when collapsed. */
  keep?: string[];
  /** Collapsed on first display. */
  collapsed?: boolean;
}

/**
 * Shape of the group row (`options.columnGroupLook`, ADR 0263): `compact` — title small and
 * left with an arrow (the first appearance, default); `centered` — title centered at the size of the column headers,
 * plus/minus button beside it.
 */
export const COLUMN_GROUP_LOOKS = ['compact', 'centered'] as const;
export type ColumnGroupLook = (typeof COLUMN_GROUP_LOOKS)[number];

/** Reads the appearance from the configuration — unknown values fall back to the default. */
export function columnGroupLook(value: unknown): ColumnGroupLook {
  return (COLUMN_GROUP_LOOKS as readonly unknown[]).includes(value)
    ? (value as ColumnGroupLook)
    : 'compact';
}

/** A checked group: only columns that exist, and at least one that stays. */
export interface ResolvedColumnGroup {
  /** Stable via the title — the personal layout remembers the state under it. */
  id: string;
  title: string;
  columns: string[];
  keep: string[];
  collapsed: boolean;
}

/**
 * Turns the configuration into the groups that the table can draw.
 *
 * Tolerant: a group without a title or without an existing column is dropped; a column belongs to the
 * **first** group that names it (two headings above one column would not work); duplicate
 * titles get a number, so that their state stays separate. `existing` prescribes the order
 * of the columns in the table — “the first of the group” is the first one you see.
 */
export function resolveColumnGroups(
  defs: unknown,
  existing: readonly string[]
): ResolvedColumnGroup[] {
  if (!Array.isArray(defs)) return [];
  const taken = new Set<string>();
  const ids = new Set<string>();
  const out: ResolvedColumnGroup[] = [];
  for (const raw of defs as ColumnGroupDef[]) {
    if (!raw || typeof raw !== 'object') continue;
    const title = typeof raw.title === 'string' ? raw.title.trim() : '';
    if (title === '') continue;
    const named = new Set(Array.isArray(raw.columns) ? raw.columns : []);
    const columns = existing.filter((f) => named.has(f) && !taken.has(f));
    if (columns.length === 0) continue;
    for (const f of columns) taken.add(f);
    const wanted = new Set(Array.isArray(raw.keep) ? raw.keep : []);
    const keep = columns.filter((f) => wanted.has(f));
    let id = title;
    for (let n = 2; ids.has(id); n++) id = `${title} (${n})`;
    ids.add(id);
    out.push({
      id,
      title,
      columns,
      keep: keep.length > 0 ? keep : [columns[0]!],
      collapsed: raw.collapsed === true,
    });
  }
  return out;
}

/** The columns that collapsed groups hide. */
export function hiddenByGroups(
  groups: readonly ResolvedColumnGroup[],
  collapsed: ReadonlySet<string>
): Set<string> {
  const hidden = new Set<string>();
  for (const g of groups) {
    if (!collapsed.has(g.id)) continue;
    for (const f of g.columns) if (!g.keep.includes(f)) hidden.add(f);
  }
  return hidden;
}

/** A section of the group row: a group (or none) over `span` adjacent columns. */
export interface GroupRun {
  groupId: string | null;
  span: number;
}

/**
 * Splits the visible columns into sections of the group row. Adjacent columns of the same
 * group share a heading; if someone pulls a column out of the group (reordering
 * columns), each part gets its own — a heading above foreign columns would be wrong.
 */
export function groupRuns(
  visible: readonly string[],
  groups: readonly ResolvedColumnGroup[]
): GroupRun[] {
  const owner = new Map<string, string>();
  for (const g of groups) for (const f of g.columns) owner.set(f, g.id);
  const runs: GroupRun[] = [];
  for (const id of visible) {
    const groupId = owner.get(id) ?? null;
    const last = runs[runs.length - 1];
    if (last && last.groupId === groupId) last.span += 1;
    else runs.push({ groupId, span: 1 });
  }
  return runs;
}

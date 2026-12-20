/**
 * Pure tree helpers for the page manager's drag-to-nest behaviour. Pages are stored flat with a
 * `parent_id` + `sort_order`; these turn that into a DFS-ordered, depth-annotated list, project where
 * a dragged item lands (horizontal offset → indent level, adapted from the dnd-kit sortable-tree
 * example) and rebuild the `{ id, sort_order, parent_id }` reorder payload. No DOM/dnd-kit imports —
 * fully unit-testable. Orphans (parent not in the list) and cycles fall back to the top level.
 */

export interface TreeNode {
  id: number;
  parent_id: number | null;
  sort_order: number;
}

export type Flattened<T extends TreeNode> = T & { depth: number };

export interface Projection {
  depth: number;
  parentId: number | null;
}

function move<T>(arr: T[], from: number, to: number): T[] {
  const copy = arr.slice();
  const [item] = copy.splice(from, 1);
  if (item !== undefined) copy.splice(to, 0, item);
  return copy;
}

/** Flatten a flat parent_id list into DFS order with a `depth`; siblings ordered by `sort_order`. */
export function flattenTree<T extends TreeNode>(pages: T[]): Flattened<T>[] {
  const ids = new Set(pages.map((p) => p.id));
  const effectiveParent = (p: T): number | null =>
    p.parent_id !== null && ids.has(p.parent_id) ? p.parent_id : null;

  const byParent = new Map<number | null, T[]>();
  for (const p of pages) {
    const key = effectiveParent(p);
    const arr = byParent.get(key) ?? [];
    arr.push(p);
    byParent.set(key, arr);
  }
  for (const arr of byParent.values()) arr.sort((a, b) => a.sort_order - b.sort_order);

  const out: Flattened<T>[] = [];
  const visited = new Set<number>();
  const walk = (parentId: number | null, depth: number) => {
    for (const p of byParent.get(parentId) ?? []) {
      if (visited.has(p.id)) continue;
      visited.add(p.id);
      out.push({ ...p, depth, parent_id: parentId } as Flattened<T>);
      walk(p.id, depth + 1);
    }
  };
  walk(null, 0);
  // Anything unreachable from the root (a parent cycle) is surfaced at the top level, never dropped.
  for (const p of pages) {
    if (!visited.has(p.id)) {
      visited.add(p.id);
      out.push({ ...p, depth: 0, parent_id: null } as Flattened<T>);
    }
  }
  return out;
}

/** Ids of every descendant of `rootId` (to exclude them as drop targets while dragging a subtree). */
export function descendantIds<T extends TreeNode>(pages: T[], rootId: number): Set<number> {
  const childrenOf = new Map<number, number[]>();
  for (const p of pages) {
    if (p.parent_id !== null) {
      const arr = childrenOf.get(p.parent_id) ?? [];
      arr.push(p.id);
      childrenOf.set(p.parent_id, arr);
    }
  }
  const result = new Set<number>();
  const stack = [...(childrenOf.get(rootId) ?? [])];
  while (stack.length) {
    const id = stack.pop();
    if (id === undefined || result.has(id)) continue;
    result.add(id);
    stack.push(...(childrenOf.get(id) ?? []));
  }
  return result;
}

/**
 * Where the dragged item lands: its new `depth` (bounded by the previous item + `maxDepth`) and the
 * resulting `parentId`. `visibleFlat` is the flattened list **with the active item's descendants
 * removed** (so a subtree can't be dropped inside itself); the active item is still present.
 */
export function getProjection<T extends TreeNode>(
  visibleFlat: Flattened<T>[],
  activeId: number,
  overId: number,
  dragOffset: number,
  indentationWidth: number,
  maxDepth: number
): Projection {
  const activeIndex = visibleFlat.findIndex((i) => i.id === activeId);
  const overIndex = visibleFlat.findIndex((i) => i.id === overId);
  if (activeIndex < 0 || overIndex < 0) return { depth: 0, parentId: null };

  const active = visibleFlat[activeIndex]!;
  const newItems = move(visibleFlat, activeIndex, overIndex);
  const prev = newItems[overIndex - 1];
  const next = newItems[overIndex + 1];
  const dragDepth = Math.round(dragOffset / indentationWidth);

  const maxAllowed = Math.min(prev ? prev.depth + 1 : 0, maxDepth);
  const minAllowed = next ? next.depth : 0;
  let depth = active.depth + dragDepth;
  if (depth > maxAllowed) depth = maxAllowed;
  if (depth < minAllowed) depth = minAllowed;
  if (depth < 0) depth = 0;

  let parentId: number | null;
  if (depth === 0 || !prev) {
    parentId = null;
  } else if (depth === prev.depth) {
    parentId = prev.parent_id;
  } else if (depth > prev.depth) {
    parentId = prev.id;
  } else {
    parentId =
      newItems
        .slice(0, overIndex)
        .reverse()
        .find((i) => i.depth === depth)?.parent_id ?? null;
  }
  return { depth, parentId };
}

/**
 * The new `{ id, sort_order, parent_id }[]` after moving `activeId` (with its whole subtree) to the
 * `overId` position and re-parenting it to `parentId`. Consistent with `getProjection` (same flatten
 * + descendant removal). Other pages keep their effective parent; sort_order is the new DFS index.
 */
export function buildReorder<T extends TreeNode>(
  pages: T[],
  activeId: number,
  overId: number,
  parentId: number | null
): Array<{ id: number; sort_order: number; parent_id: number | null }> {
  const flat = flattenTree(pages);
  const desc = descendantIds(pages, activeId);
  const visible = flat.filter((p) => !desc.has(p.id)); // active still present
  const activeIndex = visible.findIndex((p) => p.id === activeId);
  const overIndex = visible.findIndex((p) => p.id === overId);
  if (activeIndex < 0 || overIndex < 0) {
    return flat.map((p, i) => ({ id: p.id, sort_order: i, parent_id: p.parent_id }));
  }
  const movedVisible = move(visible, activeIndex, overIndex);
  const subtree = flat.filter((p) => desc.has(p.id)); // descendants, in DFS order
  const aPos = movedVisible.findIndex((p) => p.id === activeId);
  const full = [...movedVisible.slice(0, aPos + 1), ...subtree, ...movedVisible.slice(aPos + 1)];
  return full.map((p, i) => ({
    id: p.id,
    sort_order: i,
    parent_id: p.id === activeId ? parentId : p.parent_id,
  }));
}

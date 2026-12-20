/**
 * Collapse logic of the navigation menu — pure, so the rules stay testable.
 *
 * The menu tree used to be rendered flat with indentation: a page with ten subpages pushed
 * everything that followed downward, and there was no way to collapse it. The
 * collapse behavior is now a **property of the parent page** (`meta.collapseMode`), so that the
 * builders can decide it per area — a global setting would hit the flat
 * project overview just like the deeply nested admin menu.
 *
 * Order of the rules: configuration → remembered user decision → current page visible.
 */

export type CollapseMode = 'none' | 'collapsed' | 'expanded';

export interface NavNode {
  id: number;
  depth: number;
  parentId: number | null;
  collapseMode?: CollapseMode | undefined;
}

/** Ids of all pages that have at least one subpage. */
export function parentIds(nodes: readonly Pick<NavNode, 'id' | 'parentId'>[]): Set<number> {
  const out = new Set<number>();
  for (const n of nodes) if (n.parentId !== null) out.add(n.parentId);
  return out;
}

/**
 * Is this entry collapsible? Only if it has subpages **and** is not set to `none` —
 * a collapse arrow on a leaf would be a promise without content.
 */
export function isCollapsible(node: NavNode, parents: Set<number>): boolean {
  return parents.has(node.id) && node.collapseMode !== undefined && node.collapseMode !== 'none';
}

/**
 * The initial state: which collapsible parents are closed on first opening?
 * `collapsed` ⇒ closed, `expanded` ⇒ open. Saved user states override this later.
 */
export function initialCollapsed(nodes: NavNode[]): Set<number> {
  const parents = parentIds(nodes);
  const out = new Set<number>();
  for (const n of nodes) {
    if (isCollapsible(n, parents) && n.collapseMode === 'collapsed') out.add(n.id);
  }
  return out;
}

/**
 * Visible entries: a node disappears as soon as **any** ancestor is collapsed —
 * not just the direct parent. Without this chain a grandchild would stay while its
 * grandparent is closed, and would then stand in the menu without a recognizable relation.
 */
export function visibleNodes<T extends NavNode>(nodes: T[], collapsed: Set<number>): T[] {
  if (collapsed.size === 0) return nodes;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const hiddenByAncestor = (node: T): boolean => {
    let parent = node.parentId;
    const seen = new Set<number>();
    while (parent !== null && !seen.has(parent)) {
      seen.add(parent); // cycle guard — flattenTree does not allow them, but the chain here
      if (collapsed.has(parent)) return true; // must terminate with foreign data too.
      parent = byId.get(parent)?.parentId ?? null;
    }
    return false;
  };
  return nodes.filter((n) => !hiddenByAncestor(n));
}

/** Toggling an entry — returns a new set (no in-place mutation). */
export function toggleCollapsed(collapsed: Set<number>, id: number): Set<number> {
  const next = new Set(collapsed);
  if (next.has(id)) next.delete(id);
  else next.add(id);
  return next;
}

/**
 * What a user has expanded or collapsed themselves: `true` = closed, `false` = open. The key is the
 * **slug**, not the id — a bundle update recreates pages and assigns new ids, the slug
 * stays. With ids, every remembered decision would be silently lost after the next update.
 */
export type CollapseChoices = Record<string, boolean>;

/**
 * Lays the remembered decisions over the configured initial state. Only collapsible entries
 * count: a decision about a page that has no subpages any more must not
 * collapse it invisibly. A page without a decision keeps its configuration — so
 * a group added later starts the way the builders meant it.
 */
export function applyChoices(
  collapsed: Set<number>,
  nodes: readonly (NavNode & { slug: string })[],
  choices: CollapseChoices
): Set<number> {
  const parents = parentIds(nodes);
  const next = new Set(collapsed);
  for (const n of nodes) {
    const choice = choices[n.slug];
    if (choice === undefined || !isCollapsible(n, parents)) continue;
    if (choice) next.add(n.id);
    else next.delete(n.id);
  }
  return next;
}

/**
 * Opens the ancestors of the current page. Without that, with collapsed groups after a
 * direct call or a jump out of a page (“Zu den Budgets” (To the budgets)) **no** entry would be
 * marked in the menu — one would not know where one is. Returns the same set if there is nothing to
 * open, so the caller triggers no needless re-render.
 */
export function openAncestors(
  collapsed: Set<number>,
  nodes: readonly NavNode[],
  activeId: number | undefined
): Set<number> {
  if (activeId === undefined || collapsed.size === 0) return collapsed;
  const byId = new Map(nodes.map((n) => [n.id, n]));
  const toOpen: number[] = [];
  const seen = new Set<number>();
  let parent = byId.get(activeId)?.parentId ?? null;
  while (parent !== null && !seen.has(parent)) {
    seen.add(parent); // cycle guard as in visibleNodes.
    if (collapsed.has(parent)) toOpen.push(parent);
    parent = byId.get(parent)?.parentId ?? null;
  }
  if (toOpen.length === 0) return collapsed;
  const next = new Set(collapsed);
  for (const id of toOpen) next.delete(id);
  return next;
}

/**
 * The counter a menu entry shows (ADR 0192): its own — and, as long as it is collapsed, those of
 * its descendants. Otherwise a waiting draft in the “Eingang” (Inbox) would vanish with its
 * counter as soon as someone collapses the “Pflege” (Care) section.
 */
export function badgeCount(
  node: Pick<NavNode, 'id'>,
  nodes: readonly Pick<NavNode, 'id' | 'parentId'>[],
  counts: Readonly<Record<number, number>>,
  collapsed: Set<number>
): number {
  let sum = counts[node.id] ?? 0;
  if (!collapsed.has(node.id)) return sum;
  const children = new Map<number, number[]>();
  for (const n of nodes) {
    if (n.parentId === null) continue;
    children.set(n.parentId, [...(children.get(n.parentId) ?? []), n.id]);
  }
  const seen = new Set<number>([node.id]);
  const stack = [...(children.get(node.id) ?? [])];
  while (stack.length > 0) {
    const id = stack.pop()!;
    if (seen.has(id)) continue; // cycles fall to the top level as in the tree, not into a loop.
    seen.add(id);
    sum += counts[id] ?? 0;
    stack.push(...(children.get(id) ?? []));
  }
  return sum;
}

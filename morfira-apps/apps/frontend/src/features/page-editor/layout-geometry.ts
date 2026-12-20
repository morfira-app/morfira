import type { LayoutItem } from '@morfira/types';

/**
 * Pure layout-geometry helpers shared by the canvas (drag/resize), the
 * drag-and-drop context (move) and the sidebar position/size fields. Kept free
 * of React so the rules stay unit-testable.
 */

/** Axis-aligned overlap test of `proposed` against every other item. */
export function hasCollision(
  items: LayoutItem[],
  proposed: LayoutItem,
  excludeId: number
): boolean {
  for (const item of items) {
    if (item.elementId === excludeId) continue;
    if (
      proposed.x < item.x + item.w &&
      proposed.x + proposed.w > item.x &&
      proposed.y < item.y + item.h &&
      proposed.y + proposed.h > item.y
    )
      return true;
  }
  return false;
}

/**
 * Clamp a proposed item to the grid bounds and its own per-element size limits:
 * at least `minW`×`minH` (default 1×1), at most `maxW`×`maxH` (default: the grid
 * width / unbounded), never starting before column/row 0, never spanning past
 * the right edge (`gridCols`). The vertical axis grows freely (the canvas adds
 * rows as needed), so `y` is only kept non-negative.
 */
export function clampItem(item: LayoutItem, gridCols: number): LayoutItem {
  const minW = item.minW ?? 1;
  const maxW = Math.min(item.maxW ?? gridCols, gridCols);
  const minH = item.minH ?? 1;
  const maxH = item.maxH ?? Infinity;

  const x = Math.max(0, Math.min(item.x, gridCols - 1));
  const w = Math.max(minW, Math.min(item.w, maxW, gridCols - x));
  const y = Math.max(0, item.y);
  const h = Math.max(minH, Math.min(item.h, maxH));
  return { ...item, x, y, w, h };
}

/**
 * Resolve a proposed geometry change for `current`: clamp to the grid + the
 * item's own size limits, then keep it only if it does not collide with another
 * element. Passing the full item (not just the id) preserves the `minW`/`maxW`/…
 * constraints during clamping. Returns the patch to apply, or `null` when the
 * move/resize is rejected.
 */
export function resolveLayoutChange(
  items: LayoutItem[],
  current: LayoutItem,
  next: Pick<LayoutItem, 'x' | 'y' | 'w' | 'h'>,
  gridCols: number
): Pick<LayoutItem, 'x' | 'y' | 'w' | 'h'> | null {
  // "Bis zum Rand" (to the edge, ADR 0187) is an intent, not a number: wherever the element moves, its
  // width is the rest up to the last column. This way collision checks what the viewer shows.
  const proposed = current.fillX ? { ...next, w: gridCols - next.x } : next;
  const clamped = clampItem({ ...current, ...proposed }, gridCols);
  if (hasCollision(items, clamped, current.elementId)) return null;
  return { x: clamped.x, y: clamped.y, w: clamped.w, h: clamped.h };
}

/** Edge positions (column / row indices) where two items line up. */
export interface AlignmentGuides {
  vertical: number[];
  horizontal: number[];
}

/**
 * Compute alignment guides for `active` against every other item: a vertical
 * guide whenever a left/right edge matches the active item's left or right edge,
 * a horizontal guide for top/bottom matches. Indices are grid edges (0…gridCols
 * horizontally), rendered by the canvas as snap lines.
 */
export function computeAlignmentGuides(
  items: LayoutItem[],
  active: Pick<LayoutItem, 'x' | 'y' | 'w' | 'h'>,
  excludeId: number
): AlignmentGuides {
  const vertical = new Set<number>();
  const horizontal = new Set<number>();
  const aLeft = active.x;
  const aRight = active.x + active.w;
  const aTop = active.y;
  const aBottom = active.y + active.h;

  for (const item of items) {
    if (item.elementId === excludeId) continue;
    const left = item.x;
    const right = item.x + item.w;
    const top = item.y;
    const bottom = item.y + item.h;

    if (left === aLeft || right === aLeft) vertical.add(aLeft);
    if (left === aRight || right === aRight) vertical.add(aRight);
    if (top === aTop || bottom === aTop) horizontal.add(aTop);
    if (top === aBottom || bottom === aBottom) horizontal.add(aBottom);
  }

  return { vertical: [...vertical], horizontal: [...horizontal] };
}

/**
 * Can `item` reach to the right edge without covering another element? Returns the
 * width it would then have — or `null` if something is in the way on the right (ADR 0187).
 */
export function widthToEdge(
  items: LayoutItem[],
  item: LayoutItem,
  gridCols: number
): number | null {
  const w = gridCols - item.x;
  if (w < 1) return null;
  if (item.maxW !== undefined && w > item.maxW) return null;
  return hasCollision(items, { ...item, w }, item.elementId) ? null : w;
}

/**
 * Pure responsive-collapse maths for the `table` element (T6). Given the available container
 * width and the columns, it decides which columns to hide so the table fits — the hidden cells
 * move into an expandable detail row. Only columns with a numeric `responsivePriority` are
 * candidates; the **highest** priority collapses first (least important). Columns without a
 * priority never collapse. Kept out of the render so it stays unit-testable.
 */
export const RESPONSIVE_DEFAULT_WIDTH = 150;
export const RESPONSIVE_CHECKBOX_WIDTH = 32;
/** Reserved for the leading expand-toggle column once anything collapses. */
export const RESPONSIVE_TOGGLE_WIDTH = 32;
/** With `touch` the expand arrow is finger-sized (44 px + margin, demo finding EL14). */
export const RESPONSIVE_TOGGLE_WIDTH_TOUCH = 48;

export interface ResponsiveColumnInput {
  id: string;
  width?: number;
  responsivePriority?: number;
}

const colWidth = (c: ResponsiveColumnInput) => c.width ?? RESPONSIVE_DEFAULT_WIDTH;

/**
 * Returns the set of column ids to hide so the visible columns fit `availableWidth`.
 * `availableWidth <= 0` (not yet measured) hides nothing. Hides highest-priority candidates
 * first, stopping as soon as the running total fits.
 */
export function pickHiddenColumns(
  availableWidth: number,
  columns: ResponsiveColumnInput[],
  multiSelect: boolean,
  toggleWidth: number = RESPONSIVE_TOGGLE_WIDTH,
  auffuellen = false
): Set<string> {
  const hidden = new Set<string>();
  if (availableWidth <= 0) return hidden;

  let total =
    columns.reduce((sum, c) => sum + colWidth(c), 0) +
    (multiSelect ? RESPONSIVE_CHECKBOX_WIDTH : 0);
  if (total <= availableWidth) return hidden;

  // Reserve room for the toggle column that appears once we hide anything.
  const budget = availableWidth - toggleWidth;
  const candidates = columns
    .filter((c) => typeof c.responsivePriority === 'number')
    .sort((a, b) => b.responsivePriority! - a.responsivePriority!);

  for (const c of candidates) {
    if (total <= budget) break;
    hidden.add(c.id);
    total -= colWidth(c);
  }
  // Refill (from appearance generation 2 on, GL8, ADR 0501): the loop takes away one after another until it
  // fits — a wide column (customer name) can drag narrow ones along that would have room again
  // afterwards. What still fits into the gap comes back, the most important first.
  if (auffuellen && hidden.size > 0) {
    for (const c of [...candidates].reverse()) {
      if (!hidden.has(c.id)) continue;
      if (total + colWidth(c) <= budget) {
        hidden.delete(c.id);
        total += colWidth(c);
      }
    }
  }
  return hidden;
}

/**
 * The default ranking (ADR 0494, A9; revised with ADR 0501, GL8/GL11) lives in `builder-shared`,
 * because `generate_crud_page` needs the same calculation.
 */
export { ergaenzendeRangfolge, vorgabeRangfolge } from '@morfira/builder-shared';

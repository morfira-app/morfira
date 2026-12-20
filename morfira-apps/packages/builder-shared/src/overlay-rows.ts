/**
 * Elements that float **above** the page instead of standing in it (ADR 0295, finding D8).
 *
 * A `dialog` renders nothing when closed and a `position: fixed` overlay when open — its place in the
 * grid never shows anything. Still, the grid set its cell via `gridRow: y / span h`, and the
 * rows below did not move up: a dialog with `h: 4` left about 280 px of empty space above the table.
 *
 * The runtime therefore takes such elements out of the grid and **strikes the rows that only they
 * occupied**. What stands below moves up by exactly those rows; a row that another element also
 * occupies stays. The editor keeps the placeholder — there one must be able to click the dialog.
 * Pure, so that viewer and tests read the same calculation.
 */

/** Element types without a visible place in the grid. A new overlay type registers itself here. */
export const OVERLAY_ELEMENT_TYPES: ReadonlySet<string> = new Set(['dialog']);

export interface OverlayLayoutItem {
  elementId: number;
  y: number;
  h: number;
}

export interface OverlaySplit<T extends OverlayLayoutItem> {
  /** The places in the grid, without the overlays and moved up by their empty rows. */
  grid: T[];
  /** The overlay places — rendered outside the grid so that they listen to their events. */
  overlays: T[];
}

/**
 * Separates the overlay elements from the places of a layout and closes up the rest.
 * `isOverlay` receives the element id (the type sits on the element, not on the place).
 */
export function splitOverlayRows<T extends OverlayLayoutItem>(
  items: readonly T[],
  isOverlay: (elementId: number) => boolean
): OverlaySplit<T> {
  const overlays = items.filter((it) => isOverlay(it.elementId));
  if (overlays.length === 0) return { grid: [...items], overlays: [] };
  const grid = items.filter((it) => !isOverlay(it.elementId));

  const belegt = new Set<number>();
  for (const it of grid) for (let r = it.y; r < it.y + it.h; r++) belegt.add(r);
  const gestrichen = new Set<number>();
  for (const ov of overlays) {
    for (let r = ov.y; r < ov.y + ov.h; r++) if (!belegt.has(r)) gestrichen.add(r);
  }
  if (gestrichen.size === 0) return { grid, overlays };

  const darueber = (y: number) => {
    let n = 0;
    for (const r of gestrichen) if (r < y) n += 1;
    return n;
  };
  return { grid: grid.map((it) => ({ ...it, y: it.y - darueber(it.y) })), overlays };
}

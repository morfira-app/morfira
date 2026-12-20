/**
 * Where the element view opens (ADR 0142, sharpened after the acceptance check in the browser).
 *
 * It hung on `absolute bottom-full` — so **always above** its gear, just as the gear itself
 * hangs above its element. For the gear that is right (it is 20 pixels high and otherwise covers
 * the element content); for a 320 pixel wide popover with up to 60 % of the window height it is
 * wrong: For an element in the upper third of the page the head stands above the window edge, and
 * exactly there sit the buttons *Details laden* and *Probelauf*.
 *
 * In the acceptance check on `test/filme` **all three** views lay at y = −156, −182 and −88 — the
 * upper part was simply unreachable. No test could see that: The guards check
 * Tailwind classes and pure functions, not geometry in the real window.
 *
 * The calculation is therefore here — pure, without DOM —, so that it is testable, and the component sets
 * the result as a fixed position. Three rules:
 *
 *  1. **Below, if there is room** — there the view covers nothing you are looking at.
 *  2. **Otherwise above** — but never beyond the top edge.
 *  3. **Always within the visible band.** At the bottom it is bounded by the diagnostics window
 *     (drawer at the bottom edge): A view that slips behind it would be as unreachable as
 *     before above the edge.
 */

export interface AnkerRect {
  top: number;
  bottom: number;
  left: number;
  right: number;
}

export interface Fenster {
  width: number;
  height: number;
}

export interface BlickMasse {
  width: number;
  height: number;
}

/** Distance to the window edge and to the anchor — tight, but not flush against the edge. */
const LUFT = 8;

export interface BlickPosition {
  left: number;
  top: number;
  /** How high the view may be at most, so that it fits into the band. */
  maxHeight: number;
}

export function blickPosition(
  anker: AnkerRect,
  fenster: Fenster,
  masse: BlickMasse,
  /** Height of the diagnostics drawer at the bottom edge — it is no room. */
  panelHoehe: number
): BlickPosition {
  const bandOben = LUFT;
  const bandUnten = Math.max(fenster.height - panelHoehe - LUFT, bandOben + 120);
  const bandHoehe = bandUnten - bandOben;

  const platzDarunter = bandUnten - anker.bottom - LUFT;
  const platzDarueber = anker.top - bandOben - LUFT;

  // Prefer below — there the view does not cover what you are looking at.
  const darunter = platzDarunter >= Math.min(masse.height, 200) || platzDarunter >= platzDarueber;
  const hoehe = Math.min(masse.height, bandHoehe, darunter ? platzDarunter : platzDarueber);

  let top = darunter ? anker.bottom + LUFT : anker.top - LUFT - hoehe;
  top = Math.min(Math.max(top, bandOben), Math.max(bandUnten - hoehe, bandOben));

  // Right-aligned to the anchor, but never beyond the window edges.
  let left = anker.right - masse.width;
  left = Math.min(Math.max(left, LUFT), Math.max(fenster.width - masse.width - LUFT, LUFT));

  return { left, top, maxHeight: Math.max(hoehe, 120) };
}

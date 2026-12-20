/**
 * The dimensions of the diagnostics drawer (ADR 0188) — pure, without DOM, so that it is testable.
 *
 * The drawer knows three states: **gone** (inspection off or closed via X), **bar**
 * (collapsed, one line with counters — the normal case after switching on) and **open** (with
 * a height that you drag at the top edge). How much of the bottom edge it occupies is needed in three
 * places: the drawer itself, the shell's page area (which keeps so much distance at the bottom that
 * nothing behind it disappears) and the element view (which must not slip behind it). One
 * computation, three readers — before, “42 vh” was hard-coded in two places, and the page did not
 * account for it at all.
 */

/** Height of the collapsed bar in pixels — corresponds to `h-8` in the drawer. */
export const LEISTE_PX = 32;

/** The height of the open drawer in vh: default and limits when dragging. */
export const HOEHE_STANDARD_VH = 42;
export const HOEHE_MIN_VH = 20;
export const HOEHE_MAX_VH = 80;

/** Step size of the arrow keys on the handle. */
export const HOEHE_SCHRITT_VH = 5;

export interface SchubladenZustand {
  /** The drawer exists at all (inspection on, not closed via X). */
  sichtbar: boolean;
  aufgeklappt: boolean;
  hoeheVh: number;
}

/** Bring a height within the allowed limits; anything unreadable becomes the default. */
export function begrenzeHoehe(vh: number): number {
  if (!Number.isFinite(vh)) return HOEHE_STANDARD_VH;
  return Math.min(HOEHE_MAX_VH, Math.max(HOEHE_MIN_VH, Math.round(vh)));
}

/** The height that results from the pointer position when dragging the handle. */
export function hoeheAusZeiger(clientY: number, fensterHoehe: number): number {
  if (fensterHoehe <= 0) return HOEHE_STANDARD_VH;
  return begrenzeHoehe(((fensterHoehe - clientY) / fensterHoehe) * 100);
}

/** How many pixels at the bottom edge the drawer occupies — `0` if it is not there. */
export function belegtePixel(z: SchubladenZustand, fensterHoehe: number): number {
  if (!z.sichtbar) return 0;
  if (!z.aufgeklappt) return LEISTE_PX;
  return Math.round((fensterHoehe * begrenzeHoehe(z.hoeheVh)) / 100);
}

/**
 * The same as a CSS length, for places without window height (the shell's page area) — `null`
 * if the drawer is not there. `vh` instead of pixels, so that a window resize is correct without
 * recomputation.
 */
export function belegteLaenge(z: SchubladenZustand): string | null {
  if (!z.sichtbar) return null;
  if (!z.aufgeklappt) return `${LEISTE_PX}px`;
  return `${begrenzeHoehe(z.hoeheVh)}vh`;
}

const HOEHE_KEY = 'morfira.diagnose.hoehe';

/**
 * The dragged height survives a reload — a convenience per browser. The collapse state
 * deliberately **not**: when inspection is switched on the drawer is always closed (ADR 0188).
 */
export function leseHoehe(): number {
  try {
    const roh = globalThis.localStorage?.getItem(HOEHE_KEY);
    return roh ? begrenzeHoehe(Number(roh)) : HOEHE_STANDARD_VH;
  } catch {
    return HOEHE_STANDARD_VH;
  }
}

export function speichereHoehe(vh: number): void {
  try {
    globalThis.localStorage?.setItem(HOEHE_KEY, String(begrenzeHoehe(vh)));
  } catch {
    // localStorage can be blocked (private mode) — the height then applies only to this session.
  }
}

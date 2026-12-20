/**
 * The menu column on narrow screens (ADR 0191).
 *
 * The shell put the page menu (224 px) and app bar next to the content at **every** width. On a
 * phone (390 px) about 100 px remained for the page — a phone layout of the page could change
 * nothing about that, the columns stood in front of it. Below `md` (768 px) the column is
 * therefore hidden and unfolds as an overlay via a menu button; from `md` on everything stays as it
 * was.
 */

/**
 * From which width the menu column stands fixed next to the content. Generation 1: from `md` (768
 * px), as ADR 0191 set it. From appearance generation 2 only from `lg` (1024 px, GL9, ADR 0501): on
 * a tablet held upright (820 px) menu column and app bar took 280 px — a third of the width, and the
 * tables therefore folded away their load-bearing columns. Below that, the menu unfolds via the
 * button like on the phone.
 */
export type MenueAb = 'md' | 'lg';

/** Classes of the menu column. `offen` (open) applies only below `ab` — above it, it always stands. */
export function navColumnClass(offen: boolean, ab: MenueAb = 'md'): string {
  // `isolate` + `relative` (instead of `static`) in the flow: the texture (ADR 0541) lies as a layer of
  // its own behind the column's content and needs it as a reference.
  const basis = 'w-56 flex-col shrink-0 isolate bg-shell-spalte bg-(image:--shell-verlauf) bg-fixed';
  if (ab === 'lg') {
    return offen
      ? `${basis} flex fixed inset-y-0 left-0 z-40 shadow-xl lg:relative lg:z-auto lg:shadow-none`
      : `${basis} hidden lg:flex lg:relative`;
  }
  return offen
    ? `${basis} flex fixed inset-y-0 left-0 z-40 shadow-xl md:relative md:z-auto md:shadow-none`
    : `${basis} hidden md:flex md:relative`;
}

/**
 * The layer of the texture in the menu column (ADR 0541): behind the content (`-z-10` in the
 * isolated column), without clicks. It becomes visible only via `[data-shell-textur]` on the
 * wrapper (`index.css`).
 */
export const TEXTUR_FLAECHE = 'pointer-events-none absolute inset-0 -z-10';

/**
 * The active menu entry (ADR 0538, finishing touches): tinted instead of filled, in the instance's
 * color (`--shell-aktiv`/`--shell-marke` from `shellStyle`), plus a line at the column edge. Two
 * positions of the line: on a row across the full column width (`ZEILE`) or on an entry with `mx-2`.
 */
export const AKTIV_EINTRAG = 'bg-shell-aktiv font-medium text-shell-text-stark';
const STRICH =
  'before:absolute before:top-1.5 before:bottom-1.5 before:w-[3px] before:rounded-r-full before:bg-shell-marke';
export const AKTIV_STRICH_ZEILE = `relative ${STRICH} before:left-0`;
export const AKTIV_STRICH_EINTRAG = `relative ${STRICH} before:-left-2`;

/**
 * The content surface in the frame (ADR 0538): from the width at which the menu column is fixed, it
 * moves in 8 px from the window edge at the right and bottom, gets rounded corners, an edge and a
 * shadow. Below (menu as overlay) it stays flush — a margin would only cost width there.
 */
export function rahmenFlaecheClass(ab: MenueAb = 'md'): string {
  return ab === 'lg'
    ? 'lg:mr-2 lg:mb-2 lg:overflow-hidden lg:rounded-xl lg:border lg:border-shell-flaeche-kante lg:shadow-(--shell-flaeche-schatten)'
    : 'md:mr-2 md:mb-2 md:overflow-hidden md:rounded-xl md:border md:border-shell-flaeche-kante md:shadow-(--shell-flaeche-schatten)';
}

/** The app bar on the left (icons of the apps) — on narrow screens it belongs in the overlay. */
export function switcherWrapClass(offen: boolean, ab: MenueAb = 'md'): string {
  if (ab === 'lg')
    return offen ? 'flex fixed inset-y-0 left-56 z-40 lg:static lg:z-auto' : 'hidden lg:flex';
  return offen ? 'flex fixed inset-y-0 left-56 z-40 md:static md:z-auto' : 'hidden md:flex';
}

/** Menu button in the header bar and the darkened ground behind the open overlay. */
export function nurUnterhalbClass(ab: MenueAb): string {
  return ab === 'lg' ? 'lg:hidden' : 'md:hidden';
}

/**
 * The tools of the header bar that stand behind “Mehr” (More) on the phone (ADR 0194). Closed:
 * hidden below `md`. Open: a panel below the header bar. From `md` in both cases `contents` — the
 * wrapper disappears, and the tools stand in the row as before.
 */
export function moreToolsClass(offen: boolean): string {
  return offen
    ? 'absolute right-2 top-12 z-40 flex flex-wrap items-center justify-end gap-2 rounded-lg border border-kopf-linie bg-kopf-flaeche p-2 shadow-lg md:contents'
    : 'hidden md:contents';
}

/**
 * The fixed entry (Knowledge, ADR 0453) as a row **at the bottom** of the menu column, above
 * “Instanz verwalten” (Manage instance) (ADR 0472). `immer` (always) in the modes without app bar and
 * without tabs (`dropdown`, `none`); `telefon` (phone) in mode `tabs` — there it stands from `md` as the
 * first tab in the header bar and belongs only below `md` in the overlay of the menu button. In the
 * modes with an app bar no row is needed: on the phone the bar itself lies in the overlay
 * (`switcherWrapClass`) and carries the entry with it.
 */
export function einstiegsZeileClass(spalte: 'immer' | 'telefon'): string {
  const basis = 'shrink-0 pb-1';
  return spalte === 'telefon' ? `${basis} md:hidden` : basis;
}

/**
 * The foot of the menu column (ADR 0472): Knowledge and below it “Instanz verwalten” (Manage
 * instance), set apart by a line. `null` if neither stands there. If only the phone row of
 * Knowledge stands in it (mode `tabs`, no instance level), the whole foot disappears from `md` on —
 * otherwise an empty line would remain there.
 */
export function menueFussClass(
  einstieg: 'immer' | 'telefon' | null,
  instanz: boolean
): string | null {
  if (!einstieg && !instanz) return null;
  const basis = 'mt-auto shrink-0 border-t border-shell-linie pt-2';
  return einstieg === 'telefon' && !instanz ? `${basis} md:hidden` : basis;
}

/**
 * The name of the app on the left in the header bar. In mode `tabs` the same app already stands from
 * `md` as the marked tab beside it — doubled (“Wiss… · Wissen”) it cost, at 1366 px, the space that
 * the last app tabs lacked. There it carries only the
 * phone, where the tabs lie in the overlay. Without an open app (start screen) there is no marked
 * tab — then the name of the installation stays. In the Administration the header bar names
 * mode and level anyway (ADR 0432) and does not render this title.
 */
export function kopfTitelClass(alsReiterSichtbar: boolean): string {
  return alsReiterSichtbar ? 'truncate md:hidden' : 'truncate';
}

/**
 * The lines of the app bar (ADR 0453, 0472): below the instance's mark (`LEISTEN_TRENNER`) and above
 * its foot with Knowledge and instance icon (`LEISTEN_TRENNER_OBEN`). `border-white/10` was hardly
 * visible on `gray-900` (and in the dark scheme on black) — the bar read like one more tile. One
 * step lighter than the surface of the menu column beside it, in both schemes.
 */
export const LEISTEN_TRENNER = 'border-b border-shell-kante';
export const LEISTEN_TRENNER_OBEN = 'border-t border-shell-kante';

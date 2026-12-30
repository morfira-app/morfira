/**
 * Filling elements in the page grid (ADR 0187) — pure, so that viewer, editor preview and
 * design linter read the same calculation.
 *
 * The grid has fixed rows of `rowHeight` pixels. An element with `fillY` turns the row in which
 * it **ends** into a flexible track: it takes up the space that is left in the visible area.
 * From that follows, without any measuring:
 *
 * - Elements **above** it lie in fixed rows and are subtracted.
 * - Elements **beside** it that span the end row grow along.
 * - Elements **below** it slide to the bottom edge and stay visible.
 *
 * In `scroll` mode (default) `h` stays the minimum height: if the space is not enough, the
 * page scrolls as before. In `viewport` mode ("Arbeitsfläche", workspace) the filling element may
 * shrink down to zero — including its other rows — so that the page itself does not scroll.
 *
 * The tracks **always** carry a fixed minimum (`minmax(<px>, …)`), never `auto`: otherwise the
 * browser would size the flexible track by the content, and a table with 5,000 rows would inflate its cell
 * to 120,000 pixels (spike V2). For the same reason the renderer sets `contain: size` on the cells.
 *
 * **The one exception is intended (demo finding EL7):** an element with `fitContent` is meant to grow by its
 * content — several lists one below the other on a start page, each as tall as its rows.
 * Its end row becomes `minmax(<px>, auto)`, its cell loses `contain: size` and gets an upper limit
 * instead (`inhaltsGrenzePx`): whatever goes beyond scrolls inside. Measured on the start
 * page of the electrical app: the track grows along, the limit holds a long list in check.
 */

export interface FillLayoutItem {
  x: number;
  y: number;
  w: number;
  h: number;
  fillX?: boolean;
  fillY?: boolean | number;
  /** Height by content (demo finding EL7) — only on scrolling pages, see `planGridRows`. */
  fitContent?: boolean;
  /**
   * **Height from the content alone** (ADR 0482): the element sizes its rows itself — without a
   * minimum height from `h`, on scrolling pages as on workspaces. Not stored: the
   * renderer sets it at runtime for the types from {@link HOEHE_AUS_INHALT_ELEMENT_TYPES}
   * ({@link mitHoeheAusInhalt}). Today only the page header.
   */
  hoeheAusInhalt?: boolean;
  /**
   * **At least `h`, above that by content — on every page** (ADR 0495, from look generation 2): the
   * end row becomes `minmax(<px>, auto)` as with `fitContent`, but also on workspaces and beside
   * filling elements. Not stored: the renderer sets it at runtime for the types from
   * {@link MINDESTENS_H_ELEMENT_TYPES} ({@link mitKachelHoehe}).
   */
  mindestensH?: boolean;
  /**
   * **No minimum height from `h`** for an element that grows by content (ADR 0494, A5): its rows
   * become — if no other element shares them — as tall as its content, never taller than needed. Not
   * stored: set by {@link mitInhaltshoeheAlsVorgabe} from look generation 2 for the types from
   * {@link OHNE_MINDESTHOEHE_ELEMENT_TYPES}. The cell's upper limit stays.
   */
  ohneMindesthoehe?: boolean;
}

export interface FillLayout {
  rowHeight: number;
  gap?: number;
  items: FillLayoutItem[];
  fit?: 'scroll' | 'viewport';
}

export interface GridRowPlan {
  /**
   * Whether the grid gets its own tracks. `false` means: exactly the previous grid, no shell,
   * no containment rule — existing pages do not change their behavior.
   */
  active: boolean;
  fit: 'scroll' | 'viewport';
  /** `grid-template-rows` — only set if `active`. */
  rowTemplate?: string;
  /**
   * Whether an element fills. Only then does the page need a shell with the height of the visible area;
   * a page on which only lists grow by content stays without one (otherwise the shell would stretch its
   * tracks to screen height).
   */
  fills?: boolean;
}

/**
 * At most this tall an element becomes by content (EL7), unless `h` already demands more —
 * a list with 5,000 rows should scroll inside, not blow up the page (spike V2). A good twelve
 * table rows with header and paging.
 */
export const INHALT_MAX_PX = 640;

/**
 * Element with height by content: `fitContent` on scrolling pages, `hoeheAusInhalt` on every
 * page — never filling at the same time (filling wins, as with `fitContent`).
 */
export function waechstMitInhalt(
  item: FillLayoutItem,
  fit: 'scroll' | 'viewport' | undefined
): boolean {
  if (fillWeight(item.fillY) > 0) return false;
  return (
    item.hoeheAusInhalt === true ||
    item.mindestensH === true ||
    (item.fitContent === true && fit !== 'viewport')
  );
}

/**
 * The track of a row that only a header occupies (ADR 0482): as tall as its content, **never less**.
 * A plain `auto` is not enough: the grid cell clips (`overflow: hidden`), so its automatic
 * minimum height is 0 — on a full workspace the browser then gave the header less than
 * its content, and it scrolled inside (measured on `/arch/maengel`: 47 instead of 80 px). `min-content`
 * as a lower bound keeps it whole; the fixed and filling rows below have to yield.
 */
export const KOPF_SPUR = 'minmax(min-content, auto)';

/**
 * Element whose rows are sized entirely from its content — never filling: the page header
 * (ADR 0482) and, from generation 2, the table by content without a minimum height (ADR 0494, A5).
 */
function nurInhalt(item: FillLayoutItem, fit: 'scroll' | 'viewport'): boolean {
  if (fillWeight(item.fillY) > 0) return false;
  return (
    item.hoeheAusInhalt === true || (item.ohneMindesthoehe === true && waechstMitInhalt(item, fit))
  );
}

/** Upper limit of the cell of an element by content — never below its minimum height from `h`. */
export function inhaltsGrenzePx(
  item: FillLayoutItem,
  layout: Pick<FillLayout, 'rowHeight' | 'gap'>
): number {
  const gap = layout.gap ?? 8;
  return Math.max(INHALT_MAX_PX, item.h * layout.rowHeight + (item.h - 1) * gap);
}

/**
 * Types that by content become at most **as tall as the visible area** instead of
 * {@link INHALT_MAX_PX} (ADR 0483, from look generation 2). A tab usually carries a form, and that
 * with its buttons is often taller than twelve table rows — at 640 px the tab "Tagesbericht"
 * on `/dach/baustelle` scrolled inside by 27 px while the page was already scrolling. A limit stays: a table
 * without paging in a tab should not blow up the page.
 */
export const BIS_ANZEIGE_ELEMENT_TYPES: ReadonlySet<string> = new Set(['tabs']);

/** Deduction from the visible area for {@link inhaltsGrenzeCss}: app header bar (48 px) and page margin (2 × 24 px). */
export const ANZEIGE_ABZUG_PX = 96;

/**
 * The upper limit of a cell by content as a CSS value: `inhaltsGrenzePx`, or — for types from
 * {@link BIS_ANZEIGE_ELEMENT_TYPES} — the visible area of the page, never less.
 */
export function inhaltsGrenzeCss(
  item: FillLayoutItem,
  layout: Pick<FillLayout, 'rowHeight' | 'gap'>,
  bisAnzeige = false
): string {
  const px = inhaltsGrenzePx(item, layout);
  return bisAnzeige ? `max(${px}px, calc(100dvh - ${ANZEIGE_ABZUG_PX}px))` : `${px}px`;
}

/**
 * This many grid rows stay at least for a filling element on a workspace (ADR 0494,
 * A4) — at most as many as it occupies itself. A table shows in them toolbar, header and two to
 * three rows.
 */
export const FUELL_MINDEST_ZEILEN = 3;

/**
 * The lower bound of a filling element on a workspace in pixels (A4):
 * `min(h, FUELL_MINDEST_ZEILEN)` rows including gaps.
 *
 * The workspace lets the filling element shrink "so that the page itself does not scroll".
 * But if the fixed rows alone do not fit in the visible area, shrinking cannot achieve that:
 * the page scrolled anyway, and the list fell to zero — `/elektro/auftraege` on the tablet: list
 * 40 px tall (only the gaps of its rows), form and review block below it 18 fixed rows. With the
 * lower bound the list stays usable; the page scrolls by the rest. Where there is enough space, it
 * changes nothing: the tracks are larger there anyway. `planGridRows` puts it on the upper rows
 * of the element, the rest on the end row.
 */
export function fuellMindestPx(
  item: Pick<FillLayoutItem, 'h'>,
  layout: Pick<FillLayout, 'rowHeight' | 'gap'>
): number {
  const zeilen = Math.max(1, Math.min(item.h, FUELL_MINDEST_ZEILEN));
  const gap = layout.gap ?? 8;
  return zeilen * layout.rowHeight + (zeilen - 1) * gap;
}

/** Share of a filling element: `true` = 1, a positive number = itself, otherwise 0. */
export function fillWeight(fillY: boolean | number | undefined): number {
  if (fillY === true) return 1;
  if (typeof fillY === 'number' && Number.isFinite(fillY) && fillY > 0) return Math.floor(fillY);
  return 0;
}

export function planGridRows(layout: FillLayout): GridRowPlan {
  const fit = layout.fit === 'viewport' ? 'viewport' : 'scroll';
  const fillers = layout.items.filter((i) => fillWeight(i.fillY) > 0);
  // Height by content (EL7): the end row becomes `minmax(<px>, auto)` — the list keeps its
  // minimum height from `h` and grows with its rows; the cell limits it (`inhaltsGrenzePx`).
  // On a workspace the grid divides up the height, there it does not apply.
  const inhalt = layout.items.filter((i) => waechstMitInhalt(i, fit));
  if (fillers.length === 0 && inhalt.length === 0 && fit === 'scroll')
    return { active: false, fit };

  const rows = Math.max(0, ...layout.items.map((i) => i.y + i.h));
  const px = `${layout.rowHeight}px`;

  // End row → share. If two filling elements end in the same row, the larger share counts:
  // the track is one, it can only grow once.
  const stretch = new Map<number, number>();
  // Rows that a filling element spans — shrinkable only in `viewport` mode.
  const spanned = new Set<number>();
  for (const item of fillers) {
    const end = item.y + item.h - 1;
    stretch.set(end, Math.max(stretch.get(end) ?? 0, fillWeight(item.fillY)));
    for (let r = item.y; r < end; r++) spanned.add(r);
  }

  // Tiles (ADR 0495) grow beyond `h` only up to their content: `max-content` instead of `auto`, because an
  // `auto` track is stretched by the browser in a grid of fixed height without an `fr` track to the whole free space
  // (`align-content: normal` stretches `auto` tracks) — on a workspace without a filling element
  // the tile row would grow to the bottom edge.
  const nurKachel = (i: FillLayoutItem) =>
    i.mindestensH === true &&
    i.hoeheAusInhalt !== true &&
    !(i.fitContent === true && fit !== 'viewport');
  const inhaltsEnde = new Set(inhalt.filter((i) => !nurKachel(i)).map((i) => i.y + i.h - 1));
  const kachelEnde = new Set(inhalt.filter(nurKachel).map((i) => i.y + i.h - 1));

  // Rows that **only** elements with height from the content alone span (the page header, ADR
  // 0482) become {@link KOPF_SPUR}: without a minimum height from `h` — a header of title and purpose is a good
  // 50 px tall, a grid row 60, two 128; the difference stood as a hole below the header. If
  // another element shares the row, its height still applies as a lower bound (`minmax(<px>, auto)`
  // via `inhaltsEnde`), the header may only exceed it.
  const nurInhaltsZeilen = new Set<number>();
  for (let r = 0; r < rows; r++) {
    const darin = layout.items.filter((i) => i.y <= r && r < i.y + i.h);
    if (darin.length > 0 && darin.every((i) => nurInhalt(i, fit))) nurInhaltsZeilen.add(r);
  }

  // Lower bound of a filling element on a workspace (A4): `fuellMindestPx`. Carried by
  // its **upper** rows (each up to the grid height), the end row carries the rest. The browser fills
  // the upper rows first and evenly, the flexible end row gets what is left — a
  // lower bound there would also apply when the element is long since big enough, and would take height from neighbors in the
  // upper rows (`/elektro-v1/auftraege` on the desktop). So it applies only if the element
  // would otherwise become smaller than the lower bound.
  const zeilenMinimum = new Map<number, number>();
  if (fit === 'viewport') {
    const gap = layout.gap ?? 8;
    const setze = (r: number, px: number) =>
      zeilenMinimum.set(r, Math.max(zeilenMinimum.get(r) ?? 0, Math.ceil(px * 100) / 100));
    for (const item of fillers) {
      const innen = Math.max(0, fuellMindestPx(item, layout) - (item.h - 1) * gap);
      const obere = item.h - 1;
      const jeObere = obere > 0 ? Math.min(layout.rowHeight, innen / obere) : 0;
      for (let r = item.y; r < item.y + obere; r++) setze(r, jeObere);
      setze(item.y + obere, Math.max(0, innen - obere * jeObere));
    }
  }

  const tracks: string[] = [];
  for (let r = 0; r < rows; r++) {
    const weight = stretch.get(r);
    if (nurInhaltsZeilen.has(r)) {
      tracks.push(KOPF_SPUR);
    } else if (weight === undefined && inhaltsEnde.has(r)) {
      tracks.push(`minmax(${px}, auto)`);
    } else if (weight === undefined && kachelEnde.has(r)) {
      tracks.push(`minmax(${px}, max-content)`);
    } else if (weight !== undefined) {
      tracks.push(
        fit === 'viewport'
          ? `minmax(${zeilenMinimum.get(r) ?? 0}px, ${weight}fr)`
          : `minmax(${px}, ${weight}fr)`
      );
    } else if (fit === 'viewport' && spanned.has(r)) {
      tracks.push(`minmax(${zeilenMinimum.get(r) ?? 0}px, ${px})`);
    } else {
      tracks.push(px);
    }
  }
  return {
    active: true,
    fit,
    rowTemplate: tracks.join(' '),
    ...(fillers.length > 0 || fit === 'viewport' ? { fills: true } : {}),
  };
}

/** `grid-column` of an element — with `fillX` up to the last grid line, however wide the grid is. */
export function gridColumnOf(item: Pick<FillLayoutItem, 'x' | 'w' | 'fillX'>): string {
  return item.fillX ? `${item.x + 1} / -1` : `${item.x + 1} / span ${item.w}`;
}

/**
 * Element types that from look generation 2 grow by their rows (ADR 0476). A new list type
 * registers itself here — viewer and editor read the same set (model `OVERLAY_ELEMENT_TYPES`).
 *
 * `tabs` (ADR 0483): the tab is as tall as its **shown** content — the others are not
 * rendered and have no height. Minimum height stays `h`, the upper limit the same as for the list;
 * a short tab after a long one lets the card shrink to the minimum height (measured, see
 * ADR 0483).
 *
 * `metric-group` (ADR 0484): from generation 2 the row wraps by the width of the element (4 → 2);
 * two rows of tiles need more height than the one for which the grid cell was drawn.
 *
 * `record-form` (ADR 0485): a form on a scrolling page no longer scrolls within itself while
 * the page scrolls — it grows with its fields, without an upper limit, and its save bar sticks to the
 * bottom edge of the screen ({@link OHNE_SCROLLKANTE_ELEMENT_TYPES}).
 */
export const NACH_INHALT_ELEMENT_TYPES: ReadonlySet<string> = new Set([
  'table',
  'tabs',
  'metric-group',
  'record-form',
]);

/**
 * Types whose grid cell from look generation 2 forms **no scroll edge of its own** (ADR 0485): the
 * cell keeps clipping, but with `overflow: clip` instead of `hidden`. A `hidden` cell is for
 * `position: sticky` a scroll container that never scrolls — the form's save bar then stuck
 * to it instead of the bottom edge of the screen. With `clip` it looks for the nearest real scroller
 * (the page) and stays visible as long as the form is in view.
 *
 * If such a cell grows by content, it carries **no upper limit** ({@link inhaltsGrenzePx}): the
 * limit is there for lists with thousands of rows; a form has a finite number of fields, and any limit
 * would again mean "scroll inside while the page scrolls" (measured: `/dach/auftraege` with 17 fields
 * 827 px of content in 804 px).
 */
export const OHNE_SCROLLKANTE_ELEMENT_TYPES: ReadonlySet<string> = new Set(['record-form']);

/**
 * **Height by content as the default** (ADR 0476, from look generation 2): on a page that scrolls
 * and on which nothing fills, every element of a type from {@link NACH_INHALT_ELEMENT_TYPES} grows with
 * its rows, as if it carried `fitContent`. A fixed grid height would otherwise hide rows in the inner
 * scroll area, and the page would look complete (spike V1, G8: three of twelve projects invisible).
 *
 * Consistent with ADR 0187 and 0403, because it applies only where neither of the two other
 * intentions applies: not on a workspace (`fit: viewport` divides up the height), not on a
 * page with a filling element (whose `fr` track would no longer be "the rest" beside a cell sized
 * by content), and never on an element that fills itself. **Overridable on the element:**
 * `fitContent: false` explicitly means "fixed height" — only a missing key takes the default.
 *
 * Returns the layout unchanged (the same reference) if there is nothing to do.
 */
export function mitInhaltshoeheAlsVorgabe<
  L extends Pick<FillLayout, 'fit'> & { items: FillLayoutItem[] },
>(layout: L, typVon: (item: L['items'][number]) => string | undefined): L {
  if (!seiteWaechstNachInhalt(layout)) return layout;
  let geaendert = false;
  const items = layout.items.map((item) => {
    const typ = typVon(item);
    if (!nimmtInhaltshoehe(item, typ)) return item;
    geaendert = true;
    return {
      ...item,
      fitContent: true,
      ...(typ !== undefined && OHNE_MINDESTHOEHE_ELEMENT_TYPES.has(typ)
        ? { ohneMindesthoehe: true }
        : {}),
    };
  });
  return geaendert ? ({ ...layout, items } as L) : layout;
}

/**
 * Types that with the default "by content" (from generation 2) keep **no minimum height** from their
 * grid rows (ADR 0494, A5). A short table without a paging bar ended with its card
 * after three rows, but its grid cell only at `h` — below it stood an empty strip down to the
 * next element (`/dach/cockpit`: 180 px below "Jetzt abrechnen"). If another element shares the
 * rows, its height remains the lower bound. Only with the default: an explicit `fitContent`
 * (EL7) keeps `h` as the minimum height, as it was built.
 *
 * `record-form` since ADR 0636: the same strip, inside the card — a form beside a list in the same
 * 13–14 rows ended its fields 70–120 px above the bottom of its card (demo apps, `/dach/rechnungen`,
 * `/arch/projekte`). Its grid height is an estimate of its fields made when it was laid out; the
 * fields are the measure. Sharing rows, the taller of the two still sets the height of both.
 */
export const OHNE_MINDESTHOEHE_ELEMENT_TYPES: ReadonlySet<string> = new Set([
  'table',
  'record-form',
]);

/** Whether the page allows the default at all: scrolling and without a filling element. */
export function seiteWaechstNachInhalt(
  layout: Pick<FillLayout, 'fit'> & { items: readonly FillLayoutItem[] }
): boolean {
  return layout.fit !== 'viewport' && !layout.items.some((i) => fillWeight(i.fillY) > 0);
}

/**
 * Element types whose height **always** comes from the content — in every look generation, on every
 * page (ADR 0482). The page header is title, purpose and buttons; measured in grid rows it left
 * either a hole below it or cut off the purpose. A new type registers itself here.
 */
export const HOEHE_AUS_INHALT_ELEMENT_TYPES: ReadonlySet<string> = new Set(['page-header']);

/**
 * Marks the places of the types from {@link HOEHE_AUS_INHALT_ELEMENT_TYPES} with `hoeheAusInhalt`
 * (ADR 0482) — at runtime, not stored. `auch` adds further places (from look generation 2
 * the text header in first place). A filling element stays filling. Returns the layout unchanged
 * (the same reference) if there is nothing to do: pages without a header keep exactly their grid.
 */
export function mitHoeheAusInhalt<L extends { items: FillLayoutItem[] }>(
  layout: L,
  typVon: (item: L['items'][number]) => string | undefined,
  auch: (item: L['items'][number]) => boolean = () => false
): L {
  let geaendert = false;
  const items = layout.items.map((item) => {
    const typ = typVon(item);
    const vomTyp = typ !== undefined && HOEHE_AUS_INHALT_ELEMENT_TYPES.has(typ);
    if (!vomTyp && !auch(item)) return item;
    if (fillWeight(item.fillY) > 0 || item.hoeheAusInhalt === true) return item;
    geaendert = true;
    return { ...item, hoeheAusInhalt: true };
  });
  return geaendert ? ({ ...layout, items } as L) : layout;
}

/** Whether an element takes the default — list type, without its own statement about height. */
export function nimmtInhaltshoehe(item: FillLayoutItem, typ: string | undefined): boolean {
  return (
    item.fitContent === undefined &&
    fillWeight(item.fillY) === 0 &&
    typ !== undefined &&
    NACH_INHALT_ELEMENT_TYPES.has(typ)
  );
}

/**
 * Element types that from look generation 2 have **at least** their grid height `h` and grow beyond
 * it with their content — on **every** page (ADR 0495).
 *
 * The tile stood in a grid cell of fixed height (usually two rows = 128 px). Its content is in
 * "sachlich" a good 125 px tall (header line with icon 32, number 26 px, subline, 2 × 16 px gap), in
 * "weich" with 20 px gap and a 30 px number a good 137 px — the subline was cut off; AP 2.4 evaded
 * with 16 px gap top/bottom. On the tablet and with long sublines it also hits "sachlich".
 *
 * **Why not only on scrolling pages** (like `fitContent`/{@link NACH_INHALT_ELEMENT_TYPES}): the
 * tile row almost always stands above a filling list (start page, workspace). There the grid divides
 * the rest by `fr` — and an element that grows by 10 px beyond `h` takes exactly those
 * 10 px from the filling one, no more: a tile has a finite amount of content (unlike a list with 5,000 rows,
 * against which `fitContent` protects on filling pages). The lower bound `h` stays — where the content
 * fits, nothing changes. Whoever wants the fixed height sets `fitContent: false` on the layout entry.
 *
 * `button` since ADR 0637: size `xl` is at least 64 px tall, a grid row 60 — the cell cut off its lower
 * edge. A label that wraps on the tablet needs more, too.
 */
export const MINDESTENS_H_ELEMENT_TYPES: ReadonlySet<string> = new Set([
  'kpi',
  'metric-group',
  'button',
]);

/**
 * Marks the places of the types from {@link MINDESTENS_H_ELEMENT_TYPES} with `mindestensH` (ADR 0495) —
 * at runtime, only from look generation 2 (the caller decides). A filling element, one with
 * height from the content and one with an explicitly fixed height (`fitContent: false`) stay as they
 * are. Returns the layout unchanged (the same reference) if there is nothing to do.
 */
export function mitKachelHoehe<L extends { items: FillLayoutItem[] }>(
  layout: L,
  typVon: (item: L['items'][number]) => string | undefined
): L {
  let geaendert = false;
  const items = layout.items.map((item) => {
    const typ = typVon(item);
    if (typ === undefined || !MINDESTENS_H_ELEMENT_TYPES.has(typ)) return item;
    if (fillWeight(item.fillY) > 0 || item.fitContent === false) return item;
    if (item.hoeheAusInhalt === true || item.mindestensH === true) return item;
    geaendert = true;
    return { ...item, mindestensH: true };
  });
  return geaendert ? ({ ...layout, items } as L) : layout;
}

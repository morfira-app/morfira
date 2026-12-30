/**
 * Semantic page-layout composer (ADR 0016). Pure and
 * unit-tested: the agent describes a page as ordered SECTIONS (header, KPI row, filter bar,
 * main+side split, centered form, full-width stack) and this module turns them into concrete
 * grid-v3 layouts for ALL THREE breakpoints at once. The agent never emits coordinates — the
 * layout grammar lives here as code over the size registry in layout-defaults.ts, so every
 * agent-built page follows the same design system and is responsive by construction.
 */
import {
  GRID_COLS,
  defaultSlotSize,
  clampToConstraints,
  sizeConstraints,
  fitsSideColumn,
} from './layout-defaults.js';

export const SECTION_KINDS = [
  'page-header',
  'kpi-row',
  'filter-bar',
  'split',
  'main',
  'side',
  'form',
  'full',
  'lists',
] as const;
export type SectionKind = (typeof SECTION_KINDS)[number];

export function isSectionKind(value: unknown): value is SectionKind {
  return typeof value === 'string' && (SECTION_KINDS as readonly string[]).includes(value);
}

export interface SectionElement {
  elementId: number;
  elementType: string;
  /**
   * Minimum height in grid rows if the content needs more than the type's default — a tab
   * with nine fields does not fit into the six rows of a tab (page “Bücher” (books), 2026-10-30).
   */
  minH?: number;
  /**
   * Height from the content that **replaces** the type's default — also downward. For forms whose
   * field count is known (EL7): the default of 7 rows left an empty area under three fields.
   */
  hoehe?: number;
}

/**
 * Minimum height of a list in the section `lists` (EL7): header, two rows and paging. The content
 * gives it more (`fitContent`) — an empty list stays small, a full one grows up to the upper limit.
 */
const LISTE_MIN_H = 3;

/** Height of an element: from the content where known; otherwise the default, at least the need. */
function slotHoehe(el: SectionElement): number {
  if (el.hoehe !== undefined) return el.hoehe;
  return Math.max(defaultSlotSize(el.elementType).h, el.minH ?? 0);
}

export interface PageSection {
  kind: SectionKind;
  elements: SectionElement[];
  /**
   * The elements of this section fill the available space downward (ADR 0187) — on all
   * three breakpoints. Their height from the size register becomes the minimum height.
   */
  fill?: boolean;
}

export interface LayoutItem {
  elementId: number;
  x: number;
  y: number;
  w: number;
  h: number;
  fillY?: true;
  /** Height by content (EL7) — from the section `lists`. */
  fitContent?: true;
}

export interface GridLayout {
  version: 3;
  gridCols: number;
  rowHeight: number;
  gap: number;
  items: LayoutItem[];
  /** `viewport` = work surface (ADR 0187); missing = the page grows with its content. */
  fit?: 'viewport';
}

export interface ComposeOptions {
  /**
   * `viewport` = work surface: the page does not scroll, filling elements shrink (ADR 0187).
   * This is set only for desktop and tablet — on the phone the page stays a scroll
   * you scroll, otherwise the work surface would squeeze every element to a handful of pixels.
   */
  fit?: 'scroll' | 'viewport';
}

export interface ComposedLayouts {
  default: GridLayout;
  tablet: GridLayout;
  mobile: GridLayout;
}

type Breakpoint = 'default' | 'tablet' | 'mobile';

function gridLayout(items: LayoutItem[]): GridLayout {
  return { version: 3, gridCols: GRID_COLS, rowHeight: 60, gap: 8, items };
}

/**
 * Types that take a whole row in the section `kpi-row`: they are themselves a row of tiles
 * (`metric-group`, ADR 0484/0491).
 */
export const GANZE_KACHELREIHE: ReadonlySet<string> = new Set(['metric-group']);

/** Tile width for a KPI row: 1 tile reads as a card, 2–3 share the row, 4+ pack in rows of 4. */
function kpiTileWidth(count: number, breakpoint: Breakpoint): number {
  if (breakpoint === 'mobile') return GRID_COLS;
  if (breakpoint === 'tablet') return 6;
  if (count === 1) return 4;
  if (count === 2) return 6;
  if (count === 3) return 4;
  return 3;
}

/** Pack equally sized tiles left to right, wrapping into new rows of uniform height. */
function packTiles(
  elements: SectionElement[],
  y: number,
  tileW: number,
  tileH: number
): { items: LayoutItem[]; nextY: number } {
  const items: LayoutItem[] = [];
  let x = 0;
  let rowY = y;
  for (const el of elements) {
    if (x + tileW > GRID_COLS) {
      x = 0;
      rowY += tileH;
    }
    items.push({ elementId: el.elementId, x, y: rowY, w: tileW, h: tileH });
    x += tileW;
  }
  return { items, nextY: elements.length > 0 ? rowY + tileH : y };
}

/** Forms: a readable centered column of their own — but as wide as the rest in a full-width stack. */
const FORMULAR_TYPEN: ReadonlySet<string> = new Set(['record-form', 'form']);

/**
 * Does a full-width list, board or tab card stand on the page beside this form section? Then a form of
 * 10 of 12 columns on the tablet looks like a mistake below it (ADR 0637): one run tried four layouts
 * against that bound, in vain.
 */
function stehtBeiVollerBreite(sections: PageSection[], formular: PageSection): boolean {
  return sections.some(
    (s) =>
      s !== formular &&
      (s.kind === 'full' || s.kind === 'lists' || s.kind === 'main') &&
      s.elements.some(
        (e) => e.elementType === 'tabs' || sizeConstraints(e.elementType).minW >= BREITE_LISTE_AB
      )
  );
}

/** From this minimum width on a type counts as a full-width list (table, board, calendar …). */
const BREITE_LISTE_AB = 8;

/**
 * Stack elements vertically in a column, each with its type-default height (clamped). With
 * `clampWidth` (desktop/tablet), an element narrower by constraint (a KPI's maxW) keeps its
 * bounded width left-aligned in the column; the mobile stack ignores maxW — full width IS the
 * responsive behavior there. A form in a stack over the whole page takes the whole width (ADR 0637):
 * `full` says so, and left-aligned at 10 of 12 columns it lined up with nothing.
 */
function stackColumn(
  elements: SectionElement[],
  x: number,
  y: number,
  w: number,
  clampWidth = true
): { items: LayoutItem[]; nextY: number } {
  const items: LayoutItem[] = [];
  let cursor = y;
  for (const el of elements) {
    const size = clampToConstraints(el.elementType, w, slotHoehe(el));
    const volleBreite = w === GRID_COLS && FORMULAR_TYPEN.has(el.elementType);
    const itemW = clampWidth && !volleBreite ? Math.min(w, size.w) : w;
    items.push({ elementId: el.elementId, x, y: cursor, w: itemW, h: size.h });
    cursor += size.h;
  }
  return { items, nextY: cursor };
}

/**
 * The two columns of a split begin in **one** row; the design linter reads elements
 * with the same top edge as a row and flags different heights (`designUnevenRow`) — the
 * self-repair turned that into an order to the assistant. So every pair that begins at the same height in
 * both columns is brought to the larger height and the rest of the
 * shorter column is pushed down. Not only the first pair: list + board on the left next to form + chat
 * on the right met **again** on one edge after the first row was equalized (demo finding A9).
 */
function alignRows(
  a: { items: LayoutItem[]; nextY: number },
  b: { items: LayoutItem[]; nextY: number }
): void {
  // Every equalization pushes only downward, and each column has finitely many elements — the
  // loop ends at the latest when every pair has been equalized once.
  for (let runde = 0; runde <= a.items.length + b.items.length; runde++) {
    let geaendert = false;
    for (const ia of a.items.keys()) {
      const ib = b.items.findIndex((it) => it.y === a.items[ia]!.y);
      if (ib < 0 || a.items[ia]!.h === b.items[ib]!.h) continue;
      const h = Math.max(a.items[ia]!.h, b.items[ib]!.h);
      for (const [col, i] of [
        [a, ia],
        [b, ib],
      ] as const) {
        const delta = h - col.items[i]!.h;
        if (delta === 0) continue;
        col.items[i]!.h = h;
        for (const it of col.items.slice(i + 1)) it.y += delta;
        col.nextY += delta;
      }
      geaendert = true;
      break;
    }
    if (!geaendert) return;
  }
}

function composeBreakpoint(sections: PageSection[], breakpoint: Breakpoint): GridLayout {
  const items: LayoutItem[] = [];
  let y = 0;

  for (let i = 0; i < sections.length; i++) {
    const section = sections[i]!;
    const els = section.elements;
    if (els.length === 0) continue;

    // Mobile: every section degrades to a full-width stack in section order.
    if (breakpoint === 'mobile') {
      const quelle =
        section.kind === 'lists' ? els.map((el) => ({ ...el, hoehe: LISTE_MIN_H })) : els;
      const stacked = stackColumn(quelle, 0, y, GRID_COLS, false);
      items.push(...stacked.items);
      y = stacked.nextY;
      continue;
    }

    switch (section.kind) {
      case 'page-header':
      case 'full': {
        const stacked = stackColumn(els, 0, y, GRID_COLS);
        items.push(...stacked.items);
        y = stacked.nextY;
        break;
      }
      case 'lists': {
        // Several lists one below the other, each at content height (EL7): small as minimum height, the
        // growing is taken over by the grid (`fitContent`, set in `composePageLayout`).
        const stacked = stackColumn(
          els.map((el) => ({ ...el, hoehe: LISTE_MIN_H })),
          0,
          y,
          GRID_COLS,
          false
        );
        items.push(...stacked.items);
        y = stacked.nextY;
        break;
      }
      case 'kpi-row': {
        // A metrics group is itself a row of tiles (ADR 0484: it wraps according to its width)
        // and takes the full row — until ADR 0491 it got 4 of 12 columns like a single tile,
        // and the help had to fall back to the section `full`. Single tiles before and after
        // pack as before; without a group nothing changes.
        let lauf: SectionElement[] = [];
        const kachelnPacken = () => {
          if (lauf.length === 0) return;
          const tileW = kpiTileWidth(lauf.length, breakpoint);
          // Uniform row height = the tallest tile's default — mixed heights read as accidental.
          const tileH = Math.max(
            ...lauf.map((el) => clampToConstraints(el.elementType, tileW, slotHoehe(el)).h)
          );
          const packed = packTiles(lauf, y, tileW, tileH);
          items.push(...packed.items);
          y = packed.nextY;
          lauf = [];
        };
        for (const el of els) {
          if (!GANZE_KACHELREIHE.has(el.elementType)) {
            lauf.push(el);
            continue;
          }
          kachelnPacken();
          const h = clampToConstraints(el.elementType, GRID_COLS, slotHoehe(el)).h;
          items.push({ elementId: el.elementId, x: 0, y, w: GRID_COLS, h });
          y += h;
        }
        kachelnPacken();
        break;
      }
      case 'filter-bar': {
        // One compact input row (wraps when full): every input a third of the page. One width for
        // all — before, a dropdown got 3 and the search 4 columns, and with list (8) and
        // header (12) “liste-detail” had four widths: the design linter flagged that (D13).
        const rowH = 2;
        let x = 0;
        let rowY = y;
        for (const el of els) {
          const w = breakpoint === 'tablet' ? 6 : clampToConstraints(el.elementType, 4, rowH).w;
          if (x + w > GRID_COLS) {
            x = 0;
            rowY += rowH;
          }
          items.push({ elementId: el.elementId, x, y: rowY, w, h: rowH });
          x += w;
        }
        y = rowY + rowH;
        break;
      }
      case 'split': {
        // Equal columns side by side (chart pairs and the like); an element whose minimum
        // width exceeds its column (a table) drops below the split as a full-width row.
        const colW =
          breakpoint === 'tablet' || els.length === 2 ? 6 : els.length === 1 ? GRID_COLS : 4;
        const fit = els.filter((el) => clampToConstraints(el.elementType, colW, 1).w <= colW);
        const overflow = els.filter((el) => !fit.includes(el));
        if (fit.length > 0) {
          const rowH = Math.max(
            ...fit.map((el) => clampToConstraints(el.elementType, colW, slotHoehe(el)).h)
          );
          const packed = packTiles(fit, y, colW, rowH);
          items.push(...packed.items);
          y = packed.nextY;
        }
        if (overflow.length > 0) {
          const below = stackColumn(overflow, 0, y, GRID_COLS);
          items.push(...below.items);
          y = below.nextY;
        }
        break;
      }
      case 'main': {
        const next = sections[i + 1];
        const side = next && next.kind === 'side' && next.elements.length > 0 ? next : null;
        if (side && breakpoint === 'default') {
          // 8+4 split: primary content left, detail column right; the split never squeezes a
          // data-heavy element below its minimum width — such elements drop below the split.
          // A form belongs in the detail column (`sideMinW`, finding D13) — before, with
          // minW 6 it dropped below the list and ended up at x 0, w 10.
          const sideFit = side.elements.filter((el) => fitsSideColumn(el.elementType, 4));
          const sideOverflow = side.elements.filter((el) => !sideFit.includes(el));
          const main = stackColumn(els, 0, y, 8);
          const sideCol = stackColumn(sideFit, 8, y, 4);
          alignRows(main, sideCol);
          y = Math.max(main.nextY, sideCol.nextY);
          // A filling column extends to the end of the split: filling stretches the row in which the
          // element ends (ADR 0187). If it ended above the rest of the other column, that column's
          // fixed rows would lie below it and take the space away from filling (`designFillCrowded`).
          for (const [col, fuellt] of [
            [main, section.fill],
            [sideCol, side.fill],
          ] as const) {
            const letztes = col.items.at(-1);
            if (fuellt && letztes) letztes.h = y - letztes.y;
          }
          items.push(...main.items, ...sideCol.items);
          if (sideOverflow.length > 0) {
            const below = stackColumn(sideOverflow, 0, y, GRID_COLS);
            items.push(...below.items);
            y = below.nextY;
          }
          i++; // the side section is consumed by the split
        } else if (side) {
          // Tablet: the split stacks — main first, side below, both full width.
          const main = stackColumn(els, 0, y, GRID_COLS);
          const sideStack = stackColumn(side.elements, 0, main.nextY, GRID_COLS);
          items.push(...main.items, ...sideStack.items);
          y = sideStack.nextY;
          i++;
        } else {
          const stacked = stackColumn(els, 0, y, GRID_COLS);
          items.push(...stacked.items);
          y = stacked.nextY;
        }
        break;
      }
      case 'side': {
        // An orphan side (no preceding main consumed it) degrades to a full-width stack —
        // a lone right column with an empty left half reads as broken.
        const stacked = stackColumn(els, 0, y, GRID_COLS);
        items.push(...stacked.items);
        y = stacked.nextY;
        break;
      }
      case 'form': {
        // Centered readable column; width from the type's constraints (6–10 columns). On the tablet
        // below a full-width list the whole width (ADR 0637).
        const ganzeBreite = breakpoint === 'tablet' && stehtBeiVollerBreite(sections, section);
        for (const el of els) {
          const size = clampToConstraints(
            el.elementType,
            breakpoint === 'tablet' ? 10 : defaultSlotSize(el.elementType).w,
            slotHoehe(el)
          );
          const w = ganzeBreite ? GRID_COLS : size.w;
          const x = Math.floor((GRID_COLS - w) / 2);
          items.push({ elementId: el.elementId, x, y, w, h: size.h });
          y += size.h;
        }
        break;
      }
    }
  }

  return gridLayout(items);
}

/** An element that the desktop split could not place side by side, and why. */
export interface MovedBelow {
  elementId: number;
  elementType: string;
  /** The width it needs at least. */
  minW: number;
  /** The width the column had. */
  columnW: number;
}

/**
 * Which elements the desktop split puts **below** the split because the column is too narrow (pure).
 * `layout_page` names them in its response: in finding D13 the assistant tried `fit`/`fill` variants
 * for five runs because nothing said that the width was the reason.
 */
export function movedBelowSplit(sections: PageSection[]): MovedBelow[] {
  const out: MovedBelow[] = [];
  const minW = (type: string) => clampToConstraints(type, 1, 1).w;
  for (let i = 0; i < sections.length; i++) {
    const s = sections[i]!;
    if (s.kind === 'main' && sections[i + 1]?.kind === 'side') {
      for (const el of sections[i + 1]!.elements) {
        if (!fitsSideColumn(el.elementType, 4)) {
          out.push({ ...el, minW: minW(el.elementType), columnW: 4 });
        }
      }
      i++;
    } else if (s.kind === 'split') {
      const colW = s.elements.length === 2 ? 6 : s.elements.length === 1 ? GRID_COLS : 4;
      for (const el of s.elements) {
        if (clampToConstraints(el.elementType, colW, 1).w > colW) {
          out.push({ ...el, minW: minW(el.elementType), columnW: colW });
        }
      }
    }
  }
  return out;
}

/**
 * Element types that always belong in the header section (ADR 0482): the page header is at the top,
 * where it stands on the page and however the assistant sorts it in. Pure, so that `layout_page`
 * can name what it moved.
 */
export const KOPF_ELEMENT_TYPES: ReadonlySet<string> = new Set(['page-header']);

/**
 * The page header to the front (ADR 0482): every element from {@link KOPF_ELEMENT_TYPES} goes into
 * the first section `page-header` — at its start, before a text header. If there is none, one is created
 * at the very top. If the header stood elsewhere (in `full`, among the forgotten elements that
 * `layout_page` appends at the bottom, or behind another section), it would otherwise be a header in the middle of
 * the page — and the shell would additionally set the page title above it. Empty sections stay
 * (they do not count when assembling). Idempotent.
 */
export function kopfNachVorn(sections: PageSection[]): {
  sections: PageSection[];
  verschoben: number[];
} {
  const koepfe = sections.flatMap((s) =>
    s.elements.filter((el) => KOPF_ELEMENT_TYPES.has(el.elementType))
  );
  if (koepfe.length === 0) return { sections, verschoben: [] };
  const ersterKopf = sections.findIndex((s) => s.kind === 'page-header');
  // Already correct: the header section is at the front (only empty sections before it), and it begins with
  // exactly the page headers — then everything stays as it is.
  const vorn =
    ersterKopf >= 0 && sections.slice(0, ersterKopf).every((s) => s.elements.length === 0);
  const kopfAbschnitt = ersterKopf >= 0 ? sections[ersterKopf]! : null;
  if (
    vorn &&
    kopfAbschnitt &&
    kopfAbschnitt.elements
      .slice(0, koepfe.length)
      .every((el) => KOPF_ELEMENT_TYPES.has(el.elementType))
  ) {
    return { sections, verschoben: [] };
  }
  const ohne = sections.map((s) => ({
    ...s,
    elements: s.elements.filter((el) => !KOPF_ELEMENT_TYPES.has(el.elementType)),
  }));
  const verschoben = koepfe
    .filter((k) => {
      const da = kopfAbschnitt?.elements.indexOf(k) ?? -1;
      return !(vorn && da >= 0 && da < koepfe.length);
    })
    .map((k) => k.elementId);
  if (ersterKopf >= 0 && vorn) {
    const neu = [...ohne];
    neu[ersterKopf] = {
      ...ohne[ersterKopf]!,
      elements: [...koepfe, ...ohne[ersterKopf]!.elements],
    };
    return { sections: neu, verschoben };
  }
  // No header section at the front: an existing one (further down) moves up with its content —
  // a text header belongs to the page header —, otherwise a new one is created.
  const rest = ersterKopf >= 0 ? ohne.filter((_, i) => i !== ersterKopf) : ohne;
  const kopf: PageSection = {
    kind: 'page-header',
    elements: [...koepfe, ...(ersterKopf >= 0 ? ohne[ersterKopf]!.elements : [])],
  };
  return { sections: [kopf, ...rest], verschoben };
}

/**
 * Turn a semantic section list into grid layouts for all three breakpoints. Deterministic and
 * total: every element appears exactly once per breakpoint, items never overlap (row-cursor
 * construction), and unknown element types fall back to their registry defaults.
 */
export function composePageLayout(
  eingang: PageSection[],
  options: ComposeOptions = {}
): ComposedLayouts {
  // The page header is at the top, no matter in which section it came (ADR 0482).
  const sections = kopfNachVorn(eingang).sections;
  // Filling is an intention per element, not a coordinate: it hangs on the finished calculated layout,
  // so that no rule of the grammar (split, wrap, mobile stack) needs to know about it.
  const filling = new Set(
    sections.filter((s) => s.fill).flatMap((s) => s.elements.map((e) => e.elementId))
  );
  const nachInhalt = new Set(
    sections.filter((s) => s.kind === 'lists').flatMap((s) => s.elements.map((e) => e.elementId))
  );
  const finish = (layout: GridLayout, viewport: boolean): GridLayout => ({
    ...layout,
    items: layout.items.map((i) =>
      filling.has(i.elementId)
        ? { ...i, fillY: true }
        : nachInhalt.has(i.elementId)
          ? { ...i, fitContent: true }
          : i
    ),
    ...(viewport && options.fit === 'viewport' ? { fit: 'viewport' as const } : {}),
  });
  return {
    default: finish(composeBreakpoint(sections, 'default'), true),
    tablet: finish(composeBreakpoint(sections, 'tablet'), true),
    mobile: finish(composeBreakpoint(sections, 'mobile'), false),
  };
}

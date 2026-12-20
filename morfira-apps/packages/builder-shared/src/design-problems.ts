import type { BuilderProblem } from './builder-problems.js';
import { checkAppearanceContrast, optikGeneration, type Appearance } from './appearance.js';
import {
  fillWeight,
  HOEHE_AUS_INHALT_ELEMENT_TYPES,
  inhaltsGrenzePx,
  mitInhaltshoeheAlsVorgabe,
  waechstMitInhalt,
} from './layout-fill.js';
import { containerZeilenbedarf } from './container-hoehe.js';
import { fachKennungen } from './container-kinder.js';
import { FACH_SPALTEN, slotSpanVon } from './fach-raster.js';
import { seitenKopf, seitenTitel, type SeitenTitelMeta } from './seiten-kopf.js';

/**
 * Deterministic design linter (ADR 0089): pure
 * rules over the serialized layout — no LLM, no questions of taste, only patterns that are wrong
 * on every page. Three places it is shown, one source: the “Problems” panel of the
 * page editor, the self-repair of the builder agent (`findBuildIssues`) and `check_app`.
 *
 * All findings are **warnings** (advisory): they describe effect (“half row stays
 * empty”), not rule compliance — fixed via `layout_page`/rebuilding, never enforced.
 */

/** Types that need the full width — in sync with `sizeConstraints` (minW 8) in
 *  `services/ai/layout-defaults.ts`. */
const WIDE_TYPES = new Set(['table', 'spreadsheet', 'pivot-table', 'kanban', 'calendar']);

/**
 * A table as cards (ADR 0392) has no columns that get cut off: in a narrow column the cards
 * stand one below the other — exactly as they belong next to a form.
 */
function breitBenoetigt(el: DesignElement): boolean {
  if (!WIDE_TYPES.has(el.type)) return false;
  const options = (el.config as { options?: { cards?: unknown } } | undefined)?.options;
  return !(el.type === 'table' && options?.cards === true);
}

/** Quarter-tile types of the KPI row — in sync with the metric slots in `layout-defaults.ts`. */
const METRIC_TYPES = new Set(['kpi', 'status', 'progress', 'sparkline', 'computed']);

/** Inputs of fixed height — the fields that belong side by side in a wide compartment (ADR 0370). */
const FELD_TYPES = new Set(['input', 'number-input', 'dropdown', 'datepicker', 'multiselect']);

/**
 * Elements whose width is their content, not a column: a search field, a button, a key-figure tile.
 * Alone on the left of the row they are placed correctly, and the rule “orphaned half-width” does not
 * apply to them (demo finding A9). Otherwise the linter would nag every filter row with one field, and
 * `layout_page` produced exactly that.
 */
const INHALTSBREITE_TYPES = new Set([
  ...FELD_TYPES,
  ...METRIC_TYPES,
  'search',
  'date-range',
  'toggle',
  'button',
  'link',
  'workflow-trigger',
]);

/** From this many columns of page width a compartment is “wide”: a full-width field becomes long there. */
const BREITES_FACH = 8;

/** From this many columns a full-width button looks like a bar, not like a button. */
const BREITER_KNOPF = 6;

export interface DesignElement {
  id: number;
  type: string;
  ref?: string | null;
  /** For the height estimate of tabs (children, label, help text) — optional. */
  config?: unknown;
}

export interface DesignLayoutItem {
  elementId: number;
  x: number;
  y: number;
  w: number;
  h: number;
  /** Fills the available space downward (ADR 0187). */
  fillY?: boolean | number;
  /** Height by content (ADR 0403/0476) — `false` explicitly means “fixed height”. */
  fitContent?: boolean;
}

/**
 * What the linter may know beyond the layout (ADR 0486) — both optional. Without a value it calculates
 * as before (generation 1), so that `layout_page`, self-repair and tests without context stay
 * the same.
 */
export interface DesignKontext {
  /** Appearance generation of the app (ADR 0474). If missing: from `appearance`, otherwise 1. */
  generation?: number;
  /** Title and switch of the page — from generation 2 the shell then sets the page title (ADR 0478). */
  seitenMeta?: SeitenTitelMeta;
}

/**
 * Height of the platform title including gap to the grid (ADR 0478: 28 px row + 16 px), from
 * generation 2 above a page without a header.
 */
export const PLATTFORM_TITEL_PX = 44;

/**
 * Height of a header from its content (ADR 0482: title and one sentence of purpose, measured 80 px on
 * `/arch/maengel`) — a `page-header` in every generation, a text header from generation 2.
 */
export const KOPF_INHALT_PX = 80;

interface DesignLayout {
  items?: DesignLayoutItem[];
  rowHeight?: number;
  gap?: number;
  /** `viewport` = workspace (ADR 0187). */
  fit?: 'scroll' | 'viewport';
}

export interface DesignLayouts {
  default?: DesignLayout;
  tablet?: DesignLayout;
  mobile?: DesignLayout;
}

/**
 * From this many grid rows **below** a filling element, little of the filling remains: the rows
 * below slide to the bottom edge and take most of the rest from the element on a laptop screen
 * (ADR 0187).
 */
const FILL_CROWDED_ROWS = 3;

/**
 * From this top edge (px) a filling element on a **scrolling** page can no longer fill anything
 * (demo finding EL9): it is supposed to grow to the bottom edge of the screen, but starts lower than
 * about six grid rows — a tablet in landscape shows a good 700 px below header and margin. The page
 * then scrolls anyway, and the table scrolls inside once more at its minimum height. Measured:
 * write-offs 544 px, cooling log 680 px; header + hint box (408 px) still fills sensibly.
 */
export const FILL_DEEP_PX = 450;

interface PlacedElement extends DesignLayoutItem {
  type: string;
  label: string;
  wide: boolean;
}

/** Rows = groups of the same start y (the packer and `layout_page` align rows this way). */
function rows(placed: PlacedElement[]): Map<number, PlacedElement[]> {
  const map = new Map<number, PlacedElement[]>();
  for (const el of placed) map.set(el.y, [...(map.get(el.y) ?? []), el]);
  return map;
}

export function collectDesignProblems(
  elements: DesignElement[],
  layouts: DesignLayouts,
  /**
   * The appearance of the app (ADR 0094). Optional, because not every caller has it at hand —
   * if it is missing, the contrast rule is simply dropped.
   */
  appearance?: Appearance,
  /** Generation and page title (ADR 0486) — without a value generation 1 as before. */
  kontext: DesignKontext = {}
): BuilderProblem[] {
  const problems: BuilderProblem[] = [];
  const generation = kontext.generation ?? optikGeneration(appearance);

  // 0) Readability of the accent. It does not depend on the layout, but belongs here: it is the same
  //    advisory finding over the same page, and the builder should read it in the same place.
  //    A violation appears **per color scheme**, because a value that holds in light mode can fail
  //    in dark mode — and the dark-mode switch is open to every user.
  for (const b of checkAppearanceContrast(appearance)) {
    if (b.ok) continue;
    problems.push({
      id: `design-contrast:${b.scheme}:${b.key}`,
      severity: 'warning',
      messageKey: `problems.designContrast_${b.key}`,
      messageParams: {
        scheme: b.scheme,
        ratio: b.ratio.toFixed(1), // contrast ratios are written with a point (WCAG notation, "4.5:1")
        required: b.required,
      },
    });
  }
  const byId = new Map(elements.map((e) => [e.id, e]));
  const items = layouts.default?.items ?? [];
  const placed: PlacedElement[] = items
    .map((it) => {
      const el = byId.get(it.elementId);
      // Items without an element (dead slots) are checked by other linters — ignore here.
      return el
        ? { ...it, type: el.type, label: el.ref || el.type, wide: breitBenoetigt(el) }
        : null;
    })
    .filter((p): p is PlacedElement => p !== null);
  if (placed.length === 0) return problems;

  // A tab whose fields do not fit into its cell cuts them off under an inner scroll edge
  // (page “Bücher”, 2026-10-30) — the assistant does not see heights. Filling elements
  // get the rest of the page and are left out.
  const raster = {
    rowHeight: layouts.default?.rowHeight ?? 60,
    gap: layouts.default?.gap ?? 8,
  };
  // From generation 2 a tab on scrolling pages grows with its shown content up to the height of the
  // viewport (ADR 0483) — then no fixed row count cuts anything off. An explicit `fitContent` grows
  // in every generation, but only up to the upper limit of the list (640 px).
  const wachsend = new Set(
    (generation >= 2
      ? mitInhaltshoeheAlsVorgabe(
          { items, ...(layouts.default?.fit ? { fit: layouts.default.fit } : {}) },
          (i) => byId.get(i.elementId)?.type
        ).items
      : items
    )
      .filter((i) => waechstMitInhalt(i, layouts.default?.fit))
      .map((i) => i.elementId)
  );
  for (const it of placed) {
    if (it.fillY) continue;
    const el = byId.get(it.elementId);
    const bedarf = el ? containerZeilenbedarf(el, byId, raster) : null;
    if (bedarf === null || it.h >= bedarf) continue;
    if (wachsend.has(it.elementId)) {
      if (generation >= 2) continue;
      const bedarfPx = bedarf * raster.rowHeight + (bedarf - 1) * raster.gap;
      if (bedarfPx <= inhaltsGrenzePx(it, raster)) continue;
    }
    problems.push({
      id: `design-container-clipped:${it.elementId}`,
      severity: 'warning',
      messageKey: 'problems.designContainerClipped',
      messageParams: { name: it.label, h: it.h, needed: bedarf },
      targetId: it.elementId,
    });
  }

  // Width in the compartment (ADR 0370): on the page “Bücher” nine fields and two buttons each ran
  // across the full width of a 12-column tab — the assistant had even explicitly set the buttons
  // full width, because nothing spoke against it.
  const knopfVoll = (el: DesignElement | undefined) =>
    el?.type === 'button' &&
    (el.config as Record<string, unknown> | undefined)?.['fullWidth'] === true;
  for (const it of placed) {
    if (it.w >= BREITER_KNOPF && knopfVoll(byId.get(it.elementId))) {
      problems.push({
        id: `design-button-full-wide:${it.elementId}`,
        severity: 'warning',
        messageKey: 'problems.designButtonFullWide',
        messageParams: { element: it.label },
        targetId: it.elementId,
      });
    }
    if (it.w < BREITES_FACH) continue;
    const container = byId.get(it.elementId);
    fachKennungen(container?.config).forEach((kinder, fach) => {
      const kindEl = kinder.map((id) => byId.get(id));
      const voll = (el: DesignElement | undefined) =>
        (slotSpanVon(el?.config) ?? FACH_SPALTEN) === FACH_SPALTEN;
      const felder = kindEl.filter((el) => el && FELD_TYPES.has(el.type));
      if (felder.length >= 4 && kindEl.every(voll)) {
        problems.push({
          id: `design-slot-all-full:${it.elementId}:${fach}`,
          severity: 'warning',
          messageKey: 'problems.designSlotAllFull',
          messageParams: { name: it.label, count: felder.length },
          targetId: it.elementId,
        });
      }
      for (const el of kindEl) {
        if (el && knopfVoll(el) && voll(el)) {
          problems.push({
            id: `design-button-full-wide:${el.id}`,
            severity: 'warning',
            messageKey: 'problems.designButtonFullWide',
            messageParams: { element: el.ref || el.type },
            targetId: el.id,
          });
        }
      }
    });
  }

  const byRow = rows(placed);
  const rowYs = [...byRow.keys()].sort((a, b) => a - b);

  for (const el of placed) {
    // 1) Wide types under 8 columns: cut-off columns instead of an overview.
    if (el.wide && el.w < 8) {
      problems.push({
        id: `design-narrow:${el.elementId}`,
        severity: 'warning',
        messageKey: 'problems.designWideElementNarrow',
        messageParams: { element: el.label, width: el.w },
        targetId: el.elementId,
      });
    }
  }

  for (const y of rowYs) {
    const row = byRow.get(y)!;

    // 2) Orphaned half-width element: alone in the row, left-aligned, ≤ half width —
    //    the right half stays empty. (Centered forms have x > 0 and are intended.)
    if (placed.length > 1 && row.length === 1) {
      const el = row[0]!;
      if (el.w <= 6 && el.x === 0 && !INHALTSBREITE_TYPES.has(el.type)) {
        problems.push({
          id: `design-orphan:${el.elementId}`,
          severity: 'warning',
          messageKey: 'problems.designOrphanHalf',
          messageParams: { element: el.label },
          targetId: el.elementId,
        });
      }
    }

    if (row.length >= 2) {
      // 3) Uneven heights in a row: the grid rhythm visibly breaks — what is visible is
      //    the hole under the shorter element. If a stack below closes the hole (list and
      //    board on the left next to a tall form, 8 + 4), that is a column, not a row.
      const hoechste = Math.max(...row.map((el) => el.h));
      const loch = row.some((el) => {
        let unten = el.y + el.h;
        for (;;) {
          const naechstes = placed.find(
            (o) => o.y === unten && o.x === el.x && o.w === el.w && o !== el
          );
          if (!naechstes) break;
          unten = naechstes.y + naechstes.h;
        }
        return unten < y + hoechste;
      });
      if (loch) {
        problems.push({
          id: `design-uneven-row:${y}`,
          severity: 'warning',
          messageKey: 'problems.designUnevenRow',
          messageParams: { elements: row.map((el) => el.label).join(', ') },
          targetId: row[0]!.elementId,
        });
      }

      // 7) KPI row misaligned: metric tiles of the same row with different dimensions.
      const metrics = row.filter((el) => METRIC_TYPES.has(el.type));
      if (metrics.length >= 2) {
        const w = new Set(metrics.map((el) => el.w));
        const h = new Set(metrics.map((el) => el.h));
        if (w.size > 1 || h.size > 1) {
          problems.push({
            id: `design-kpi-row:${y}`,
            severity: 'warning',
            messageKey: 'problems.designKpiRowUneven',
            messageParams: { elements: metrics.map((el) => el.label).join(', ') },
            targetId: metrics[0]!.elementId,
          });
        }
      }
    }
  }

  // 4) Page without a header: from three elements the page needs a header. The same rule as the
  //    shell, which from appearance generation 2 otherwise sets the page title (`hatSeitenKopf`, ADR 0478/0482):
  //    first element in screen order, a `page-header` or a text that begins with a
  //    heading. Before, any text anywhere in the top row sufficed — also a hint sentence without a
  //    heading or a text to the right of a tile; the shell set the title above it, and the linter
  //    stayed silent.
  //    From generation 2 the shell sets the page title above a page without a header (ADR 0478, E6): the
  //    page then has a heading, and the finding is dropped — it is only reported if the title is
  //    switched off (`meta.headingVisible: false`). Retrofitting the header would be the work that E6
  //    saves; purpose and main action are demanded by the guideline (AP 3.1/3.2), not by this rule.
  const kopf = seitenKopf(
    elements.map((el) => ({ id: el.id, element_type: el.type, config: el.config })),
    items
  );
  const plattformTitel =
    generation >= 2 &&
    !kopf.kopf &&
    seitenTitel(kontext.seitenMeta ?? {}, { generation, hatKopf: false }) !== null;
  if (placed.length >= 3) {
    const topRow = byRow.get(rowYs[0]!)!;
    if (!kopf.kopf && !plattformTitel) {
      problems.push({
        id: 'design-no-header',
        severity: 'warning',
        messageKey: 'problems.designNoHeader',
        targetId: topRow[0]!.elementId,
      });
    }
  }

  // 5) More than three different column widths: the page loses its grid. Full width forms
  //    no column, and key-figure tiles have their own rule (7) — if both counted, even the
  //    dashboard from `layout_page` (header, tiles, list 8 + form 4) had four widths, and the
  //    assistant pushed the form under the list (demo finding A9).
  const widths = new Set(
    placed.filter((el) => el.w < 12 && !METRIC_TYPES.has(el.type)).map((el) => el.w)
  );
  if (widths.size > 3) {
    problems.push({
      id: 'design-many-widths',
      severity: 'warning',
      messageKey: 'problems.designManyWidths',
      messageParams: { count: widths.size },
    });
  }

  // 6) Dead vertical gaps: empty bands of ≥ 2 grid rows between occupied rows.
  for (let i = 1; i < rowYs.length; i++) {
    const prevRow = byRow.get(rowYs[i - 1]!)!;
    const prevEnd = Math.max(...prevRow.map((el) => el.y + el.h));
    const gap = rowYs[i]! - prevEnd;
    if (gap >= 2) {
      problems.push({
        id: `design-gap:${rowYs[i]}`,
        severity: 'warning',
        messageKey: 'problems.designVerticalGap',
        messageParams: { rows: gap },
        targetId: byRow.get(rowYs[i]!)![0]!.elementId,
      });
    }
  }

  // 9) Filling element with too much below it: what stands below it slides to the bottom edge
  //    and eats the rest that it is supposed to fill (ADR 0187).
  const fillers = placed.filter((el) => fillWeight(el.fillY) > 0);
  for (const el of fillers) {
    // Only rows are counted that a **non**-filling element occupies: filling elements below
    // share the rest with it (ADR 0187) and take nothing from it. Before, every section with
    // two filling elements counted as too full (demo finding A9).
    // Likewise rows in which a filling element stands next to the fixed element: there the page
    // grows anyway (detail column next to a longer list).
    const belegt = new Set<number>();
    for (const o of placed) {
      if (fillWeight(o.fillY) > 0) continue;
      for (let y = Math.max(o.y, el.y + el.h); y < o.y + o.h; y++) belegt.add(y);
    }
    for (const f of fillers) for (let y = f.y; y < f.y + f.h; y++) belegt.delete(y);
    const below = belegt.size;
    if (below > FILL_CROWDED_ROWS) {
      problems.push({
        id: `design-fill-crowded:${el.elementId}`,
        severity: 'warning',
        messageKey: 'problems.designFillCrowded',
        messageParams: { element: el.label, rows: below },
        targetId: el.elementId,
      });
    }
  }

  // 11) Filling element below the visible area (demo finding EL9): on a scrolling page it grows to
  //     the bottom edge of the screen — if it starts lower than half the height, the page scrolls
  //     and the table inside. Maintenance run 926 put such a table under a form, and no check
  //     reported it; only the acceptance in the browser saw it.
  //     The topmost filling element is counted: if one fills further up, those below
  //     share the rest with it (ADR 0187, finding A9) and are no case for this rule.
  //     The top edge in px: grid rows above, from generation 2 plus the platform title (ADR 0478),
  //     and a header from content (ADR 0482) counts with its content height instead of its rows.
  const oberstes = [...fillers].sort((a, b) => a.y - b.y)[0];
  const zeilePx = raster.rowHeight + raster.gap;
  const oberkantePx = (el: PlacedElement): number => {
    let px = el.y * zeilePx + (plattformTitel ? PLATTFORM_TITEL_PX : 0);
    const kopfPlatz =
      kopf.kopf && kopf.elementId !== undefined
        ? placed.find((p) => p.elementId === kopf.elementId)
        : undefined;
    const ausInhalt =
      kopfPlatz &&
      (HOEHE_AUS_INHALT_ELEMENT_TYPES.has(kopfPlatz.type) || generation >= 2) &&
      fillWeight(kopfPlatz.fillY) === 0 &&
      kopfPlatz.y + kopfPlatz.h <= el.y &&
      // Only if the header occupies its rows alone — otherwise a neighbor keeps the rows tall.
      !placed.some(
        (o) => o !== kopfPlatz && o.y < kopfPlatz.y + kopfPlatz.h && o.y + o.h > kopfPlatz.y
      );
    if (ausInhalt) px -= Math.max(0, kopfPlatz.h * zeilePx - (KOPF_INHALT_PX + raster.gap));
    return px;
  };
  if (oberstes && layouts.default?.fit !== 'viewport' && oberkantePx(oberstes) > FILL_DEEP_PX) {
    problems.push({
      id: `design-fill-below-fold:${oberstes.elementId}`,
      severity: 'warning',
      messageKey: 'problems.designFillBelowFold',
      messageParams: { element: oberstes.label, rows: oberstes.y },
      targetId: oberstes.elementId,
    });
  }

  // 10) Workspace without a filling element: the page becomes window-high, but nothing grows or
  //     shrinks — the mode stays without effect (ADR 0187).
  if (layouts.default?.fit === 'viewport' && fillers.length === 0) {
    problems.push({
      id: 'design-viewport-no-fill',
      severity: 'warning',
      messageKey: 'problems.designViewportWithoutFill',
    });
  }

  // 8) From five elements without a mobile layout: the page does not exist on the phone.
  const mobileItems = layouts.mobile?.items ?? [];
  if (placed.length > 4 && mobileItems.length === 0) {
    problems.push({
      id: 'design-no-mobile',
      severity: 'warning',
      messageKey: 'problems.designNoMobileLayout',
      messageParams: { count: placed.length },
    });
  }

  return problems;
}

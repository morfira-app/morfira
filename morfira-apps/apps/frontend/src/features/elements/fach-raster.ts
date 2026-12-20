import type { CSSProperties } from 'react';
import {
  FACH_SPALTEN,
  beschriftungsVersatz,
  fachHatRaster,
  rasterSpalten,
  slotSpanVon,
  umbruchSpan,
  type FachKind,
} from '@morfira/builder-shared';

/** Class and style of the shell in which `ElementChild` renders a child. */
export interface KindHuelle {
  className?: string;
  style?: CSSProperties;
}

/**
 * An element of the page by ID — the same list that `ElementChild` reads (the PageRenderer
 * publishes it on `window.__appHubPageElements`).
 */
export function seitenElement(
  id: number
): { id: number; element_type?: string; config?: unknown; data_source?: unknown } | undefined {
  const elements = (window as unknown as Record<string, unknown>)['__appHubPageElements'] as
    | Array<{ id: number; element_type?: string; config?: unknown; data_source?: unknown }>
    | undefined;
  return elements?.find((e) => e.id === id);
}

/** The widths (`slotSpan`, ADR 0370) of the children of a slot, in their order. */
export function kindSpans(childIds: readonly number[]): Array<number | null> {
  return childIds.map((id) => slotSpanVon(seitenElement(id)?.config));
}

/** Type and configuration of the children of a slot — for alignment next to fields (ADR 0371). */
export function fachKinder(childIds: readonly number[]): Array<FachKind | undefined> {
  return childIds.map((id) => {
    const el = seitenElement(id);
    return el?.element_type ? { type: el.element_type, config: el.config } : undefined;
  });
}

/**
 * A button next to labeled fields moves down by the height of their label (24 px = `pt-6`)
 * — per breakpoint, because which children share a row depends on the slot width:
 * under 32 rem each stands alone (no offset), under 48 rem the at-least-half
 * widths apply (`@lg`), above that the configured ones (`@3xl`). As literals, like the columns.
 */
function versatzKlasse(schmal: boolean, breit: boolean): string {
  if (schmal && breit) return ' @lg:pt-6';
  if (breit) return ' @3xl:pt-6';
  if (schmal) return ' @lg:pt-6 @3xl:pt-0';
  return '';
}

/**
 * The classes of a child in the 12-column grid of a stacked slot — with the wrap by
 * **slot width** (container query, not window): under 32 rem every child full, under 48 rem
 * at least half, above that the configured width. As complete literals, because Tailwind only
 * generates what stands literally in the source.
 */
const SPALTEN_KLASSE: Readonly<Record<number, string>> = {
  1: 'col-span-12 @lg:col-span-6 @3xl:col-span-1',
  2: 'col-span-12 @lg:col-span-6 @3xl:col-span-2',
  3: 'col-span-12 @lg:col-span-6 @3xl:col-span-3',
  4: 'col-span-12 @lg:col-span-6 @3xl:col-span-4',
  5: 'col-span-12 @lg:col-span-6 @3xl:col-span-5',
  6: 'col-span-12 @lg:col-span-6 @3xl:col-span-6',
  7: 'col-span-12 @lg:col-span-7 @3xl:col-span-7',
  8: 'col-span-12 @lg:col-span-8 @3xl:col-span-8',
  9: 'col-span-12 @lg:col-span-9 @3xl:col-span-9',
  10: 'col-span-12 @lg:col-span-10 @3xl:col-span-10',
  11: 'col-span-12 @lg:col-span-11 @3xl:col-span-11',
  12: 'col-span-12',
};

/**
 * Does this child fill the rest of a stacked slot (ADR 0512)? A table — except as a
 * card list, which has no scroll area of its own. Only that way does it scroll **inside** a tab,
 * and its header (`sticky` in its own scroll area) stays put; otherwise it becomes as tall as all
 * its rows, and the slot scrolls it away together with the header.
 */
export function fuelltFach(kind: FachKind | undefined): boolean {
  if (kind?.type !== 'table') return false;
  const options = (kind.config as { options?: { cards?: unknown } } | undefined)?.options;
  return options?.cards !== true;
}

/** The shell of a filling child: the rest of the slot, may shrink below it. */
const FUELLT_FACH: KindHuelle = { className: 'flex-1 min-h-0' };

/**
 * The arrangement of a stacked slot (tab, step, dialog, container/form “column”):
 * without a narrower child as before one below the other, otherwise a 12-column grid. `content-start`, because a
 * grid with a fixed height would otherwise stretch its rows over the whole height. One below the other a
 * table fills the rest (`fuelltFach`); if the slot has no fixed height, it stays at its content.
 */
export function stapelFach(
  spans: ReadonlyArray<number | null>,
  kinder: ReadonlyArray<FachKind | undefined> = []
): {
  className: string;
  kinder: KindHuelle[];
} {
  if (!fachHatRaster(spans)) {
    return {
      className: 'flex flex-col',
      kinder: spans.map((_, i) => (fuelltFach(kinder[i]) ? FUELLT_FACH : {})),
    };
  }
  const schmal = beschriftungsVersatz(kinder, spans.map(umbruchSpan));
  const breit = beschriftungsVersatz(kinder, spans);
  return {
    className: '@container grid grid-cols-12 content-start',
    kinder: spans.map((s, i) => ({
      className:
        (SPALTEN_KLASSE[s ?? FACH_SPALTEN] ?? 'col-span-12') +
        versatzKlasse(schmal[i] ?? false, breit[i] ?? false),
    })),
  };
}

/** A child in the grid of a container with `gridCols` columns: the same share of the width. */
export function rasterKind(span: number | null, gridCols: number): KindHuelle {
  if (span === null) return {};
  const n = rasterSpalten(span, gridCols);
  return { style: { gridColumn: `span ${n} / span ${n}` } };
}

/**
 * A slot with selectable layout (`container`, `form`): `column` stacks like tabs (and becomes a
 * 12-column grid with narrower children), `grid` and `row` keep their arrangement, the children get
 * their share. `layoutKlasse` is the container's previous class for `row`/`grid`.
 */
export function layoutFach(
  layout: 'row' | 'column' | 'grid',
  layoutKlasse: string,
  spans: ReadonlyArray<number | null>,
  mass: { gapPx: number; gridCols: number },
  kinder: ReadonlyArray<FachKind | undefined> = []
): { className: string; kinder: KindHuelle[] } {
  if (layout === 'column') return stapelFach(spans, kinder);
  return {
    className: layoutKlasse,
    kinder: spans.map((s) =>
      layout === 'grid' ? rasterKind(s, mass.gridCols) : zeilenKind(s, mass.gapPx)
    ),
  };
}

/**
 * A child in a wrapping row (`row`): base width as a share — such that children whose
 * twelfths sum to twelve fill exactly one row including gaps.
 */
export function zeilenKind(span: number | null, gapPx: number): KindHuelle {
  if (span === null) return {};
  return {
    style: { flex: `0 0 calc((100% + ${gapPx}px) * ${span} / ${FACH_SPALTEN} - ${gapPx}px)` },
  };
}

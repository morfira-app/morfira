import type { PageLayout, LayoutItem, PageElement } from '@morfira/types';
import { useMemo, type CSSProperties, type ReactNode } from 'react';
import {
  fillWeight,
  gridColumnOf,
  inhaltsGrenzeCss,
  planGridRows,
  splitOverlayRows,
  waechstMitInhalt,
  type FillLayout,
  type FillLayoutItem,
  type GridRowPlan,
} from '@morfira/builder-shared';
import { useInspectStore } from '../../stores/inspect-store.js';
import { useIstAdmin } from '../../stores/ansicht-store.js';
import { useAusgeblendeteElemente } from './ausgeblendete-zeilen.js';

interface Props {
  layout: PageLayout;
  /**
   * The row tracks from `planGridRows` (ADR 0187). The caller calculates them because it also makes
   * its shell depend on them — without a shell of defined height there is no "rest" to fill.
   */
  rowPlan: GridRowPlan;
  /** Called once per item — return the element to render */
  children: (item: LayoutItem) => ReactNode;
  /**
   * Does this element grow by content up to the display area instead of up to 640 px (ADR 0483)? The caller
   * decides because it knows type and look generation. Without a setting: never.
   */
  bisAnzeige?: (item: LayoutItem) => boolean;
  /**
   * Does this cell clip without forming a scroll edge of its own (`overflow: clip`, ADR 0485)? For
   * the form's save bar, which should stick to the bottom edge of the page. If the cell grows by
   * content, it then carries no upper limit either. Without a setting: never.
   */
  ohneScrollkante?: (item: LayoutItem) => boolean;
  /**
   * From look generation 2 on: rows occupied only by hidden elements collapse (ADR 0502,
   * I3). The elements of the page, so that the grid knows their visibility rules. Without a setting: never —
   * the grid stays as it was. Not in inspection mode either: there the ghost stands in its place.
   */
  zeilenFallenMit?: readonly PageElement[];
}

/**
 * Space the inspection gear needs above the top edge of its element (`h-5` + `mb-0.5`,
 * see `ElementWrapper`). Set as the grid's padding so that the **top** row does not push its
 * gear into the page heading.
 *
 * **Only if one sits above an element there** (ADR 0337): an element with a header row carries
 * the gear in it, and the blanket spacing then pushed the whole page down by one row for no reason when
 * inspection was switched on. The browser evaluates the condition via `:has()` —
 * top grid cell (`data-top-row`) with a detached gear (`data-gear-fallback`) —
 * without grid and elements having to report states to each other.
 */
const INSPECT_GEAR_SPACE = '[&:has(>[data-top-row]_[data-gear-fallback])]:pt-6';

export function LayoutGrid({
  layout: layoutRoh,
  rowPlan: rowPlanRoh,
  children,
  bisAnzeige,
  ohneScrollkante,
  zeilenFallenMit,
}: Props) {
  // In inspection mode the gear may protrude from its grid cell — otherwise the
  // clipping of the cell would cut off exactly what is supposed to sit above the element. Outside the mode
  // clipping stays: it keeps element contents in their cell and thus the grid in shape.
  const isAdmin = useIstAdmin();
  const inspectEnabled = useInspectStore((s) => s.enabled);
  const inspecting = isAdmin && inspectEnabled;

  // Hidden elements (I3): their rows collapse, as under a dialog (ADR 0295). The
  // cell stays in the grid — `display: none` occupies no track — so that the element is not remounted
  // when shown again. A filling element stays: its shell calculates with it.
  const ausgeblendet = useAusgeblendeteElemente(zeilenFallenMit, !inspecting);
  const { layout, rowPlan, platz } = useMemo(() => {
    const fallen = new Set(
      layoutRoh.items
        .filter((i) => ausgeblendet.has(i.elementId) && fillWeight(i.fillY) === 0)
        .map((i) => i.elementId)
    );
    if (fallen.size === 0) return { layout: layoutRoh, rowPlan: rowPlanRoh, platz: null };
    const { grid } = splitOverlayRows(layoutRoh.items, (id) => fallen.has(id));
    const neu = { ...layoutRoh, items: grid };
    return {
      layout: neu,
      rowPlan: rowPlanRoh.active
        ? planGridRows({ ...(neu as FillLayout), fit: rowPlanRoh.fit })
        : rowPlanRoh,
      platz: new Map(grid.map((i) => [i.elementId, i])),
    };
  }, [ausgeblendet, layoutRoh, rowPlanRoh]);

  // If the page fills (ADR 0187), the grid grows in its shell; in "Arbeitsfläche" (workspace) mode it may
  // also become smaller than its content. Every cell gets `contain: size`: without it
  // the browser would size the flexible track by content, and a long table would inflate its cell
  // to the full row count instead of scrolling inside (spike V2).
  //
  // An element with height by content (EL7) is the intended exception: its cell stays without
  // `contain: size` so that its rows size the track, and carries an upper limit instead —
  // above it, it scrolls inside. A page on which only lists grow needs no shell.
  const gridClass = [
    inspecting ? INSPECT_GEAR_SPACE : '',
    rowPlan.fills ? 'flex-1' : '',
    rowPlan.fills && rowPlan.fit === 'viewport' ? 'min-h-0' : '',
  ]
    .filter(Boolean)
    .join(' ');
  const cellClass = (inhalt: boolean, clip: boolean) =>
    [
      inspecting ? 'overflow-visible' : clip ? 'overflow-clip' : 'overflow-hidden',
      rowPlan.active && !inhalt ? '[contain:size]' : '',
    ]
      .filter(Boolean)
      .join(' ');

  // The page header (ADR 0482) calculates its spacing below against the grid gap — it then stands
  // as far from the content as the platform's title. Only if one is in the grid: every
  // other page keeps its style verbatim.
  const mitKopf = layout.items.some((i) => (i as FillLayoutItem).hoeheAusInhalt === true);

  return (
    <div
      className={gridClass || undefined}
      style={{
        ...(mitKopf ? ({ '--raster-abstand': `${layout.gap}px` } as CSSProperties) : {}),
        display: 'grid',
        gridTemplateColumns: `repeat(${layout.gridCols}, minmax(0, 1fr))`,
        ...(rowPlan.rowTemplate ? { gridTemplateRows: rowPlan.rowTemplate } : {}),
        gridAutoRows: `${layout.rowHeight}px`,
        gap: `${layout.gap}px`,
      }}
    >
      {layoutRoh.items.map((roh) => {
        // Hidden (I3): without a track in the grid, but mounted and under the same key — this way
        // the element is not rebuilt when shown again. `ElementWrapper` outputs nothing anyway.
        const item = platz ? platz.get(roh.elementId) : roh;
        if (!item) {
          return (
            <div key={roh.elementId} data-ausgeblendet="" style={{ display: 'none' }}>
              {children(roh)}
            </div>
          );
        }
        const inhalt = waechstMitInhalt(item, rowPlan.fit);
        const clip = ohneScrollkante?.(item) ?? false;
        return (
          <div
            key={item.elementId}
            className={cellClass(inhalt, clip)}
            data-top-row={item.y === 0 ? '' : undefined}
            data-fit-content={inhalt ? '' : undefined}
            style={{
              gridColumn: gridColumnOf(item),
              gridRow: `${item.y + 1} / span ${item.h}`,
              minWidth: 0,
              minHeight: 0,
              // Without a scroll edge also without an upper limit (ADR 0485): the form grows fully, its bar sticks.
              ...(inhalt && !clip
                ? { maxHeight: inhaltsGrenzeCss(item, layout, bisAnzeige?.(item) ?? false) }
                : {}),
            }}
          >
            {children(item)}
          </div>
        );
      })}
    </div>
  );
}

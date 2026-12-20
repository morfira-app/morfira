import { useLayoutEffect, useMemo, useRef, useState, type RefObject } from 'react';
import { clampContentWidth } from './column-layout.js';

/**
 * "From content (constant)" — **measured**, not estimated (ADR 0263).
 *
 * The estimate based on the character count of the raw values (`column-layout.ts`) was off exactly
 * where it is noticed: a date sits in the data raw with 24 characters and appears with ten, a
 * yes/no as ✓, a reference as a name instead of a number. So what gets measured is what the table
 * **shows**: it renders once without fixed widths (`table-auto w-max`), the browser sets every
 * column to its widest content, and before painting the header cells are read and pinned.
 *
 * **Constant means:** a measured column is never measured again — not when filtering, not when
 * paging, not when a column group is expanded or collapsed. Only what is new gets measured: a
 * column that becomes visible for the first time (expanded group), or one whose definition has
 * changed (`key`, in the editor). Without rows the measurement counts as provisional and is
 * repeated once with the first rows — otherwise the column would carry only its heading forever.
 */

export interface MeasureColumn {
  id: string;
  /** What justifies a new measurement (heading, formatting …). */
  key: string;
  /** Room for the sort arrow, which only appears after the click. */
  sortable: boolean;
}

interface Measured {
  key: string;
  px: number;
  provisional: boolean;
}

/** Width of the arrow (▲) plus spacing in the column header — appears only when sorting. */
const SORT_ARROW_PX = 14;

/** Attribute by which the measurement finds the header cell of a column. */
export const MEASURE_ATTR = 'data-col-measure';

export function useContentWidths(
  enabled: boolean,
  tableRef: RefObject<HTMLTableElement | null>,
  visible: readonly MeasureColumn[],
  hasRows: boolean
): { widths: Record<string, number>; measuring: boolean; provisional: boolean } {
  const store = useRef(new Map<string, Measured>());
  const [version, setVersion] = useState(0);

  const pending = enabled ? needsMeasure(store.current, visible, hasRows) : [];
  const measuring = pending.length > 0;

  useLayoutEffect((): (() => void) | undefined => {
    if (!measuring) return undefined;
    const table = tableRef.current;
    if (!table) return undefined;
    /**
     * No layout, no measurement: a table in a collapsed tab or closed dialog reports 0 px
     * everywhere — pinned, that would be 40 px per column, forever. Instead it waits until the
     * table has area, and then measures.
     */
    if (table.getBoundingClientRect().width === 0) {
      if (typeof ResizeObserver === 'undefined') return undefined;
      const beobachter = new ResizeObserver(() => {
        if (table.getBoundingClientRect().width > 0) setVersion((v) => v + 1);
      });
      beobachter.observe(table);
      return () => beobachter.disconnect();
    }
    // All header cells at once instead of one selector per column — column ids are field names and
    // may contain characters that would first have to be escaped in a selector.
    const koepfe = new Map<string, HTMLElement>();
    for (const el of table.querySelectorAll<HTMLElement>(`[${MEASURE_ATTR}]`)) {
      koepfe.set(el.getAttribute(MEASURE_ATTR) ?? '', el);
    }
    let changed = false;
    for (const col of pending) {
      const th = koepfe.get(col.id);
      // Without a header cell the column stays open — do not pin it at 0. The table then stays in
      // the automatic layout (the behavior of "browser decides") instead of measuring endlessly.
      if (!th) continue;
      changed = true;
      const px = Math.ceil(th.getBoundingClientRect().width) + (col.sortable ? SORT_ARROW_PX : 0);
      store.current.set(col.id, {
        key: col.key,
        px: clampContentWidth(px),
        provisional: !hasRows,
      });
    }
    if (changed) setVersion((v) => v + 1);
    return undefined;
    // `pending` is derived from `visible`/`hasRows`; the effect should run after every measuring pass.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  });

  const visibleKey = visible.map((c) => c.id).join('|');
  const widths = useMemo(() => {
    const out: Record<string, number> = {};
    for (const [id, m] of store.current) out[id] = m.px;
    return out;
    // `version` counts the measurements — the content of the ref is the actual value.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [version, visibleKey]);

  return {
    widths: measuring ? withoutPending(widths, pending) : widths,
    measuring,
    provisional: !measuring && allesVorlaeufig(store.current, visible),
  };
}

/**
 * Does every measured column carry only its heading (measured without rows, ADR 0457)? Then the
 * sum is not a width of the table but that of its headers. A table that already had rows is no
 * longer that — even if a filter empties it afterwards.
 */
export function allesVorlaeufig(
  store: ReadonlyMap<string, Measured>,
  visible: readonly MeasureColumn[]
): boolean {
  return visible.length > 0 && visible.every((c) => store.get(c.id)?.provisional === true);
}

/** Columns that need to be measured (again). Pure, so it can be tested without a DOM. */
export function needsMeasure(
  store: ReadonlyMap<string, Measured>,
  visible: readonly MeasureColumn[],
  hasRows: boolean
): MeasureColumn[] {
  return visible.filter((c) => {
    const m = store.get(c.id);
    if (!m) return true;
    if (m.key !== c.key) return true;
    return m.provisional && hasRows;
  });
}

/** During measurement the open columns carry no width — the browser is to determine it. */
function withoutPending(
  widths: Record<string, number>,
  pending: readonly MeasureColumn[]
): Record<string, number> {
  const out = { ...widths };
  for (const c of pending) delete out[c.id];
  return out;
}

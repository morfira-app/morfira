import { useEffect, useState, type RefObject } from 'react';

/**
 * Visible width of an **empty, overwide** table (ADR 0494, A6) — or `null`.
 *
 * The empty row spans all columns (`colSpan`). If the table is wider than its frame — a filter
 * without matches in a table with many columns —, the centered empty text sat in the middle of the
 * **whole** table, that is, to the right outside the visible section, and was cut off. Only in
 * exactly this case does the hook return the width of the frame; the empty row then keeps its
 * content that wide and sticks it to the left edge (`sticky`). If the table fits, `null` stays and
 * the DOM unchanged — no table without the bug changes a pixel.
 *
 * Frame and table are observed: the frame changes its width with the window, the table its width
 * with the columns. Without `ResizeObserver` (jsdom), a single measurement.
 */
export function useLeerSicht(
  rahmen: RefObject<HTMLElement | null>,
  tabelle: RefObject<HTMLElement | null>,
  aktiv: boolean
): number | null {
  const [breite, setBreite] = useState<number | null>(null);

  useEffect(() => {
    const el = rahmen.current;
    if (!aktiv || !el) {
      setBreite(null);
      return;
    }
    const messen = () => {
      const ueber = el.scrollWidth > el.clientWidth + 1;
      setBreite(ueber && el.clientWidth > 0 ? el.clientWidth : null);
    };
    messen();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(messen);
    ro.observe(el);
    if (tabelle.current) ro.observe(tabelle.current);
    return () => ro.disconnect();
  }, [rahmen, tabelle, aktiv]);

  return breite;
}

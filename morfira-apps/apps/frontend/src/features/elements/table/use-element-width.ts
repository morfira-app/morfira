import { useEffect, useState, type RefObject } from 'react';

/**
 * Tracks an element's content width via ResizeObserver (T6 responsive collapse). Only observes
 * when `enabled` — non-responsive tables pay nothing. Test-safe: degrades to a one-shot read when
 * ResizeObserver is unavailable (jsdom). Returns 0 until first measured (callers treat 0 as "show all").
 */
export function useElementWidth(ref: RefObject<HTMLElement | null>, enabled: boolean): number {
  const [width, setWidth] = useState(0);

  useEffect(() => {
    if (!enabled) return;
    const el = ref.current;
    if (!el) return;
    if (typeof ResizeObserver === 'undefined') {
      setWidth(el.clientWidth);
      return;
    }
    const ro = new ResizeObserver((entries) => {
      const w = entries[0]?.contentRect.width;
      if (typeof w === 'number') setWidth(w);
    });
    ro.observe(el);
    setWidth(el.clientWidth);
    return () => ro.disconnect();
  }, [ref, enabled]);

  return width;
}

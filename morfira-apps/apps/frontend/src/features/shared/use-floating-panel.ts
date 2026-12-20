import { useCallback, useLayoutEffect, useRef, useState, type CSSProperties } from 'react';

/**
 * Position of a floating window attached to a button — selection lists, icon picker, notices
 * (ADR 0266).
 *
 * Each of these places used to calculate for itself and none checked the edge: the icon picker in
 * the properties panel sat `absolute` with a fixed width under its button and stuck out on the
 * right, because the panel itself lies at the right edge; the multi-select in the table header
 * hung out of the window at the bottom as soon as the table sat far down. A window you cannot see
 * completely cannot be operated.
 *
 * The rule: below the button if it fits there — otherwise above, if there is more room; left-aligned
 * with the button, but never beyond the edge; what does not fit in height scrolls.
 */

export interface FloatingRect {
  top: number;
  bottom: number;
  left: number;
}

export interface FloatingPlacement {
  top: number;
  left: number;
  /** Greatest height that stays in view — the window scrolls beyond it. */
  maxHeight: number;
  /** Greatest width that stays in view. */
  maxWidth: number;
}

/** Distance to the button and to the window edge, in pixels. */
const GAP = 4;
const MARGIN = 8;

/** Pure and without DOM — the rule itself, so it can be tested without geometry (jsdom has none). */
export function placeFloating(
  anchor: FloatingRect,
  panel: { width: number; height: number },
  viewport: { width: number; height: number }
): FloatingPlacement {
  const below = viewport.height - anchor.bottom - GAP - MARGIN;
  const above = anchor.top - GAP - MARGIN;
  const placeAbove = panel.height > below && above > below;
  const maxHeight = Math.max(0, placeAbove ? above : below);
  const height = Math.min(panel.height, maxHeight);
  const maxWidth = Math.max(0, viewport.width - 2 * MARGIN);
  const width = Math.min(panel.width, maxWidth);
  const left = Math.max(MARGIN, Math.min(anchor.left, viewport.width - MARGIN - width));
  return {
    top: placeAbove ? anchor.top - GAP - height : anchor.bottom + GAP,
    left,
    maxHeight,
    maxWidth,
  };
}

/**
 * Keeps a `fixed` window at its button and in view — also on scrolling, on resizing the window and
 * when the content grows. The window belongs to `document.body` via a portal: a scroll container
 * would otherwise cut off what sticks out beyond it.
 */
export function useFloatingPanel<A extends HTMLElement, P extends HTMLElement>(
  open: boolean,
  opts: {
    /** At least as wide as the button (selection lists). */
    matchAnchorWidth?: boolean;
    /** Feste Mindestbreite in Pixeln. */
    minWidth?: number;
    /** Upper limit of the height, even if there were more room — the content scrolls beyond it. */
    maxHeight?: number;
  } = {}
) {
  const anchorRef = useRef<A>(null);
  const panelRef = useRef<P>(null);
  // Invisible before the first measurement — otherwise the window flashes briefly at the top left.
  const [style, setStyle] = useState<CSSProperties>({ visibility: 'hidden', top: 0, left: 0 });
  const { matchAnchorWidth = false, minWidth = 0, maxHeight: cap = Infinity } = opts;

  const place = useCallback(() => {
    const anchor = anchorRef.current?.getBoundingClientRect();
    const panel = panelRef.current;
    if (!anchor || !panel) return;
    const placement = placeFloating(
      anchor,
      { width: panel.offsetWidth, height: Math.min(panel.scrollHeight, cap) },
      { width: window.innerWidth, height: window.innerHeight }
    );
    const wanted = Math.max(minWidth, matchAnchorWidth ? anchor.width : 0);
    setStyle({
      top: placement.top,
      left: placement.left,
      maxHeight: Math.min(placement.maxHeight, cap),
      maxWidth: placement.maxWidth,
      ...(wanted > 0 ? { minWidth: Math.min(wanted, placement.maxWidth) } : {}),
    });
  }, [matchAnchorWidth, minWidth, cap]);

  useLayoutEffect(() => {
    if (!open) {
      setStyle({ visibility: 'hidden', top: 0, left: 0 });
      return;
    }
    place();
    window.addEventListener('scroll', place, true);
    window.addEventListener('resize', place);
    // The content can grow (search hits, expanded notices); jsdom does not know the observer.
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(place);
    if (panelRef.current) observer?.observe(panelRef.current);
    return () => {
      window.removeEventListener('scroll', place, true);
      window.removeEventListener('resize', place);
      observer?.disconnect();
    };
  }, [open, place]);

  return { anchorRef, panelRef, style };
}

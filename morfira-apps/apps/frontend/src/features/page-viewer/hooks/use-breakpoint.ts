import { useState, useEffect } from 'react';

export type ViewerBreakpoint = 'default' | 'tablet' | 'mobile';

/** Below this width every window counts as a tablet. */
export const TABLET_BELOW = 1024;
/**
 * A device operated with a finger counts as a tablet up to this width (finding D35).
 * A tablet in landscape is 1180–1366 px wide and used to get the desktop layout including
 * wrapping metrics; a laptop window of the same width stays with the desktop layout.
 */
export const TOUCH_TABLET_BELOW = 1440;
/** The primary input path is the finger — a laptop with a touchscreen still reports the mouse. */
const TOUCH_QUERY = '(pointer: coarse)';

export function getBreakpoint(width: number, touch: boolean): ViewerBreakpoint {
  if (width < 640) return 'mobile';
  if (width < TABLET_BELOW) return 'tablet';
  if (touch && width < TOUCH_TABLET_BELOW) return 'tablet';
  return 'default';
}

function isTouch(): boolean {
  return typeof window.matchMedia === 'function' && window.matchMedia(TOUCH_QUERY).matches;
}

export function useBreakpoint(): ViewerBreakpoint {
  const [bp, setBp] = useState<ViewerBreakpoint>(() => getBreakpoint(window.innerWidth, isTouch()));

  useEffect(() => {
    const handler = () => setBp(getBreakpoint(window.innerWidth, isTouch()));
    window.addEventListener('resize', handler, { passive: true });
    // Keyboard shell attached or detached: the input path changes without a size change.
    const query = typeof window.matchMedia === 'function' ? window.matchMedia(TOUCH_QUERY) : null;
    query?.addEventListener?.('change', handler);
    return () => {
      window.removeEventListener('resize', handler);
      query?.removeEventListener?.('change', handler);
    };
  }, []);

  return bp;
}

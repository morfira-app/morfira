import { useEffect, useRef, type RefObject } from 'react';

/**
 * An expanded menu on a button closes on Escape and on a click beside it — also on a
 * right-click that is just opening another menu. Before, the
 * “⋯” in the page header closed only through its own button and then stood next to a page's context menu.
 *
 * `bereiche` (areas) are everything that counts as “inside” (button and menu). After Escape, focus goes to the
 * first area, so that the keyboard carries on where it was.
 */
export function useSchliessenDaneben(
  offen: boolean,
  schliessen: () => void,
  bereiche: readonly RefObject<HTMLElement | null>[]
): void {
  const stand = useRef({ schliessen, bereiche });
  useEffect(() => {
    stand.current = { schliessen, bereiche };
  });

  useEffect(() => {
    if (!offen) return;
    const drinnen = (ziel: EventTarget | null) =>
      ziel instanceof Node && stand.current.bereiche.some((r) => r.current?.contains(ziel));
    const daneben = (e: MouseEvent) => {
      if (!drinnen(e.target)) stand.current.schliessen();
    };
    const taste = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      e.stopPropagation();
      stand.current.schliessen();
      stand.current.bereiche[0]?.current?.focus();
    };
    document.addEventListener('mousedown', daneben);
    document.addEventListener('keydown', taste);
    return () => {
      document.removeEventListener('mousedown', daneben);
      document.removeEventListener('keydown', taste);
    };
  }, [offen]);
}

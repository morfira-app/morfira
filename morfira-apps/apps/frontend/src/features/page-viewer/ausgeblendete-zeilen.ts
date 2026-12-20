import { useCallback, useContext, useMemo, useSyncExternalStore } from 'react';
import type { PageElement, VisibilityRule } from '@morfira/types';
import { PageContext } from '../page-context/PageContextProvider.js';
import type { ElementOverride } from '../page-context/page-context-state.js';
import { evaluateVisibility } from './visibility.js';

/**
 * **From look generation 2 on, a hidden element takes its grid rows with it** (ADR 0502, I3).
 *
 * An element that a visibility rule (`config.visibility`) or a UI rule (`hidden`)
 * hides outputs nothing in the `ElementWrapper` — but its grid cell stayed, and with it
 * the rows that only it occupied: below the invoice list of the GaLaBau app there was a 60 px hole where
 * the button "Position hinzufügen" (add item) appears only for a draft. That was not a decision (ADR
 * 0023/0178 say nothing about the space), but the consequence of the grid never knowing the
 * visibility.
 *
 * Here the same judgment arises as in the `ElementWrapper` (rule of the configuration or override), for
 * the places in the grid — calculated as a key from IDs, so that the grid only redraws
 * when the set changes, not on every keystroke.
 */

/** IDs of the elements that are currently hidden — as `ElementWrapper` decides it. */
export function ausgeblendeteElemente(
  elemente: readonly PageElement[],
  werte: Record<string, { value?: unknown } | undefined>,
  override: (refName: string) => ElementOverride | undefined
): number[] {
  const out: number[] = [];
  for (const el of elemente) {
    const versteckt =
      (el.ref_name ? override(el.ref_name)?.hidden === true : false) ||
      !evaluateVisibility(el.config.visibility as VisibilityRule[] | undefined, werte).visible;
    if (versteckt) out.push(el.id);
  }
  return out;
}

const KEINE: ReadonlySet<number> = new Set();

/**
 * The currently hidden elements as a set — only if `aktiv` (generation 2, no inspection).
 * It redraws on a different set, not on every value. Without page context (a grid
 * outside a page) nothing is hidden.
 */
export function useAusgeblendeteElemente(
  elemente: readonly PageElement[] | undefined,
  aktiv: boolean
): ReadonlySet<number> {
  const ctx = useContext(PageContext);
  const subscribe = useCallback(
    (cb: () => void) => {
      if (!ctx) return () => undefined;
      const a = ctx.subscribeAny(cb);
      const b = ctx.subscribeOverrides(cb);
      return () => {
        a();
        b();
      };
    },
    [ctx]
  );
  const schluessel = useSyncExternalStore(subscribe, () =>
    ctx && aktiv && elemente && elemente.length > 0
      ? ausgeblendeteElemente(elemente, ctx.getTree().page.elements, ctx.getOverride).join(',')
      : ''
  );
  return useMemo(
    () => (schluessel === '' ? KEINE : new Set(schluessel.split(',').map(Number))),
    [schluessel]
  );
}

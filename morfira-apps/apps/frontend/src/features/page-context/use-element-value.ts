import { useEffect, useReducer } from 'react';
import type { ElementValue } from '@morfira/types';
import { usePageContext } from './use-page-context.js';
import type { ElementOverride } from './page-context-state.js';

/**
 * Re-render trigger backed by the context's global change channel. Returns the counter value:
 * anyone who does not read the values directly but **memoizes** something derived from them needs
 * a value for the dependency list — a re-render alone does not recompute a `useMemo`.
 */
function useRerender(subscribe: (cb: () => void) => () => void): number {
  const [version, force] = useReducer((n: number) => n + 1, 0);
  useEffect(() => subscribe(force), [subscribe, force]);
  return version;
}

/** Reactively read a single element value; re-renders when that element changes. */
export function useElementValue(refName: string | null): ElementValue | undefined {
  const ctx = usePageContext();
  const [, force] = useReducer((n: number) => n + 1, 0);
  useEffect(() => {
    if (!refName) return;
    return ctx.subscribe(refName, force);
  }, [ctx, refName]);
  return refName ? ctx.getTree().page.elements[refName] : undefined;
}

/**
 * Re-renders the calling component whenever *any* element value (or the flow scope)
 * changes. Use for token/expression consumers whose dependencies are dynamic.
 *
 * The returned counter value is meant as a **dependency** (`useMemo(…, [version])`) —
 * for consumers that derive something from several elements only known at runtime.
 */
export function usePageValuesVersion(): number {
  const ctx = usePageContext();
  return useRerender(ctx.subscribeAny);
}

/**
 * Resolve a token template and keep it live as element/flow values change. `encode` encodes the
 * inserted values for the target format (ADR 0173), the template stays unchanged.
 */
export function useResolvedTemplate(template: string, encode?: (value: string) => string): string {
  const ctx = usePageContext();
  usePageValuesVersion();
  return ctx.resolve(template, encode);
}

/** Reactively read the rule-driven presentation override for an element. */
export function useElementOverride(refName: string | null): ElementOverride | undefined {
  const ctx = usePageContext();
  useRerender(ctx.subscribeOverrides);
  return refName ? ctx.getOverride(refName) : undefined;
}

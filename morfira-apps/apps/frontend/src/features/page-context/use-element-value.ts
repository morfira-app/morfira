import { useEffect, useReducer, useRef } from 'react';
import type { ElementValue } from '@morfira/types';
import { usePageContext } from './use-page-context.js';
import type { ElementOverride, Unsubscribe } from './page-context-state.js';

/**
 * Re-render trigger backed by a change channel of the context. Returns the counter value:
 * anyone who does not read the values directly but **memoizes** something derived from them needs
 * a value for the dependency list — a re-render alone does not recompute a `useMemo`.
 *
 * **It also catches up on what changed before it listened (ADR 0639).** A component reads the tree
 * while rendering, but subscribes only in its effect. An element further up registers in *its*
 * effect, which runs first — that change reached nobody. A detail table therefore kept the first
 * row of the list above it as its "selection" after a fresh page load and offered "new row" although
 * nothing was selected; the draft could not be saved. Hence the counter of the channel is compared
 * with the one from the first render.
 *
 * Without a channel (`null`) nothing is subscribed.
 */
export function useRerender(
  subscribe: ((cb: () => void) => Unsubscribe) | null,
  channelVersion: (() => number) | null
): number {
  const [version, force] = useReducer((n: number) => n + 1, 0);
  const atFirstRender = useRef(channelVersion?.() ?? 0);
  useEffect(() => {
    if (!subscribe || !channelVersion) return;
    if (channelVersion() !== atFirstRender.current) force();
    return subscribe(force);
  }, [subscribe, channelVersion, force]);
  return version;
}

/** Reactively read a single element value; re-renders when that element changes. */
export function useElementValue(refName: string | null): ElementValue | undefined {
  const ctx = usePageContext();
  const [, force] = useReducer((n: number) => n + 1, 0);
  const value = refName ? ctx.getTree().page.elements[refName] : undefined;
  const atFirstRender = useRef(value);
  useEffect(() => {
    if (!refName) return;
    // Registered between render and effect — same gap as in `useRerender`.
    if (ctx.getTree().page.elements[refName] !== atFirstRender.current) force();
    return ctx.subscribe(refName, force);
  }, [ctx, refName]);
  return value;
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
  return useRerender(ctx.subscribeAny, ctx.valuesVersion);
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
  useRerender(ctx.subscribeOverrides, ctx.overridesVersion);
  return refName ? ctx.getOverride(refName) : undefined;
}

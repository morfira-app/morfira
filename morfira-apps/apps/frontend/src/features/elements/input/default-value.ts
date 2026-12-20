import { useEffect, useRef } from 'react';
import { resolveDefaultText } from '@morfira/builder-shared';
import type { PageContextState } from '../../page-context/page-context-state.js';

/**
 * Default values of the input elements (text, number, date, selection) where they depend on URL
 * parameters.
 *
 * Two findings from the Core Console (2026-09-17), both on `defaultValue: "${params.vid}"`:
 *
 * 1. **A missing parameter appeared literally in the field.** The resolver deliberately leaves
 *    unknown tokens in place so that typos are noticed (rule 15i). For `${params.*}`, however, a
 *    missing value is not a typo but the normal case: the page was opened without `?vid=`. The
 *    field showed `${params.vid}`, registered the text as its value, and every dependent source
 *    stayed empty.
 * 2. **The field did not follow the parameter.** A row button sets `?vid=<id>`, the route stays
 *    mounted (ADR 0134) — but the default value was only read on the first render. The version
 *    view of templates, skills, agents and setups was unusable as a result.
 *
 * The rule itself (`withoutMissingParams`) has lived in `@morfira/builder-shared` since ADR 0161:
 * on first load the server prefills with the same initial value that the element registers here.
 */

/** The resolved default value — empty if none is configured or the parameter is missing. */
export function resolveDefaultValue(ctx: PageContextState, template: string | undefined): string {
  return resolveDefaultText((t) => ctx.resolve(t), template);
}

/**
 * Adopts a changed default value as soon as the page parameters change.
 *
 * `apply` is the element's normal way of changing (set the value, register it, reload dependents)
 * — a parameter change is an input like any other. It is only called if the default value
 * actually depends on `${params.*}` **and** its result changes; a default without parameters
 * leaves the user's input untouched.
 */
export function useFollowParams(
  ctx: PageContextState,
  template: string | undefined,
  apply: (next: string) => void
): void {
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  });

  useEffect(() => {
    if (!template || !template.includes('${params.')) return;
    let last = resolveDefaultValue(ctx, template);
    return ctx.bus.on('page:params-changed', () => {
      const next = resolveDefaultValue(ctx, template);
      if (next === last) return;
      last = next;
      applyRef.current(next);
    });
  }, [ctx, template]);
}

/** A value from the page context as field text — empty instead of “undefined”, objects as JSON. */
export function alsFeldText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value);
  return JSON.stringify(value);
}

/**
 * Adopts a value that an action writes into this field via `resultMappings`.
 *
 * The button puts the result into the page context (`action:vars-applied`). The field, however,
 * keeps its value itself — without this hook the value sat in the context and the field stayed
 * empty. An input form “enter ISBN → load data → check → save” could not be built that way
 * (page “Bücher”, 2026-10-30). `apply` only sets the field and the context; reloading the
 * dependents is done by the page itself (PageEventBridge), a second fetch would be redundant.
 */
export function useFollowActionValues(
  ctx: PageContextState,
  refName: string | null | undefined,
  apply: (next: string) => void
): void {
  const applyRef = useRef(apply);
  useEffect(() => {
    applyRef.current = apply;
  });

  useEffect(() => {
    if (!refName) return;
    return ctx.bus.on('action:vars-applied', ({ refs }) => {
      if (!refs.includes(refName)) return;
      applyRef.current(alsFeldText(ctx.getTree().page.elements[refName]?.value));
    });
  }, [ctx, refName]);
}

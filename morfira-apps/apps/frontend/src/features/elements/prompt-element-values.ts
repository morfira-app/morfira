import { extractTokenRefs } from '@morfira/token-resolver';
import type { ElementValue } from '@morfira/types';

/**
 * The values of the page elements that a system prompt names — for the runtime AI (ADR 0178).
 *
 * The element no longer sends the prompt itself: the server loads it via `pageId` + `elementId`
 * from the stored configuration and inserts the tokens. The values of the **other** elements
 * (`${page.elements.<ref>.value}`), however, live in the browser — so they travel along, as when reloading
 * via `/resolve`. Only those named, not the whole page: a table carries its rows in the
 * context, and the request body is limited.
 *
 * Recognized are `page.elements.<ref>` and the unprefixed form `elements.<ref>` (the resolver
 * looks for it in the `page` scope). `undefined` if the prompt names no element.
 */
export function promptElementValues(
  template: string | undefined,
  elements: Record<string, ElementValue>
): Record<string, ElementValue> | undefined {
  if (!template) return undefined;
  const out: Record<string, ElementValue> = {};
  for (const pfad of extractTokenRefs(template)) {
    const teile = pfad.split('.');
    const ref =
      teile[0] === 'page' && teile[1] === 'elements'
        ? teile[2]
        : teile[0] === 'elements'
          ? teile[1]
          : undefined;
    // Only own entries — a ref `__proto__` is not an element.
    const wert =
      ref && Object.prototype.hasOwnProperty.call(elements, ref) ? elements[ref] : undefined;
    if (ref && wert !== undefined) out[ref] = wert;
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

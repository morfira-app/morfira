import type { ElementValue, PageElement } from '@morfira/types';

/**
 * An element with a data source publishes its rows in the page context (ADR 0117).
 *
 * Until then **only the table** did this (`TableElement`, the only place with `rows` in
 * `register`). Whoever put an `api` source into a detail card could not get at the result:
 * a text element next to it could not resolve `${page.elements.filmsuche.rows.0.overview}`
 * because nothing was there. The way out was a table nobody wanted to see — or the detour
 * via an action.
 *
 * **The frame only fills the gap, it displaces nothing.** Elements that register themselves
 * (table, every input field) keep their meaning of `value` — the table means the
 * *selected* row by it, and that is something different from "the first". Effects run from the inside
 * out: the element registers before its frame, the frame sees the entry and leaves it.
 */

/** May the frame publish for this element? */
export function shouldPublishRows(
  element: Pick<PageElement, 'ref_name' | 'data_source'>,
  bereitsRegistriert: ElementValue | undefined
): boolean {
  if (!element.ref_name) return false;
  // Without a data source there is nothing to publish — otherwise every text block would have an
  // empty entry in the context, and `${page.elements.x.value}` would resolve to "null" instead of nothing.
  if (!element.data_source) return false;
  // Whoever registers itself wins. An entry already set by the frame also does not count here
  // as foreign — it carries `_type: 'data'` and is renewed below.
  if (bereitsRegistriert && bereitsRegistriert._type !== 'data') return false;
  return true;
}

/**
 * What is published: all rows and — as with the table — a `value` shortcut to the
 * first. Both notations thus read the same, whichever element holds the data:
 * `${page.elements.filmsuche.value.title}` and `${page.elements.filmsuche.rows.0.title}`.
 */
export function rowsValue(rows: unknown[]): ElementValue {
  return { value: rows[0] ?? null, _type: 'data', rows };
}

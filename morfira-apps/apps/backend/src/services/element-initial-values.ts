import {
  ELEMENT_TYPES_WITH_INITIAL_VALUE,
  initialValuesFor,
  type ElementWithInitialValue,
} from '@morfira/builder-shared';
import { localizeDeep, resolveTokens } from '@morfira/token-resolver';
import type { ContextTree } from '@morfira/types';
import { pool } from '../db/pool.js';
import { logger } from '../logger.js';
import { elementSicht } from './seitenrecht/element-recht.js';
import type { Seitensicht } from './seitenrecht/sichtbar.js';
import { instanceDefaultLocale } from './locale.js';

/**
 * Default values take effect on first load (ADR 0161).
 *
 * An input field only registers its value in the browser. Until then the server knows none, and
 * a source on `${page.elements.<ref>.value}` fetched nothing when the page opened — although the field
 * already showed its default value. Here missing values are prefilled with the initial value that the
 * element registers itself right away (`@morfira/builder-shared`, one calculation for both sides).
 * Values sent along always win; empty initial values are not prefilled.
 */
export function applyInitialValues(
  context: ContextTree,
  elements: readonly ElementWithInitialValue[]
): void {
  const locale = context.sys.LOCALE;
  const seeds = initialValuesFor(
    // Localized as when delivering: the label of a choice can be a `$i18n` object.
    elements.map((el) => ({
      ...el,
      config: localizeDeep(el.config ?? {}, locale, instanceDefaultLocale()) as Record<string, unknown>,
    })),
    context.page.elements,
    (template) => {
      try {
        return resolveTokens(template, context);
      } catch (err) {
        // `resolveTokens` only throws on illegal patterns (`||` without admin) — then there is
        // simply no prefill; the source waits as before instead of aborting the page load.
        logger.warn({ err, pageId: context.page.PAGE_ID }, 'initial value not resolvable');
        return '';
      }
    }
  );
  Object.assign(context.page.elements, seeds);
}

/**
 * The same for the reload paths (`/resolve`, paging, filter values, stream): they only load the
 * requested elements, so the page's input elements are read separately — of **this** app
 * (audit S-04), so that a foreign page contributes no defaults.
 */
export async function applyPageInitialValues(
  context: ContextTree,
  appId: number,
  pageId: number,
  sicht: Seitensicht
): Promise<void> {
  // The same app boundary as `scopedPageElements`: via the page, not via the element row.
  // An element that the person may not see (ADR 0336) prefills nothing — as with the
  // page load, where it drops out beforehand. For that, all elements of the page: the permission inherits from the container.
  const res = await pool.query<ElementWithInitialValue & { id: number }>(
    `SELECT e.id, e.element_type, e.ref_name, e.config
       FROM app.application_page_element e
       JOIN app.application_page p ON p.id = e.page_id
      WHERE e.page_id = $1 AND p.app_id = $2 AND e.is_active = true`,
    [pageId, appId]
  );
  const zeilen = res.rows ?? [];
  const { versteckt } = elementSicht(
    zeilen.map((z) => ({ id: z.id, config: (z.config ?? null) as Record<string, unknown> | null })),
    sicht,
    pageId
  );
  applyInitialValues(
    context,
    zeilen.filter(
      (z) =>
        !versteckt.has(z.id) &&
        z.ref_name !== null &&
        (ELEMENT_TYPES_WITH_INITIAL_VALUE as readonly string[]).includes(z.element_type)
    )
  );
}

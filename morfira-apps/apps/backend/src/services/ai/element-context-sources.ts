// ── Context sources of the runtime AI: from the stored configuration, never from the request ──
// ADR 0162. `ai-chat` and `ai-summary` enrich the question with data — with queries that the
// server executes with **its** permissions. Formerly the element sent these queries in the request body,
// and the server executed whatever came: any viewer of any app could thus issue arbitrary
// read SQL against the whole platform database (the same error as audit S-15, at a
// second entrance). The model for the fix already exists in-house: `field-options` accepts only the
// ID of the element and loads the source itself.
//
// ADR 0172 uses the same lookup for the **model**: the element the client names determines
// which models it may request (see `element-model.ts`).

import { aiContextSourcesSchema, type AiContextSource } from '@morfira/zod-schemas';
import { AppError } from '../../middleware/error-handler.js';
import { scopedRuntimeElement, type ScopedElement } from '../app-scope.js';
import type { Seitensicht } from '../seitenrecht/sichtbar.js';

/** The element types whose configuration carries context sources. */
const KI_ELEMENTE = new Set(['ai-chat', 'ai-summary']);

/**
 * The runtime AI element the request names — or `undefined` if it names none. The
 * element is checked against the app (`scopedRuntimeElement`); a foreign page or a foreign
 * element ends as 404, an element of a type other than `erlaubt` (allowed) as 400 (a table is
 * no AI source, even if its configuration happened to carry matching fields).
 */
export async function runtimeAiElement(
  appId: number,
  pageId: number | undefined,
  elementId: number | undefined,
  erlaubt: ReadonlySet<string>,
  sicht: Seitensicht
): Promise<ScopedElement | undefined> {
  if (pageId === undefined || elementId === undefined) return undefined;

  const element = await scopedRuntimeElement(appId, pageId, sicht, elementId);
  if (!erlaubt.has(element.element_type)) {
    throw new AppError(
      400,
      'BAD_REQUEST',
      `Element is not one of: ${[...erlaubt].join(', ')}`
    );
  }
  return element;
}

/**
 * The context sources an admin stored in this element — or `undefined` if
 * the request names no element or the element carries none (table AI and Knowledge element
 * need none).
 */
export function elementContextSources(
  element: ScopedElement | undefined
): AiContextSource[] | undefined {
  if (!element || !KI_ELEMENTE.has(element.element_type)) return undefined;

  const raw = element.config?.['contextSources'];
  if (raw === undefined || raw === null) return undefined;
  const parsed = aiContextSourcesSchema.safeParse(raw);
  if (!parsed.success) {
    // Admin configuration that does not fit: answer loudly instead of silently without data.
    throw new AppError(
      400,
      'VALIDATION_ERROR',
      'The element configuration has invalid context sources',
      parsed.error.flatten()
    );
  }
  return parsed.data;
}

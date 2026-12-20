import { createContext, useContext } from 'react';

/**
 * What the shell of a page gives its header (ADR 0482): to the element "Seitenkopf" (page header) the name of the
 * page as a fallback for an empty title and the level of the heading, to a text header from
 * generation 2 on the message that it is the header. The public view already carries the
 * app name as `<h1>` (ADR 0478) — there the page header is an `<h2>`, like the title of the
 * platform.
 *
 * Without a provider (an element outside a page, a test): no fallback title, level 1.
 */
export interface SeitenKopfKontextWert {
  /** `meta.title` of the page — the same name that is in the menu. */
  titel: string;
  ebene: 1 | 2;
  /**
   * From look generation 2 on: the text element (Markdown/HTML with heading) that opens the
   * page at the top left. It takes on the measure of the page header (`TEXT_KOPF_KLASSE`). Otherwise `null`.
   */
  textKopfId: number | null;
}

export const SeitenKopfKontext = createContext<SeitenKopfKontextWert>({
  titel: '',
  ebene: 1,
  textKopfId: null,
});

export function useSeitenKopfKontext(): SeitenKopfKontextWert {
  return useContext(SeitenKopfKontext);
}

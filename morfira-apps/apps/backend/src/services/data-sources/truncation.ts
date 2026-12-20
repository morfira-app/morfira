/**
 * Does this element report a truncated source to the user (ADR 0307)?
 *
 * Almost always yes. The exception is the table with server-side paging (ADR 0078): it does not show
 * the rows of the page load but fetches each page itself and knows the total. A
 * hint "only the first 1000" would be wrong there.
 */
export function reportsTruncation(el: {
  element_type: string;
  config: Record<string, unknown> | null;
}): boolean {
  if (el.element_type !== 'table') return true;
  const options = el.config?.['options'] as Record<string, unknown> | undefined;
  return options?.['serverMode'] !== true;
}

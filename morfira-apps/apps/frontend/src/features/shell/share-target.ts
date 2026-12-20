/**
 * “Teilen” (Share) from the phone (ADR 0193): the manifest sends everything shared to `/teilen`; from there
 * it goes to the page that has registered as a target (`meta.shareTarget`). Pure, so that passing on
 * the shared values stays checkable on its own.
 */
export interface ShareTarget {
  appSlug: string;
  appName: string;
  pageSlug: string;
  title: string;
}

/** The shared values as the manifest delivers them — only these travel on. */
const GETEILT = ['title', 'text', 'url'] as const;

/**
 * Address of the target page including the shared content. The values go raw into the address
 * (URLSearchParams encodes them), not via the router — that serialized them as JSON (ADR 0136),
 * and the page would read `"Text"` with quotation marks.
 */
export function shareTargetPath(ziel: ShareTarget, search: string): string {
  const ein = new URLSearchParams(search);
  const aus = new URLSearchParams();
  for (const k of GETEILT) {
    const v = ein.get(k);
    if (v) aus.set(k, v);
  }
  const query = aus.toString();
  return `/${ziel.appSlug}/${ziel.pageSlug}${query ? `?${query}` : ''}`;
}

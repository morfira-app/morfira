import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api-client.js';
import { istAdminJetzt } from '../../../stores/ansicht-store.js';
import { useInspectStore } from '../../../stores/inspect-store.js';
import type { ApiPageResponse } from '@morfira/types';

/**
 * Query string for the page fetch: the runtime `params` of the page plus optionally `debug`.
 *
 * The parameters must travel **with the request** because the server already resolves the data sources on
 * load (`buildContextTree` → `params: req.query` → `runDataSourceQuery`). If they are missing, a
 * `${params.X}` in the endpoint of an `api` data source goes **literally** to the target API — a
 * deep link like `…?note_id=42` then never delivered data.
 *
 * Kept pure so that exactly this mapping is testable. `debug` is set last: the
 * inspection mode wins against an app parameter of the same name (and the server only honors it
 * for administrators anyway). Empty values are dropped so that a cleared URL filter does not
 * arrive at the server as an empty parameter.
 */
export function buildPageQuery(params?: Record<string, string>, debug = false): string {
  const search = new URLSearchParams();
  for (const [key, value] of Object.entries(params ?? {})) {
    if (value !== undefined && value !== null && String(value) !== '') {
      search.set(key, String(value));
    }
  }
  if (debug) search.set('debug', '1');
  const query = search.toString();
  return query ? `?${query}` : '';
}

/**
 * Does the previous response stay as a placeholder when the query key changes? Only if it is the
 * **same page** (same `apiBase`/`appId`/`pageSlug` — only params, locale or debug changed):
 * a URL filter change then shows the old list with an update in progress instead of a bare skeleton (ADR 0097). Across page boundaries the
 * placeholder would be **foreign** content — worse than any loading surface.
 *
 * Kept pure (key positions 1–3, see `queryKey` below) so that exactly this boundary is testable.
 */
export function isSamePageKey(
  prevKey: readonly unknown[] | undefined,
  apiBase: string,
  appId: number,
  pageSlug: string
): boolean {
  return !!prevKey && prevKey[1] === apiBase && prevKey[2] === appId && prevKey[3] === pageSlug;
}

/**
 * Loads a page's config + initial data. `apiBase` selects the endpoint family: the default
 * `/api/apps` (authenticated) or `/api/public/apps` (anonymous read-only public viewer, C1).
 *
 * `params` are the runtime parameters of the page (URL query). They go to the server **and** into
 * the query key — a parameter change thus reloads instead of leaving stale data in place.
 */
export function usePageData(
  appId: number,
  pageSlug: string,
  apiBase = '/api/apps',
  params?: Record<string, string>
) {
  // Locale is part of the key so switching language refetches localized content.
  const { i18n } = useTranslation();
  const locale = i18n.language; // format-locale: ok (query key: the language of the content)
  const suffix = buildPageQuery(params);
  return useQuery({
    queryKey: ['page', apiBase, appId, pageSlug, locale, suffix],
    /**
     * **Switching on does not reload** (ADR 0143, spike V4).
     *
     * `debug` used to be in the query key: toggling the inspection mode fetched the whole page again,
     * bypassed the cache and thereby changed exactly the picture one wanted to look at.
     * Now the fetch reads the mode **at trigger time** — deliberately non-reactive, i.e. without touching
     * the key. Whoever switches the mode on keeps seeing what the user saw; the details of an
     * element are fetched by the element view on request (ADR 0142).
     */
    queryFn: () => {
      const inspektion = istAdminJetzt() && useInspectStore.getState().enabled;
      const pfad = `${apiBase}/${appId}/pages/${pageSlug}${buildPageQuery(params, inspektion)}`;
      return api.get<{ data: ApiPageResponse }>(pfad);
    },
    select: (res) => res.data,
    staleTime: 30_000,
    // Param/locale change of the same page: leave the old response in place, update in the
    // background (`isPlaceholderData` controls the activity strip in the PageRenderer).
    placeholderData: (prev, prevQuery) =>
      isSamePageKey(prevQuery?.queryKey, apiBase, appId, pageSlug) ? prev : undefined,
    enabled: !!pageSlug,
  });
}

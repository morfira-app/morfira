import { useQuery } from '@tanstack/react-query';

import { api } from '../../lib/api-client.js';
import type { TokenCatalogData } from './token-catalog.js';

/**
 * Dynamic token catalog of an app (ADR 0054) — shared between the context inspector and the
 * CodeMirror token autocomplete (same query key ⇒ one fetch per app). `appId` null/undefined
 * (e.g. workflow builder, cross-app) loads nothing — the static model remains.
 */
export function useTokenCatalog(appId: number | null | undefined) {
  return useQuery({
    queryKey: ['token-catalog', appId],
    queryFn: () =>
      api.get<{ data: TokenCatalogData }>(`/api/admin/apps/${appId}/token-catalog`),
    select: (r) => r.data,
    enabled: appId !== null && appId !== undefined,
    staleTime: 30_000,
  });
}

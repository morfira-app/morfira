import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api-client.js';
import type { AdminPageResponse } from '@morfira/types';

export function useEditorPage(pageId: number | null) {
  return useQuery({
    queryKey: ['admin-page', pageId],
    queryFn: () => api.get<{ data: AdminPageResponse }>(`/api/admin/pages/${pageId!}`),
    select: (res) => res.data,
    enabled: pageId !== null,
    staleTime: Infinity, // Editor manages its own state; don't auto-refetch
  });
}

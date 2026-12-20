import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../../lib/api-client.js';

export interface ElementTemplate {
  id: number;
  app_id: number;
  name: string;
  description: string | null;
  category: string | null;
  template: {
    element_type: string;
    config: Record<string, unknown>;
    data_source: Record<string, unknown> | null;
  };
  is_shared: boolean;
  created_by: string;
  created_at: string;
}

export function useElementTemplates(appId: number | null) {
  return useQuery({
    queryKey: ['element-templates', appId],
    queryFn: () =>
      api.get<{ data: ElementTemplate[] }>(`/api/admin/element-templates?appId=${appId!}`),
    select: (r) => r.data,
    enabled: appId !== null,
    staleTime: 60_000,
  });
}

export function useSaveTemplate(appId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (data: {
      name: string;
      category?: string;
      element_type: string;
      config: Record<string, unknown>;
      data_source: Record<string, unknown> | null;
      isShared?: boolean;
    }) =>
      api.post('/api/admin/element-templates', {
        appId,
        name: data.name,
        category: data.category,
        isShared: data.isShared ?? false,
        template: {
          element_type: data.element_type,
          config: data.config,
          data_source: data.data_source,
        },
      }),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['element-templates', appId] }),
  });
}

export function useDeleteTemplate(appId: number | null) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/element-templates/${id}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['element-templates', appId] }),
  });
}

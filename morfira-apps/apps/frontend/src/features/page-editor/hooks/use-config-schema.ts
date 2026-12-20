import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api-client.js';
import type { ConfigSchemaField } from '@morfira/types';

export function useConfigSchema(scope: string | null) {
  return useQuery({
    queryKey: ['config-schema', scope],
    queryFn: () => api.get<{ data: ConfigSchemaField[] }>(`/api/admin/config-schema/${scope!}`),
    select: (res) => res.data,
    enabled: !!scope,
    staleTime: 5 * 60_000,
  });
}

/**
 * The schemas of several element types in **one** call — the input of the live linter for the
 * interactions declared in the schema (ADR 0072). The scope key is the element type,
 * so that the collector can look it up directly.
 */
export function useConfigSchemas(elementTypes: string[]) {
  const scopes = [...new Set(elementTypes)].sort();
  return useQuery({
    queryKey: ['config-schemas', scopes],
    queryFn: () =>
      api.get<{ data: Record<string, ConfigSchemaField[]> }>(
        `/api/admin/config-schema?scopes=${encodeURIComponent(scopes.map((t) => `element.${t}`).join(','))}`
      ),
    select: (res) =>
      Object.fromEntries(
        Object.entries(res.data).map(([scope, fields]) => [scope.replace(/^element\./, ''), fields])
      ),
    enabled: scopes.length > 0,
    staleTime: 5 * 60_000,
  });
}

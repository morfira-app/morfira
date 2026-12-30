import { useQuery } from '@tanstack/react-query';
import { api } from '../../../lib/api-client.js';

/** The same object on every render — the table's filter choices are memoized on it. */
const NO_VALUES: Record<string, string[]> = {};

/**
 * Value pool of the `select` filters of a server-loaded table (S3).
 *
 * Without this path the table derives the choice values from the loaded rows — in server-side
 * operation, that is, from the **current page**. The filter then offers exactly the values that
 * are already visible anyway, and simply looks broken with 40 pages of data.
 *
 * A query of its own instead of part of the page response: the values depend on the element and
 * the context, not on page or sort order — as part of `/page` they would be fetched again on every
 * page turn. They depend on the active filter only for dependent filters (ADR 0260, `filters`):
 * then the server computes per field over the **other** filters.
 */
export function useServerFilterValues(opts: {
  appId: number;
  pageId: number;
  elementId: number;
  fields: string[];
  context: { params?: Record<string, string>; flow?: Record<string, string> };
  /** Filters that are set — only for dependent filters; without them the full value pool applies. */
  filters?: { field: string; value: string }[];
  enabled: boolean;
}): Record<string, string[]> {
  const { appId, pageId, elementId, fields, context, filters, enabled } = opts;

  const query = useQuery({
    queryKey: ['table-server-filter-values', appId, pageId, elementId, fields, context, filters],
    queryFn: () =>
      api.post<{ data: { values: Record<string, string[]> } }>(
        `/api/apps/${appId}/pages/${pageId}/elements/${elementId}/filter-values`,
        {
          fields,
          params: context.params ?? {},
          flow: context.flow ?? {},
          ...(filters ? { filters } : {}),
        }
      ),
    enabled: enabled && fields.length > 0,
    staleTime: 5 * 60 * 1000,
    // With dependent filtering the pool changes with every filter — the old list stays until the
    // new one arrives, instead of briefly showing the choice empty.
    placeholderData: (prev) => prev,
  });

  return query.data?.data.values ?? NO_VALUES;
}

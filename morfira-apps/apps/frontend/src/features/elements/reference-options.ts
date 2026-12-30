import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api-client.js';

/** A record of the target table: `record_key` is stored, the display field is shown. */
export interface ReferenceOption {
  key: string;
  label: string;
}

const NONE: ReferenceOption[] = [];

/**
 * The records a relation can point to (ADR 0030) — once for form and table. Two elements over the
 * same target share one request.
 */
export function useReferenceOptions(
  appId: number,
  target: string,
  display: string
): { options: ReferenceOption[]; isLoading: boolean } {
  const { data: options = NONE, isLoading } = useQuery({
    queryKey: ['reference-options', appId, target, display],
    queryFn: () =>
      api.get<{ data: ReferenceOption[] }>(
        `/api/apps/${appId}/records/${encodeURIComponent(target)}/options${
          display ? `?display=${encodeURIComponent(display)}` : ''
        }`
      ),
    select: (r) => r.data,
    enabled: target.length > 0,
    staleTime: 30_000,
  });
  return { options, isLoading };
}

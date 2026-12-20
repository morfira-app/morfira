import { useQuery } from '@tanstack/react-query';
import { api } from '../../lib/api-client.js';

/** A released view, as the register delivers it (ADR 0099). */
export interface AssistantView {
  key: string;
  purpose: string;
  fields: string[];
  page: { id: number; slug: string; title?: string };
  filterPushdown: boolean;
}

/**
 * What the assistant of this app can draw on. It decides whether it exists at all: If it has
 * nothing to read, the button stays away instead of promising a capability that leads nowhere.
 *
 * Three sources, no longer one: released views (ADR 0099), the knowledge search (ADR 0159)
 * **or** actions of the pages that the assistant can run for this user (ADR 0253). The
 * Knowledge app has not a single released view — its value is notes.
 */
export function useAssistantSources(appId: number | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['assistant-views', appId],
    queryFn: () =>
      api.get<{ data: AssistantView[]; meta?: { knowledge?: boolean; actions?: number } }>(
        `/api/apps/${appId}/assistant/views`
      ),
    select: (r) => ({
      views: r.data,
      knowledge: r.meta?.knowledge === true,
      actions: r.meta?.actions ?? 0,
    }),
    enabled: enabled && !!appId,
    staleTime: 60_000,
  });
}

import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';

/**
 * Is the app a **built-in part of Morfira** (ADR 0450)? Then the interface offers nothing the
 * server locks (page builder, actions, reports, deleting, renaming …).
 *
 * From the same query the `AppShell` runs anyway (`/api/apps`, `staleTime: 60_000`) — no extra
 * request. Without an argument, the app of the address applies.
 */
export function useBestandteil(appSlug?: string | null): Application | null {
  const params = useParams({ strict: false }) as { appSlug?: string };
  const slug = appSlug ?? params.appSlug;
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
    enabled: !!slug,
  });
  const app = apps?.find((a) => a.slug === slug);
  return app?.systemKey ? app : null;
}

/** The same for an app known only by its identifier (assistant, versions). */
export function useBestandteilNachId(appId: number | null | undefined): Application | null {
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
    enabled: appId != null,
  });
  const app = apps?.find((a) => a.id === appId);
  return app?.systemKey ? app : null;
}

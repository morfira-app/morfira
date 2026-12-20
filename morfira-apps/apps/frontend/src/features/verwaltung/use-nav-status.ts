import { useQuery } from '@tanstack/react-query';

import { api } from '../../lib/api-client.js';

/** Set of counters for the Administration badges (`GET /api/admin/nav-status`, ADR 0098). */
export interface NavStatus {
  openAccessRequests: number;
  activeAlerts: number;
  /** Open important items of the operations check (ADR 0376) — `null` if it did not compute. */
  offeneBetriebspunkte: number | null;
}

/**
 * One request for all Administration counters — menu entries, “Verwalten” (administer) and the
 * instance icon read the same cache entry. Generous `staleTime`: the menu must not poll like a
 * dashboard; a 403 (non-admin) is not retried.
 */
export function useNavStatus(appId: number | undefined, enabled: boolean): NavStatus | undefined {
  const { data } = useQuery({
    queryKey: ['admin-nav-status', appId ?? null],
    queryFn: () =>
      api.get<{ data: NavStatus }>(
        appId !== undefined ? `/api/admin/nav-status?appId=${appId}` : '/api/admin/nav-status'
      ),
    select: (r) => r.data,
    enabled,
    staleTime: 5 * 60_000,
    retry: false,
  });
  return data;
}

/**
 * The number on the “Betrieb” (operations) entry and on the instance icon: open important items of
 * the operations check (they include the alarms); without a check result the alarms alone, as before
 * ADR 0376.
 */
export function betriebZahl(status: NavStatus | undefined): number | undefined {
  return status?.offeneBetriebspunkte ?? status?.activeAlerts;
}

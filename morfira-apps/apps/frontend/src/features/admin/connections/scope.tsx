import { createContext, useContext, useMemo, type ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import type { Application } from '@morfira/types';

import { api } from '../../../lib/api-client.js';

/**
 * The scope of a connections page: **one app** or **cross-app** (global).
 *
 * Both levels show the same tabs with the same components — only the address differs
 * (`/api/admin/apps/7/…` versus `/api/admin/global/…`, migration 107). The scope therefore travels as context
 * instead of as a prop through every component: `AdminTabs` passes no props through, and a second
 * component family for the global level would be the sure way for the two to drift apart.
 */
export interface ConnectionScope {
  /** `null` = global (belongs to no app). */
  appId: number | null;
  /** Display name for subtitles — the system name on the global level. */
  appName: string;
  isGlobal: boolean;
  /** Base of every scope-dependent admin address. */
  basePath: string;
  /** Cache separator, so that app and global lists never occupy the same query entry. */
  queryKey: string;
  /** Only once the app is resolved may loading happen (global is ready immediately). */
  ready: boolean;
}

const GLOBAL_SCOPE: ConnectionScope = {
  appId: null,
  appName: '',
  isGlobal: true,
  basePath: '/api/admin/global',
  queryKey: 'global',
  ready: true,
};

const ScopeContext = createContext<ConnectionScope>(GLOBAL_SCOPE);

export function useConnectionScope(): ConnectionScope {
  return useContext(ScopeContext);
}

/**
 * Provides the scope. `global` switches to the cross-app level; otherwise the app is resolved from
 * the route slug (the same resolution that the components previously each did on their own).
 */
export function ConnectionScopeProvider({
  global = false,
  children,
}: {
  global?: boolean;
  children: ReactNode;
}) {
  const params = useParams({ strict: false }) as { appSlug?: string };
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
    enabled: !global,
  });
  const app = apps?.find((a) => a.slug === params.appSlug);

  const value = useMemo<ConnectionScope>(() => {
    if (global) return GLOBAL_SCOPE;
    if (!app) return { ...GLOBAL_SCOPE, isGlobal: false, ready: false };
    return {
      appId: app.id,
      appName: app.name,
      isGlobal: false,
      basePath: `/api/admin/apps/${app.id}`,
      queryKey: `app:${app.id}`,
      ready: true,
    };
  }, [global, app]);

  return <ScopeContext.Provider value={value}>{children}</ScopeContext.Provider>;
}

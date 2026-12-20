import { useQuery } from '@tanstack/react-query';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';

/**
 * The queries of the overview pages (ADR 0433) — **none of their own**: each is the query that the
 * responsible administration page already runs, with the same query key and the same address.
 * That way the cache works in both directions: whoever jumps from the overview to the tab sees the
 * same numbers without a new request, and vice versa. A new value on the overview needs an existing
 * source — no endpoint just for the overview.
 *
 * The queries that are already exported as a hook come from there: `useBetriebsCheck`
 * (`AdminBetriebsCheck.tsx`), `useAppRoles` (`roles/use-app-roles.ts`), `useNavStatus`.
 *
 * Deliberately **without** the query intervals of the tabs (self-monitoring 60 s, database health
 * 5 s): an overview is not a dashboard that polls.
 */

/** `GET /api/apps` — like `AppShell`, `VerwaltungRahmen`, `AdminPageShell`. */
export function useAppListe() {
  return useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
  });
}

/** Module switches of the instance — like `AppShell` (`ai` hides the user assistant). */
export function useFeatures() {
  return useQuery({
    queryKey: ['features'],
    queryFn: () => api.get<{ data: { ai: boolean } }>('/api/features'),
    select: (r) => r.data,
    staleTime: 60_000,
  });
}

/** Pages of the app — like `AdminPages`, page builder (`router.tsx`), `PageManagerBar`. */
export function useAppSeiten(appId: number | undefined) {
  return useQuery({
    queryKey: ['admin-pages', appId],
    queryFn: () =>
      api.get<{ data: Array<{ id: number; is_active: boolean }> }>(
        `/api/admin/apps/${appId}/pages`
      ),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });
}

/** Tables of the app — like the “Datenbank” (database) tab (`database/AdminDatabase.tsx`). */
export function useAppTabellen(appId: number | undefined) {
  return useQuery({
    queryKey: ['admin-records-collections', appId],
    queryFn: () =>
      api.get<{ data: Array<{ collection: string; count: number }> }>(
        `/api/admin/apps/${appId}/records/collections`
      ),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });
}

/** Demo records per table (ADR 0394) — like `database/DemoDatenBox.tsx`. */
export function useDemoDaten(appId: number | undefined) {
  return useQuery({
    queryKey: ['demo-daten', appId],
    queryFn: () =>
      api.get<{ data: { tabellen: Record<string, number> } }>(
        `/api/admin/apps/${appId}/records/demo`
      ),
    select: (r) => Object.values(r.data.tabellen).reduce((a, b) => a + b, 0),
    enabled: appId !== undefined,
  });
}

/** Sources of the user assistant including release — like the “KI-Ansichten” (AI views) tab. */
export function useAssistentAnsichten(appId: number | undefined, enabled: boolean) {
  return useQuery({
    queryKey: ['admin-assistant-views', appId],
    queryFn: () =>
      api.get<{ data: Array<{ key: string; released: boolean }> }>(
        `/api/admin/apps/${appId}/assistant/views`
      ),
    select: (r) => r.data,
    enabled: enabled && appId !== undefined,
  });
}

/** All apps including decommissioned ones — like `AdminApps`. */
export function useAlleApps() {
  return useQuery({
    queryKey: ['admin-apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/admin/apps'),
    select: (r) => r.data,
  });
}

/** The cross-app AI connections — like “KI & Wissen › KI-Modelle › Verbindungen” (`AdminLlm`, global). */
export function useKiVerbindungenGlobal() {
  return useQuery({
    queryKey: ['admin-llm-connections', 'global'],
    queryFn: () =>
      api.get<{ data: { connections: unknown[] } }>('/api/admin/global/llm-connections'),
    select: (r) => r.data.connections.length,
  });
}

export interface Festplatte {
  key: string;
  totalBytes: number;
  freeBytes: number;
  usedPercent: number;
}

export interface BetriebsStatus {
  disks: Festplatte[];
  backup: { configured: boolean; lastSuccessAt: string | null };
}

/** Backup and disks — like the “Selbstüberwachung” (self-monitoring) tab (`AdminOperations`). */
export function useBetriebsStatus() {
  return useQuery({
    queryKey: ['admin-operations'],
    queryFn: () => api.get<{ data: { status: BetriebsStatus } }>('/api/admin/operations'),
    select: (r) => r.data.status,
  });
}

export interface DbZustand {
  available: boolean;
  connections: Array<{ anzahl: number }>;
  maxConnections: number;
}

/** Connections against the limit — like the “Datenbank-Zustand” (database health) tab (`DbHealthPanel`). */
export function useDbZustand() {
  return useQuery({
    queryKey: ['db-health'],
    queryFn: () => api.get<{ data: DbZustand }>('/api/admin/db-health'),
    select: (r) => r.data,
  });
}

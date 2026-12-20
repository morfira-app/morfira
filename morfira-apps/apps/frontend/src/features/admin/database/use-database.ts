import { useQuery } from '@tanstack/react-query';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import type { SchemaIntrospection } from '../../sql/use-schema.js';
import {
  type AuditRow,
  type SchemaGrant,
  type SnapshotInfo,
  PREVIEW_ROWS,
  previewSql,
} from './database-model.js';
import type { SqlDialectId } from '../../sql/dialect.js';
import type { TFunction } from 'i18next';

/**
 * Data access of the “Datenbank” (database) workspace. Everything runs over existing endpoints: record store
 * for own tables, DB console (as the app's role, ADR 0216) for everything that is only read.
 */

/** What the app may read, from the view of its read role — own schema, grants, foreign keys. */
export function useAppIntrospection(appId: number | undefined) {
  return useQuery({
    queryKey: ['database-introspection', appId ?? 0],
    queryFn: () =>
      api.get<{ data: SchemaIntrospection }>(`/api/admin/db-console/schema?appId=${appId}`),
    select: (r) => r.data,
    enabled: appId !== undefined,
    staleTime: 30_000,
    retry: false,
  });
}

/** Tables of an external source — only loaded when its node is expanded. */
export function useConnectorIntrospection(
  appId: number | undefined,
  connectorId: number,
  enabled: boolean
) {
  return useQuery({
    queryKey: ['database-introspection', appId ?? 0, connectorId],
    queryFn: () =>
      api.get<{ data: SchemaIntrospection }>(
        `/api/admin/db-console/schema?appId=${appId}&connectorId=${connectorId}`
      ),
    select: (r) => r.data,
    enabled: enabled && appId !== undefined,
    staleTime: 60_000,
    retry: false,
  });
}

export interface SchemaGrantsData {
  dbSchema: string;
  grants: SchemaGrant[];
}

/** The app's grants on foreign schemas (“Datenzugriff” (data access) tab, ADR 0217). */
export function useSchemaGrants(appId: number | undefined) {
  return useQuery({
    queryKey: ['schema-grants', appId],
    queryFn: () => api.get<{ data: SchemaGrantsData }>(`/api/admin/apps/${appId}/schema-grants`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });
}

export interface IncomingGrant {
  appId: number;
  appName: string;
  recht: string;
  erteiltVon: string | null;
  erteiltAm: string;
}

/** The opposite direction: which apps may access this app's schema. */
export function useIncomingGrants(appId: number | undefined) {
  return useQuery({
    queryKey: ['schema-grants-incoming', appId],
    queryFn: () =>
      api.get<{ data: IncomingGrant[] }>(`/api/admin/apps/${appId}/schema-grants/incoming`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });
}

/** The app's trash (ADR 0232). */
export function useSnapshots(appId: number | undefined) {
  return useQuery({
    queryKey: ['database-snapshots', appId ?? 0],
    queryFn: () => api.get<{ data: SnapshotInfo[] }>(`/api/admin/apps/${appId}/snapshots`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });
}

/** The history of an object from the log (ADR 0229). */
export function useObjectHistory(appId: number, objectId: string, objectTypes: readonly string[]) {
  return useQuery({
    queryKey: ['database-history', appId, objectId, objectTypes.join(',')],
    queryFn: () =>
      api.get<{ data: AuditRow[] }>(
        `/api/admin/apps/${appId}/audit?objectType=${encodeURIComponent(
          objectTypes.join(',')
        )}&objectId=${encodeURIComponent(objectId)}`
      ),
    select: (r) => r.data,
  });
}

/** The first rows of an own table — via the record store, like the previous preview. */
export function useRecordSample(appId: number, collection: string) {
  return useQuery({
    queryKey: ['record-preview', appId, collection],
    queryFn: () =>
      api.get<{ data: Array<Record<string, unknown>> }>(
        `/api/admin/apps/${appId}/records/${encodeURIComponent(collection)}/sample?limit=${PREVIEW_ROWS}`
      ),
    select: (r) => r.data,
    staleTime: 15_000,
  });
}

interface ConsoleResult {
  columns: string[];
  rows: Array<Record<string, unknown>>;
}

/**
 * The first rows of a read-only object (query, shared or external table) via the
 * console — as the app's role, with the same READ-ONLY hardening as every console query.
 */
export function useObjectPreview(
  appId: number,
  target: { schema: string; name: string; connectorId?: number; dialect?: SqlDialectId },
  t: TFunction
) {
  const query = previewSql(target.schema, target.name, target.dialect);
  const result = useQuery({
    queryKey: ['database-preview', appId, target.connectorId ?? 0, target.schema, target.name],
    queryFn: () =>
      api.post<{ data: ConsoleResult }>('/api/admin/db-console/query', {
        appId,
        ...(target.connectorId ? { connectorId: target.connectorId } : {}),
        query,
        limit: PREVIEW_ROWS,
      }),
    select: (r) => r.data,
    retry: false,
    staleTime: 15_000,
  });
  return {
    query,
    rows: result.data?.rows ?? [],
    columns: result.data?.columns ?? [],
    isLoading: result.isLoading,
    error: result.error ? apiErrorLine(result.error, t) : null,
  };
}

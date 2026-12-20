import i18n from 'i18next';
import { useCallback, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { api } from '../../../lib/api-client.js';
import type { SqlRunResult } from '../../sql/use-sql-runner.js';
import type { SchemaIntrospection } from '../../sql/use-schema.js';

/** A connector entry from the source picker — app-scoped or global (`appId`/`appName` = `null`). */
export interface DbConnectorSource {
  connectorId: number;
  name: string;
  type: string;
  /** Only for `remote`: the SQL dialect recorded there (ADR 0205). */
  dialect?: 'postgres' | 'mysql' | 'mssql';
  appId: number | null;
  appName: string | null;
}

export interface DbSourcesResponse {
  localPoolAvailable: boolean;
  connectors: DbConnectorSource[];
}

/** The chosen data source: the local platform pool or one external connector. */
export type DbSource =
  | { kind: 'local' }
  | {
      kind: 'connector';
      connectorId: number;
      type: string;
      dialect?: 'postgres' | 'mysql' | 'mssql';
    };

/**
 * Lists the browsable sources (local pool + active connectors). Admin-gated. With `appId` (console in
 * an app's „Datenbank" workplace) only what that app may use: its own connectors and the granted
 * global ones (ADR 0222).
 */
export function useDbSources(appId?: number) {
  return useQuery({
    queryKey: ['db-console-sources', appId ?? 0],
    queryFn: () =>
      api.get<{ data: DbSourcesResponse }>(
        `/api/admin/db-console/sources${appId ? `?appId=${appId}` : ''}`
      ),
    select: (r) => r.data,
    staleTime: 30_000,
    retry: false,
  });
}

// The server reads an own connector's app reference from the connector itself. `appId` is the app
// whose workspace is asking: the local pool then reads as its role, a global
// connector needs its grant.
function schemaQuery(source: DbSource, appId?: number): string {
  const params = new URLSearchParams();
  if (appId) params.set('appId', String(appId));
  if (source.kind === 'connector') params.set('connectorId', String(source.connectorId));
  const q = params.toString();
  return q ? `?${q}` : '';
}

/**
 * Loads the chosen source's tables/columns for the schema tree + editor autocomplete. Degrades to an
 * empty schema on error so the console stays usable (you can still type and run SQL).
 */
export function useDbConsoleSchema(source: DbSource | null, appId?: number) {
  return useQuery({
    queryKey: ['db-console-schema', source, appId ?? 0],
    queryFn: () =>
      api.get<{ data: SchemaIntrospection }>(
        `/api/admin/db-console/schema${source ? schemaQuery(source, appId) : ''}`
      ),
    select: (r) => r.data,
    enabled: source !== null,
    staleTime: 60_000,
    retry: false,
  });
}

/**
 * Executes ad-hoc, read-only SQL against the chosen source via `POST /api/admin/db-console/query`.
 * Errors (incl. the server-side read-only guard and a disabled feature) surface as a message string.
 */
export function useDbConsoleRunner(appId?: number) {
  const [result, setResult] = useState<SqlRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);

  const run = useCallback(
    async (source: DbSource, query: string, limit?: number) => {
      if (!query.trim()) return;
      setIsRunning(true);
      setError(null);
      try {
        const body = {
          ...(appId ? { appId } : {}),
          ...(source.kind === 'connector' ? { connectorId: source.connectorId } : {}),
          query,
          ...(limit ? { limit } : {}),
        };
        const r = await api.post<{ data: SqlRunResult }>('/api/admin/db-console/query', body);
        setResult(r.data);
      } catch (e) {
        setError(apiErrorLine(e, i18n.t.bind(i18n)));
        setResult(null);
      } finally {
        setIsRunning(false);
      }
    },
    [appId]
  );

  return { run, result, error, isRunning };
}

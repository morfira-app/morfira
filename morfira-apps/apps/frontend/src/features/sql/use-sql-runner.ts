import i18n from 'i18next';
import { useCallback, useState } from 'react';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import type { SqlElementRef } from './use-schema.js';

export interface SqlRunResult {
  columns: string[];
  rows: Record<string, unknown>[];
  rowCount: number;
  truncated: boolean;
}

/**
 * Executes ad-hoc, read-only SQL via the RBAC-gated runtime endpoint (`POST /api/apps/:appId/query`).
 * Used by the SQL-editor/builder runtime elements, which name themselves (`via`) — a non-admin may
 * query a connector only through the element that offers it (ADR 0279). Errors (incl. 403 for non-editors and the
 * read-only guard) surface as a message string; the element shows it instead of crashing.
 */
export function useSqlRunner(appId: number, via?: SqlElementRef) {
  const [result, setResult] = useState<SqlRunResult | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [isRunning, setIsRunning] = useState(false);
  // As numbers, not as an object: the caller rebuilds `via` on every render.
  const pageId = via?.pageId;
  const elementId = via?.elementId;

  const run = useCallback(
    async (query: string, connectorId?: number, limit?: number) => {
      if (!query.trim()) return;
      setIsRunning(true);
      setError(null);
      try {
        const r = await api.post<{ data: SqlRunResult }>(`/api/apps/${appId}/query`, {
          query,
          ...(connectorId ? { connectionId: connectorId } : {}),
          ...(pageId && elementId ? { pageId, elementId } : {}),
          ...(limit ? { limit } : {}),
        });
        setResult(r.data);
      } catch (e) {
        setError(apiErrorLine(e, i18n.t.bind(i18n)));
        setResult(null);
      } finally {
        setIsRunning(false);
      }
    },
    [appId, pageId, elementId]
  );

  return { run, result, error, isRunning };
}

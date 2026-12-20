import { useEffect, useState } from 'react';
import { useAuthStore } from '../../../stores/auth-store.js';
import { openSseStream } from '../../../lib/sse-client.js';

/**
 * Pure: select the rows from a pushed SSE payload — descend `rootPath` (e.g. `runs` in `{logs, runs}`),
 * then normalise to rows (array → rows, object → one row, else empty). Exported for testing.
 */
export function sseRowsFrom(payload: unknown, rootPath: string | undefined): Record<string, unknown>[] {
  let cur = payload;
  if (rootPath) {
    for (const seg of rootPath.split('.')) {
      cur = cur && typeof cur === 'object' ? (cur as Record<string, unknown>)[seg] : undefined;
    }
  }
  if (Array.isArray(cur)) return cur as Record<string, unknown>[];
  if (cur && typeof cur === 'object') return [cur as Record<string, unknown>];
  return [];
}

/**
 * Live rows for a `table` element backed by an `sse` data source (B6): opens the fetch-based SSE
 * reader (Bearer in the header) against the element's stream-proxy endpoint and replaces the rows on
 * each pushed frame (`rootPath` selects the array inside the payload). Aborts on unmount/disable.
 */
export function useSseRows(opts: {
  appId: number;
  pageId: number;
  elementId: number;
  rootPath: string | undefined;
  enabled: boolean;
}): { rows: Record<string, unknown>[]; live: boolean } {
  const { appId, pageId, elementId, rootPath, enabled } = opts;
  const [rows, setRows] = useState<Record<string, unknown>[]>([]);
  const [live, setLive] = useState(false);

  useEffect(() => {
    if (!enabled) return;
    const token = useAuthStore.getState().token;
    if (!token) return;
    const controller = new AbortController();
    const url = `/api/apps/${appId}/pages/${pageId}/elements/${elementId}/stream`;
    setLive(true);
    openSseStream(url, token, (msg) => setRows(sseRowsFrom(msg.data, rootPath)), controller.signal)
      .catch(() => {})
      .finally(() => setLive(false));
    return () => controller.abort();
  }, [appId, pageId, elementId, rootPath, enabled]);

  return { rows, live };
}

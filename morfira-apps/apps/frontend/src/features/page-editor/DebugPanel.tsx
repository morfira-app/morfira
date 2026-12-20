import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import type { ApiPageResponse } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import { useEditorStore } from './editor-store.js';

/**
 * Admin transparency for the resolve pipeline (Phase 13). Loads the **saved** page with `?debug=1`
 * and lists, per data element, the resolved SQL `text`, bound `$n` values, duration and any error —
 * so app builders see exactly what runs. Admin-only end to end (the editor is admin-only and the
 * backend only returns `debug` for admins).
 */
export function DebugPanel() {
  const { t } = useTranslation();
  const appId = useEditorStore((s) => s.appId);
  const pageSlug = useEditorStore((s) => s.pageSlug);

  const { data, isLoading, error, refetch, isFetching } = useQuery({
    queryKey: ['page-debug', appId, pageSlug],
    queryFn: () =>
      api.get<{ data: ApiPageResponse }>(`/api/apps/${appId}/pages/${pageSlug}?debug=1`),
    select: (r) => r.data.debug ?? [],
    enabled: appId !== null && !!pageSlug,
  });

  return (
    <div className="h-full overflow-y-auto p-4">
      <div className="flex items-center justify-between mb-1">
        <h2 className="text-sm font-semibold text-gray-800 dark:text-gray-100">
          {t('debug.title')}
        </h2>
        <button
          onClick={() => void refetch()}
          disabled={isFetching}
          className="px-2 py-1 text-xs text-gray-600 dark:text-gray-300 hover:bg-gray-100 dark:hover:bg-gray-700 rounded disabled:opacity-50"
        >
          {isFetching ? t('common.loading') : t('debug.refresh')}
        </button>
      </div>
      <p className="text-xs text-gray-400 dark:text-gray-500 mb-4">{t('debug.savedHint')}</p>

      {isLoading && <div className="h-20 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" />}
      {error && <p className="text-xs text-red-500 dark:text-red-400">{apiErrorLine(error, t)}</p>}

      {data && data.length === 0 && (
        <p className="text-xs text-gray-400 dark:text-gray-500">{t('debug.empty')}</p>
      )}

      <div className="space-y-2">
        {data?.map((d) => (
          <div
            key={d.elementId}
            className="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3"
          >
            <div className="flex items-center gap-2 mb-1.5">
              <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                {d.elementType}
              </span>
              <span className="text-[10px] font-mono text-gray-400 dark:text-gray-500">
                #{d.elementId}
              </span>
              <span className="ml-auto text-[10px] text-gray-400 dark:text-gray-500">
                {d.durationMs} ms
              </span>
              {d.rowCount !== undefined && (
                <span className="text-[10px] px-1.5 py-0.5 bg-gray-100 dark:bg-gray-700 rounded text-gray-500 dark:text-gray-400">
                  {t('debug.rows', { n: d.rowCount })}
                </span>
              )}
            </div>
            <pre className="text-[11px] font-mono text-gray-800 dark:text-gray-100 bg-gray-50 dark:bg-gray-900 rounded p-2 whitespace-pre-wrap break-words">
              {d.text}
            </pre>
            {d.values.length > 0 && (
              <p className="mt-1 text-[10px] font-mono text-gray-500 dark:text-gray-400">
                {t('debug.values')}: {JSON.stringify(d.values)}
              </p>
            )}
            {d.error && (
              <p className="mt-1 text-[11px] text-red-500 dark:text-red-400 font-mono">{d.error}</p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

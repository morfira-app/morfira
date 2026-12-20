import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';

interface Props {
  appId: number;
  collection: string;
  onDone: (result: {
    collection: string;
    appId: number;
    rowCount: number;
    convertedReferences: string[];
  }) => void;
  onClose: () => void;
}

/**
 * “Duplizieren” (duplicate) (ADR 0234): structure — optionally with data — under a new name, in this or another
 * app. In another app, references to tables that do not exist there become text; the
 * result names them.
 */
export default function DuplicateDialog({ appId, collection, onDone, onClose }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [target, setTarget] = useState(`${collection}_kopie`);
  const [targetAppId, setTargetAppId] = useState(appId);
  const [withData, setWithData] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const { data: apps = [] } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
  });

  const run = useMutation({
    mutationFn: () =>
      api.post<{
        data: {
          collection: string;
          appId: number;
          rowCount: number;
          convertedReferences: string[];
        };
      }>(
        `/api/admin/apps/${appId}/records/collections/${encodeURIComponent(collection)}/duplicate`,
        { target: target.trim(), withData, ...(targetAppId !== appId ? { targetAppId } : {}) }
      ),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['admin-records-collections'] });
      void qc.invalidateQueries({ queryKey: ['admin-records-schemas'] });
      void qc.invalidateQueries({ queryKey: ['database-introspection'] });
      onDone(res.data);
    },
    onError: (err: unknown) => setError(apiErrorLine(err, t)),
  });

  const input = 'rounded border border-edge bg-surface px-2 py-1 text-sm text-content';
  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <form
        className="w-full max-w-md space-y-3 rounded-lg border border-edge bg-surface p-5 shadow-xl"
        data-testid="database-duplicate"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          run.mutate();
        }}
      >
        <h2 className="text-sm font-semibold text-content">
          {t('database.duplicateTitle', { collection })}
        </h2>
        <label className="block space-y-1 text-sm">
          <span className="text-xs text-content-muted">{t('database.duplicateName')}</span>
          <input
            data-testid="database-duplicate-name"
            value={target}
            onChange={(e) => setTarget(e.target.value)}
            className={`${input} w-full font-mono`}
          />
        </label>
        <label className="block space-y-1 text-sm">
          <span className="text-xs text-content-muted">{t('database.duplicateApp')}</span>
          <select
            value={targetAppId}
            onChange={(e) => setTargetAppId(Number(e.target.value))}
            className={`${input} w-full`}
          >
            {apps.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
                {a.id === appId ? ` (${t('database.duplicateThisApp')})` : ''}
              </option>
            ))}
          </select>
        </label>
        <label className="flex items-center gap-2 text-sm text-content">
          <input
            type="checkbox"
            checked={withData}
            onChange={(e) => setWithData(e.target.checked)}
          />
          {t('database.duplicateWithData')}
        </label>
        {targetAppId !== appId && (
          <p className="text-xs text-content-faint">{t('database.duplicateOtherAppHint')}</p>
        )}
        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded px-3 py-1.5 text-sm text-content-muted hover:bg-surface-muted"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            disabled={run.isPending || target.trim().length === 0}
            data-testid="database-duplicate-run"
            className="rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {t('database.duplicateRun')}
          </button>
        </div>
      </form>
    </div>
  );
}

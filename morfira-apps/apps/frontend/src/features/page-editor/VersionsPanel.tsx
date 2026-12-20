import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';
import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { useEditorStore } from './editor-store.js';

interface VersionEntry {
  id: number;
  version: number;
  created_by: string;
  created_at: string;
  comment: string | null;
}

interface VersionDetail extends VersionEntry {
  snapshot: {
    meta: Record<string, unknown>;
    elements: unknown[];
    layout: unknown;
  };
}

export function VersionsPanel() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const { pageId, load, appId } = useEditorStore();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);

  const { data: versions = [], isLoading } = useQuery({
    queryKey: ['page-versions', pageId],
    queryFn: () => api.get<{ data: VersionEntry[] }>(`/api/admin/pages/${pageId!}/versions`),
    select: (r) => r.data,
    enabled: pageId !== null,
  });

  const { data: detail } = useQuery({
    queryKey: ['page-version-detail', pageId, selectedVersion],
    queryFn: () =>
      api.get<{ data: VersionDetail }>(`/api/admin/pages/${pageId!}/versions/${selectedVersion!}`),
    select: (r) => r.data,
    enabled: pageId !== null && selectedVersion !== null,
  });

  const restoreMutation = useMutation({
    mutationFn: (v: number) =>
      api.post<{ data: { restoredFrom: number; newVersion: number } }>(
        `/api/admin/pages/${pageId!}/versions/${v}/restore`,
        {}
      ),
    onSuccess: async () => {
      await qc.invalidateQueries({ queryKey: ['page-versions', pageId] });
      await qc.invalidateQueries({ queryKey: ['admin-page', pageId] });
      // Reload editor state
      if (pageId && appId) {
        const fresh = await api.get<{ data: Parameters<typeof load>[1] }>(
          `/api/admin/pages/${pageId}`
        );
        load(appId, fresh.data);
      }
    },
  });

  const askRestore = async (version: number) => {
    const ok = await confirm({
      text: t('editor.versions.restoreConfirm', { n: version }),
      confirmLabel: t('editor.versions.restore'),
      tone: 'neutral', // the current state is kept as its own version
    });
    if (ok) restoreMutation.mutate(version);
  };

  if (!pageId) return null;

  return (
    <div className="flex gap-4 h-full overflow-hidden">
      {/* Version list */}
      <div className="w-64 shrink-0 border-r border-gray-200 dark:border-gray-700 overflow-y-auto">
        <div className="p-3 border-b border-gray-100 dark:border-gray-700">
          <p className="text-sm font-semibold text-gray-700 dark:text-gray-200">
            {t('editor.versions.title')}
          </p>
          <p className="text-xs text-gray-400 dark:text-gray-500 mt-0.5">
            {t('editor.versions.last50')}
          </p>
        </div>

        {isLoading ? (
          <div className="space-y-2 p-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-12 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-gray-700">
            {versions.map((v) => (
              <button
                key={v.id}
                onClick={() => setSelectedVersion(v.version)}
                className={[
                  'w-full text-left px-3 py-2.5 hover:bg-gray-50 dark:hover:bg-gray-700 transition-colors',
                  selectedVersion === v.version ? 'bg-blue-50 dark:bg-blue-950/40' : '',
                ].join(' ')}
              >
                <div className="flex items-center justify-between mb-0.5">
                  <span className="text-xs font-semibold text-gray-700 dark:text-gray-200">
                    v{v.version}
                  </span>
                  <span className="text-xs text-gray-400 dark:text-gray-500">
                    {formatDate(v.created_at, locale)}
                  </span>
                </div>
                <p className="text-xs text-gray-500 dark:text-gray-400">{v.created_by}</p>
                {v.comment && (
                  <p className="text-xs text-gray-400 dark:text-gray-500 italic truncate">
                    {v.comment}
                  </p>
                )}
              </button>
            ))}
            {versions.length === 0 && (
              <p className="px-3 py-6 text-xs text-gray-400 dark:text-gray-500 text-center">
                {t('editor.versions.noVersions')}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Detail / diff view */}
      <div className="flex-1 overflow-y-auto p-4">
        {!selectedVersion ? (
          <div className="flex items-center justify-center h-full text-gray-400 dark:text-gray-500 text-sm">
            {t('editor.versions.selectVersion')}
          </div>
        ) : detail ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-gray-900 dark:text-gray-100">
                  {t('editor.versions.version', { n: detail.version })}
                </h3>
                <p className="text-sm text-gray-500 dark:text-gray-400">
                  {formatDate(detail.created_at, locale)} · {detail.created_by}
                  {detail.comment && ` · ${detail.comment}`}
                </p>
              </div>
              <button
                onClick={() => void askRestore(detail.version)}
                disabled={restoreMutation.isPending}
                className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50"
              >
                {restoreMutation.isPending
                  ? t('editor.versions.restoring')
                  : t('editor.versions.restore')}
              </button>
            </div>

            <div className="grid grid-cols-2 gap-4">
              {/* Meta */}
              <SnapshotBlock
                title={t('editor.versions.pageMeta')}
                content={JSON.stringify(detail.snapshot.meta, null, 2)}
              />
              {/* Element count */}
              <div className="bg-gray-50 dark:bg-gray-900 rounded-lg p-3">
                <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-2">
                  {t('editor.versions.elements')}
                </p>
                <p className="text-2xl font-bold text-gray-900 dark:text-gray-100">
                  {detail.snapshot.elements.length}
                </p>
                <div className="mt-2 space-y-1">
                  {(detail.snapshot.elements as Array<{ element_type?: string; ref_name?: string }>)
                    .slice(0, 10)
                    .map((el, i) => (
                      <div
                        key={i}
                        className="flex items-center gap-2 text-xs text-gray-600 dark:text-gray-300"
                      >
                        <span className="bg-gray-200 dark:bg-gray-700 rounded px-1">
                          {el.element_type}
                        </span>
                        {el.ref_name && (
                          <span className="text-gray-400 dark:text-gray-500">{el.ref_name}</span>
                        )}
                      </div>
                    ))}
                  {detail.snapshot.elements.length > 10 && (
                    <p className="text-xs text-gray-400 dark:text-gray-500">
                      {t('editor.versions.moreElements', {
                        count: detail.snapshot.elements.length - 10,
                      })}
                    </p>
                  )}
                </div>
              </div>
            </div>

            <SnapshotBlock
              title={t('editor.versions.layout')}
              content={JSON.stringify(detail.snapshot.layout, null, 2)}
            />
          </div>
        ) : (
          <div className="flex items-center justify-center h-full text-gray-400 dark:text-gray-500 text-sm">
            {t('editor.versions.loadingVersion')}
          </div>
        )}
      </div>
    </div>
  );
}

function SnapshotBlock({ title, content }: { title: string; content: string }) {
  return (
    <div className="bg-gray-50 dark:bg-gray-900 rounded-lg p-3">
      <p className="text-xs font-semibold text-gray-500 dark:text-gray-400 uppercase tracking-wide mb-2">
        {title}
      </p>
      <pre className="text-xs text-gray-700 dark:text-gray-200 overflow-auto max-h-48 font-mono whitespace-pre-wrap">
        {content}
      </pre>
    </div>
  );
}

function formatDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale, {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

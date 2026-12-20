import { useCallback, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { api } from '../../lib/api-client.js';
import { kundenApps } from '../shared/anwender-apps.js';
import type { Application, LocalizableText } from '@morfira/types';
import { CreatePageModal } from './CreatePageModal.js';
import AgentenCockpitKnopf from './AgentenCockpitKnopf.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { descendantIds } from '../page-editor/page-tree.js';
import { usePageText } from '../../lib/page-text.js';
import { appAnzeigeName } from '../shared/app-name.js';

interface AdminPage {
  id: number;
  slug: string;
  parent_id: number | null;
  meta: { title: LocalizableText; pageType?: string };
  is_active: boolean;
  sort_order: number;
}

export function AdminPages({ embedded = false }: { embedded?: boolean } = {}) {
  const { t } = useTranslation();
  const text = usePageText();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { appId?: string; appSlug?: string };
  const appId = params.appId ? parseInt(params.appId, 10) : null;
  const qc = useQueryClient();
  const confirm = useConfirm();

  const [showCreate, setShowCreate] = useState(false);

  // No built-in part of Morfira can be built (ADR 0450) — neither the Core administration nor Knowledge
  // are on offer here (ADR 0452, 0453).
  const { data: appsData } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    select: (r) => kundenApps(r.data),
    staleTime: 60_000,
  });

  const appFromSlug = appsData?.find((a) => a.slug === params.appSlug);
  const currentAppId = appId ?? appFromSlug?.id ?? appsData?.[0]?.id ?? null;

  const { data: pages, isLoading } = useQuery({
    queryKey: ['admin-pages', currentAppId],
    queryFn: () => api.get<{ data: AdminPage[] }>(`/api/admin/apps/${currentAppId}/pages`),
    select: (r) => r.data,
    enabled: currentAppId !== null,
  });

  const deleteMutation = useMutation({
    mutationFn: (pageId: number) => api.delete(`/api/admin/pages/${pageId}`),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-pages', currentAppId] }),
  });

  const duplicateMutation = useMutation({
    mutationFn: (pageId: number) =>
      api.post<{ data: { id: number; slug: string } }>(`/api/admin/pages/${pageId}/duplicate`, {}),
    onSuccess: () => void qc.invalidateQueries({ queryKey: ['admin-pages', currentAppId] }),
  });

  const editPage = (pageId: number) => {
    if (!currentAppId) return;
    void navigate({ to: `/admin/apps/${currentAppId}/pages/${pageId}/edit` });
  };

  // As in the editor's page list: deleting is final and takes the subpages along
  // (cascade via parent_id) — the confirmation says both.
  const handleDelete = useCallback(
    async (page: AdminPage) => {
      const childCount = descendantIds(pages ?? [], page.id).size;
      const ok = await confirm({
        title: t('editor.pageDeleteTitle'),
        text: childCount
          ? t('editor.pageDeleteConfirmWithChildren', {
              title: text(page.meta.title),
              count: childCount,
            })
          : t('editor.pageDeleteConfirm', { title: text(page.meta.title) }),
        confirmLabel: t('common.delete'),
      });
      if (ok) deleteMutation.mutate(page.id);
    },
    [confirm, deleteMutation, pages, t, text]
  );

  const btn = 'px-3 py-1 text-xs rounded-lg transition-colors';
  const columns = useMemo<DataTableColumn<AdminPage>[]>(
    () => [
      {
        id: 'page',
        header: t('admin.colPage'),
        accessor: (page) => text(page.meta.title),
        sortable: true,
        filterable: true,
        cell: (page) => (
          <div className={`min-w-0 ${page.parent_id !== null ? 'pl-6' : ''}`}>
            <p className="font-medium text-content text-sm">{text(page.meta.title)}</p>
            <p className="text-xs text-content-faint">/{page.slug}</p>
          </div>
        ),
      },
      {
        id: 'status',
        header: t('admin.colStatus'),
        accessor: (page) => (page.is_active ? 'active' : 'inactive'),
        sortable: true,
        cell: (page) => (
          <span
            className={`text-xs px-2 py-0.5 rounded-full ${page.is_active ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300' : 'bg-surface-muted text-content-subtle'}`}
          >
            {page.is_active ? t('common.active') : t('common.inactive')}
          </span>
        ),
      },
      {
        id: 'actions',
        header: '',
        align: 'right',
        cell: (page) => (
          <div className="flex gap-1 justify-end">
            <button
              onClick={() => editPage(page.id)}
              className={`${btn} text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40`}
            >
              {t('common.edit')}
            </button>
            <button
              onClick={() => duplicateMutation.mutate(page.id)}
              className={`${btn} text-content-muted hover:bg-surface-muted`}
            >
              {t('common.duplicate')}
            </button>
            <button
              onClick={() => void handleDelete(page)}
              className={`${btn} text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40`}
            >
              {t('common.delete')}
            </button>
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, text, handleDelete]
  );

  if (!currentAppId) {
    return <div className="p-6 text-content-faint text-sm">{t('admin.noAppFound')}</div>;
  }

  const currentApp = appsData?.find((a) => a.id === currentAppId);

  return (
    <div className={embedded ? 'max-w-3xl' : 'p-6 max-w-3xl'}>
      {!embedded && currentApp && (
        <button
          onClick={() => void navigate({ to: '/$appSlug', params: { appSlug: currentApp.slug } })}
          className="mb-4 text-sm text-content-subtle hover:text-content-strong transition-colors"
        >
          {t('admin.backToApp')}
        </button>
      )}
      <div className="flex items-center justify-between mb-6">
        <h1 className="text-xl font-semibold text-content">{t('admin.managePages')}</h1>
        <div className="flex items-center gap-2">
          <AgentenCockpitKnopf
            appId={currentAppId}
            onCreated={(newId) => {
              void qc.invalidateQueries({ queryKey: ['admin-pages', currentAppId] });
              editPage(newId);
            }}
          />
          <button
            onClick={() => setShowCreate(true)}
            className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 transition-colors"
          >
            {t('common.newPage')}
          </button>
        </div>
      </div>

      {/* App switcher */}
      {!embedded && (
        <div className="mb-4 flex gap-2">
          {appsData?.map((app) => (
            <button
              key={app.id}
              onClick={() => void navigate({ to: `/admin/apps/${app.id}/pages` })}
              className={[
                'px-3 py-1.5 rounded-lg text-sm font-medium transition-colors',
                app.id === currentAppId
                  ? 'bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300'
                  : 'text-content-muted hover:bg-surface-muted',
              ].join(' ')}
            >
              {appAnzeigeName(app, t)}
            </button>
          ))}
        </div>
      )}

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-14 bg-surface-muted rounded-lg animate-pulse" />
          ))}
        </div>
      ) : (
        <DataTable
          data={pages ?? []}
          columns={columns}
          getRowId={(page) => String(page.id)}
          emptyText={t('common.noPagesYet')}
          className="h-auto"
        />
      )}

      {showCreate && (
        <CreatePageModal
          appId={currentAppId}
          onCreated={(newId) => {
            setShowCreate(false);
            void qc.invalidateQueries({ queryKey: ['admin-pages', currentAppId] });
            editPage(newId);
          }}
          onClose={() => setShowCreate(false)}
        />
      )}
    </div>
  );
}

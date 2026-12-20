import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { ConnectorFormModal } from './ConnectorFormModal.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import { useConnectionScope } from './connections/scope.js';
import {
  EditGloballyLink,
  GrantedApps,
  InheritedBadge,
  SectionHeader,
} from './connections/section-parts.js';

export interface ConnectorListItem {
  id: number;
  name: string;
  type: string;
  config: {
    host: string;
    port?: number;
    database: string;
    user?: string;
    ssl?: boolean;
    sslRejectUnauthorized?: boolean;
    sslCaCert?: string;
    /** SQL dialect behind a `remote` connector (ADR 0205). */
    dialect?: 'postgres' | 'mysql' | 'mssql';
  };
  secret_ref: string | null;
  is_active: boolean;
  /** Maintained cross-app (`app_id IS NULL`) — in an app only visible, not changeable. */
  is_global?: boolean;
  /** Only at the instance level: apps with a grant for this global connector (ADR 0222). */
  granted_apps?: string[];
}

type TestState = { status: 'ok' | 'error'; message: string } | undefined;

/**
 * “Datenbank” (database) section of the data sources tab: external SQL connections (ADR 0021). Runs in the
 * page's scope (app or cross-app, `useConnectionScope`) — in an app the global entries
 * appear too, but write-protected: they are changed where they are maintained.
 */
export function AdminConnectors() {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const scope = useConnectionScope();

  const [showCreate, setShowCreate] = useState(false);
  const [editItem, setEditItem] = useState<ConnectorListItem | null>(null);
  const [tests, setTests] = useState<Record<number, TestState>>({});

  const { data: connectors, isLoading } = useQuery({
    queryKey: ['admin-connectors', scope.queryKey],
    queryFn: () => api.get<{ data: ConnectorListItem[] }>(`${scope.basePath}/connectors`),
    select: (r) => r.data,
    enabled: scope.ready,
  });

  const invalidate = () =>
    void qc.invalidateQueries({ queryKey: ['admin-connectors', scope.queryKey] });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/connectors/${id}`),
    onSuccess: invalidate,
  });

  const askDelete = async (id: number, name: string) => {
    const ok = await confirm({
      text: t('connectors.deleteConfirm', { name }),
      confirmLabel: t('common.delete'),
    });
    if (ok) deleteMutation.mutate(id);
  };

  const testMutation = useMutation({
    mutationFn: (id: number) =>
      api.post<{ data: { ok: boolean; rows: number } }>(`/api/admin/connectors/${id}/test`, {}),
    onSuccess: (_res, id) =>
      setTests((s) => ({ ...s, [id]: { status: 'ok', message: t('connectors.testOk') } })),
    onError: (err, id) =>
      setTests((s) => ({
        ...s,
        [id]: { status: 'error', message: apiErrorLine(err, t) },
      })),
  });

  const btn = 'px-3 py-1 text-xs rounded-lg transition-colors';
  const columns = useMemo<DataTableColumn<ConnectorListItem>[]>(
    () => [
      {
        id: 'connector',
        header: t('connectors.colConnector'),
        accessor: (c) => c.name,
        sortable: true,
        filterable: true,
        cell: (c) => (
          <div className="min-w-0">
            <p className="font-medium text-content text-sm">
              {c.name} <span className="ml-1 text-xs font-normal text-content-faint">{c.type}</span>
              {c.is_global && !scope.isGlobal && <InheritedBadge />}
            </p>
            <p className="text-xs text-content-faint font-mono truncate">
              {c.config.host}
              {c.config.port ? `:${c.config.port}` : ''}/{c.config.database}
            </p>
            <GrantedApps apps={c.granted_apps} />
          </div>
        ),
      },
      {
        id: 'status',
        header: t('connectors.colStatus'),
        accessor: (c) => (c.is_active ? 'active' : 'inactive'),
        sortable: true,
        cell: (c) =>
          c.is_active ? (
            <span className="text-xs px-2 py-0.5 rounded-full bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300">
              {t('common.active')}
            </span>
          ) : (
            <span className="text-xs px-2 py-0.5 rounded-full bg-surface-muted text-content-subtle">
              {t('common.inactive')}
            </span>
          ),
      },
      {
        id: 'actions',
        header: '',
        align: 'right',
        cell: (c) => (
          <div className="flex gap-1 justify-end">
            <button
              onClick={() => testMutation.mutate(c.id)}
              disabled={testMutation.isPending}
              className={`${btn} text-content-muted hover:bg-surface-muted disabled:opacity-50`}
            >
              {t('connectors.test')}
            </button>
            {/* An inherited entry is only changed where it is maintained — otherwise an
                app would have silently switched the central connection of all other apps. */}
            {c.is_global && !scope.isGlobal ? (
              <EditGloballyLink tab="data-sources" />
            ) : (
              <>
                <button
                  onClick={() => setEditItem(c)}
                  data-testid={`connector-edit-${c.id}`}
                  className={`${btn} text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40`}
                >
                  {t('common.edit')}
                </button>
                <button
                  onClick={() => void askDelete(c.id, c.name)}
                  className={`${btn} text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40`}
                >
                  {t('common.delete')}
                </button>
              </>
            )}
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, testMutation.isPending, scope.isGlobal]
  );

  if (!scope.ready) return <div className="text-sm text-content-faint">{t('common.loading')}</div>;

  return (
    <section>
      <SectionHeader
        title={t('connectors.title')}
        subtitle={t('connectors.subtitle')}
        actionLabel={t('connectors.newConnector')}
        onAction={() => setShowCreate(true)}
        actionTestId="connector-neu"
      />

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-16 bg-surface-muted rounded-lg animate-pulse" />
          ))}
        </div>
      ) : (
        <DataTable
          data={connectors ?? []}
          columns={columns}
          getRowId={(c) => String(c.id)}
          emptyText={t('connectors.empty')}
          className="h-auto"
          renderExpanded={(c) => {
            const test = tests[c.id];
            return test ? (
              <p
                className={`px-4 pb-2 text-xs ${test.status === 'ok' ? 'text-green-600 dark:text-green-400' : 'text-red-500 dark:text-red-400'}`}
              >
                {test.message}
              </p>
            ) : null;
          }}
        />
      )}

      {showCreate && (
        <ConnectorFormModal
          onSaved={() => {
            setShowCreate(false);
            invalidate();
          }}
          onClose={() => setShowCreate(false)}
        />
      )}

      {editItem && (
        <ConnectorFormModal
          connector={editItem}
          onSaved={() => {
            setEditItem(null);
            invalidate();
          }}
          onClose={() => setEditItem(null)}
        />
      )}
    </section>
  );
}

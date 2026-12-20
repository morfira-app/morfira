import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import AdminPageShell from './AdminPageShell.js';

interface AccessRequestRow {
  id: number;
  username: string;
  requested_role: string;
  status: 'pending' | 'approved' | 'denied';
  message: string | null;
  resolved_by: string | null;
  created_at: string;
}

export function AdminAccessRequests() {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const params = useParams({ strict: false }) as { appSlug?: string };

  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
  });
  const appId = apps?.find((a) => a.slug === params.appSlug)?.id;

  const { data: rows = [], isLoading } = useQuery({
    queryKey: ['admin-access-requests', appId],
    queryFn: () =>
      api.get<{ data: AccessRequestRow[] }>(`/api/admin/apps/${appId}/access-requests`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });

  const resolveMutation = useMutation({
    mutationFn: ({ id, approve }: { id: number; approve: boolean }) =>
      api.post(`/api/admin/apps/${appId}/access-requests/${id}/resolve`, { approve }),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['admin-access-requests', appId] });
      // The counter on the menu entry is the same operation — it must not show a completed request
      // until the next `staleTime` window (ADR 0098).
      void qc.invalidateQueries({ queryKey: ['admin-nav-status'] });
    },
  });

  const statusBadge = (s: AccessRequestRow['status']) => {
    const cls =
      s === 'approved'
        ? 'bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300'
        : s === 'denied'
          ? 'bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300'
          : 'bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300';
    return (
      <span className={`rounded px-1.5 py-0.5 text-xs ${cls}`}>
        {t(`accessRequests.status.${s}`)}
      </span>
    );
  };

  const columns: DataTableColumn<AccessRequestRow>[] = [
    {
      id: 'username',
      header: t('accessRequests.colUser'),
      cell: (r) => r.username,
      accessor: (r) => r.username,
      sortable: true,
      filterable: true,
    },
    {
      id: 'role',
      header: t('accessRequests.colRole'),
      cell: (r) => r.requested_role,
      accessor: (r) => r.requested_role,
      sortable: true,
    },
    {
      id: 'status',
      header: t('accessRequests.colStatus'),
      cell: (r) => statusBadge(r.status),
      accessor: (r) => r.status,
      sortable: true,
    },
    {
      id: 'message',
      header: t('accessRequests.colMessage'),
      cell: (r) => <span className="text-content-subtle">{r.message ?? ''}</span>,
    },
    {
      id: 'actions',
      header: '',
      width: 160,
      cell: (r) =>
        r.status === 'pending' ? (
          <div className="flex gap-2">
            <button
              onClick={() => resolveMutation.mutate({ id: r.id, approve: true })}
              className="px-2 py-0.5 text-xs bg-green-600 text-white rounded hover:bg-green-700"
            >
              {t('accessRequests.approve')}
            </button>
            <button
              onClick={() => resolveMutation.mutate({ id: r.id, approve: false })}
              className="px-2 py-0.5 text-xs bg-surface-muted text-content-strong rounded hover:bg-edge-strong"
            >
              {t('accessRequests.deny')}
            </button>
          </div>
        ) : (
          <span className="text-xs text-content-faint">{r.resolved_by ?? ''}</span>
        ),
    },
  ];

  if (!appId) return <p className="text-sm text-content-faint">{t('accessRequests.noApp')}</p>;

  return (
    <AdminPageShell scope="app" intro={t('accessRequests.hint')}>
      {isLoading ? (
        <p className="text-sm text-content-faint">{t('common.loading')}</p>
      ) : (
        <DataTable data={rows} columns={columns} emptyText={t('accessRequests.empty')} />
      )}
    </AdminPageShell>
  );
}

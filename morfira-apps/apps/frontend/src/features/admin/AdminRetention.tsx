import { useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useFormatLocale } from '../../lib/format-locale.js';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { RetentionPolicyFormModal } from './RetentionPolicyFormModal.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import AdminPageShell from './AdminPageShell.js';

/**
 * Deletion concept (“Löschkonzept”, ADR 0045, admin – global): instance-wide table of the retention rules.
 * Per rule: target (app collection or system table), date anchor + period, action, last run —
 * plus a read-only test run (number of due rows) and manual execution with confirmation.
 */
export interface RetentionPolicyItem {
  id: number;
  target_kind: 'records' | 'system';
  app_id: number | null;
  app_name: string | null;
  collection: string | null;
  system_table: string | null;
  date_field: string;
  retention_days: number;
  action: 'delete' | 'archive' | 'anonymize';
  action_config: { fields?: string[]; strategy?: 'null' | 'redact' | 'hash' };
  note: string | null;
  is_active: boolean;
  last_run: {
    started_at: string;
    finished_at: string | null;
    status: string;
    affected: number;
    error: string | null;
  } | null;
}

type RowResult = { kind: 'preview' | 'run'; count: number } | { kind: 'error'; message: string };

export default function AdminRetention() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const confirm = useConfirm();
  const qc = useQueryClient();

  const [showCreate, setShowCreate] = useState(false);
  const [editItem, setEditItem] = useState<RetentionPolicyItem | null>(null);
  const [results, setResults] = useState<Record<number, RowResult>>({});

  const { data: policies, isLoading } = useQuery({
    queryKey: ['admin-retention-policies'],
    queryFn: () => api.get<{ data: RetentionPolicyItem[] }>('/api/admin/retention/policies'),
    select: (r) => r.data,
  });

  const invalidate = () => void qc.invalidateQueries({ queryKey: ['admin-retention-policies'] });

  const setResult = (id: number, result: RowResult) => setResults((s) => ({ ...s, [id]: result }));

  const previewMutation = useMutation({
    mutationFn: (id: number) =>
      api.get<{ data: { count: number } }>(`/api/admin/retention/policies/${id}/preview`),
    onSuccess: (res, id) => setResult(id, { kind: 'preview', count: res.data.count }),
    onError: (err, id) => setResult(id, { kind: 'error', message: apiErrorLine(err, t) }),
  });

  const runMutation = useMutation({
    mutationFn: (id: number) =>
      api.post<{ data: { affected: number } }>(`/api/admin/retention/policies/${id}/run`, {}),
    onSuccess: (res, id) => {
      setResult(id, { kind: 'run', count: res.data.affected });
      invalidate();
    },
    onError: (err, id) => setResult(id, { kind: 'error', message: apiErrorLine(err, t) }),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/retention/policies/${id}`),
    onSuccess: invalidate,
  });

  const actionLabel = (action: RetentionPolicyItem['action']): string =>
    action === 'delete'
      ? t('retention.action_delete')
      : action === 'archive'
        ? t('retention.action_archive')
        : t('retention.action_anonymize');

  const targetLabel = (p: RetentionPolicyItem): string =>
    p.target_kind === 'records'
      ? `${p.app_name ?? `#${p.app_id}`} · ${p.collection ?? ''}`
      : t(`retention.system_${p.system_table}`, { defaultValue: p.system_table ?? '' });

  const askRun = async (policy: RetentionPolicyItem) => {
    const ok = await confirm({
      text: t('retention.runConfirm', { target: targetLabel(policy) }),
      confirmLabel: t('retention.run'),
    });
    if (ok) runMutation.mutate(policy.id);
  };

  const askDelete = async (policy: RetentionPolicyItem) => {
    const ok = await confirm({
      text: t('retention.deleteConfirm', { target: targetLabel(policy) }),
      confirmLabel: t('common.delete'),
    });
    if (ok) deleteMutation.mutate(policy.id);
  };

  const btn = 'px-3 py-1 text-xs rounded-lg transition-colors';
  const columns = useMemo<DataTableColumn<RetentionPolicyItem>[]>(
    () => [
      {
        id: 'target',
        header: t('retention.colTarget'),
        accessor: (p) => targetLabel(p),
        sortable: true,
        filterable: true,
        cell: (p) => (
          <div className="min-w-0">
            <p className="font-medium text-content text-sm">{targetLabel(p)}</p>
            <p className="text-xs text-content-faint truncate">
              {p.note ??
                (p.target_kind === 'records'
                  ? t('retention.targetKind_records')
                  : t('retention.targetKind_system'))}
            </p>
          </div>
        ),
      },
      {
        id: 'rule',
        header: t('retention.colRule'),
        accessor: (p) => p.retention_days,
        sortable: true,
        cell: (p) => (
          <span className="text-sm text-content-strong">
            {t('retention.ruleCell', { days: p.retention_days, field: p.date_field })}
          </span>
        ),
      },
      {
        id: 'action',
        header: t('retention.colAction'),
        accessor: (p) => p.action,
        sortable: true,
        cell: (p) => (
          <span className="text-xs px-2 py-0.5 rounded-full bg-surface-muted text-content-muted">
            {actionLabel(p.action)}
          </span>
        ),
      },
      {
        id: 'status',
        header: t('retention.colStatus'),
        accessor: (p) => (p.is_active ? 'active' : 'inactive'),
        sortable: true,
        cell: (p) =>
          p.is_active ? (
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
        id: 'lastRun',
        header: t('retention.colLastRun'),
        accessor: (p) => p.last_run?.started_at ?? '',
        sortable: true,
        cell: (p) =>
          p.last_run ? (
            <div className="text-xs text-content-subtle">
              <p>{new Date(p.last_run.started_at).toLocaleString(locale)}</p>
              <p className={p.last_run.status === 'error' ? 'text-red-500 dark:text-red-400' : ''}>
                {p.last_run.status === 'error'
                  ? t('retention.lastRunError')
                  : t('retention.lastRunAffected', { count: p.last_run.affected })}
              </p>
            </div>
          ) : (
            <span className="text-xs text-content-faint">{t('retention.lastRunNever')}</span>
          ),
      },
      {
        id: 'actions',
        header: '',
        align: 'right',
        cell: (p) => (
          <div className="flex gap-1 justify-end">
            <button
              onClick={() => previewMutation.mutate(p.id)}
              disabled={previewMutation.isPending}
              className={`${btn} text-content-muted hover:bg-surface-muted disabled:opacity-50`}
            >
              {t('retention.preview')}
            </button>
            <button
              onClick={() => void askRun(p)}
              disabled={runMutation.isPending}
              className={`${btn} text-amber-600 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-950/40 disabled:opacity-50`}
            >
              {t('retention.run')}
            </button>
            <button
              onClick={() => setEditItem(p)}
              className={`${btn} text-blue-600 dark:text-blue-400 hover:bg-blue-50 dark:hover:bg-blue-950/40`}
            >
              {t('common.edit')}
            </button>
            <button
              onClick={() => void askDelete(p)}
              className={`${btn} text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40`}
            >
              {t('common.delete')}
            </button>
          </div>
        ),
      },
    ],
    // eslint-disable-next-line react-hooks/exhaustive-deps
    [t, previewMutation.isPending, runMutation.isPending]
  );

  return (
    <AdminPageShell
      scope="instance"
      intro={t('retention.subtitle')}
      width="wide"
      actions={
        <button
          onClick={() => setShowCreate(true)}
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white transition-colors hover:bg-blue-700"
        >
          {t('retention.newPolicy')}
        </button>
      }
    >
      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-16 animate-pulse rounded-lg bg-surface-muted" />
          ))}
        </div>
      ) : (
        <DataTable
          data={policies ?? []}
          columns={columns}
          getRowId={(p) => String(p.id)}
          emptyText={t('retention.empty')}
          className="h-auto"
          renderExpanded={(p) => {
            const result = results[p.id];
            if (!result) return null;
            if (result.kind === 'error') {
              return (
                <p className="px-4 pb-2 text-xs text-red-500 dark:text-red-400">{result.message}</p>
              );
            }
            return (
              <p className="px-4 pb-2 text-xs text-green-600 dark:text-green-400">
                {result.kind === 'preview'
                  ? t('retention.previewResult', { count: result.count })
                  : t('retention.runResult', { count: result.count })}
              </p>
            );
          }}
        />
      )}

      {showCreate && (
        <RetentionPolicyFormModal
          onSaved={() => {
            setShowCreate(false);
            invalidate();
          }}
          onClose={() => setShowCreate(false)}
        />
      )}

      {editItem && (
        <RetentionPolicyFormModal
          policy={editItem}
          onSaved={() => {
            setEditItem(null);
            invalidate();
          }}
          onClose={() => setEditItem(null)}
        />
      )}
    </AdminPageShell>
  );
}

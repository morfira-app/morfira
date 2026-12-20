import { useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';

import { api } from '../../lib/api-client.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import AdminPageShell from './AdminPageShell.js';

/**
 * Backups (ADR 0046, Admin – Global): status of the daily backup — the backup age is the
 * central metric (a backup whose absence nobody notices does not exist) — plus
 * run log and manual immediate run. While a run is active, the page polls.
 */
interface BackupRun {
  id: number;
  started_at: string;
  finished_at: string | null;
  status: string;
  directory: string | null;
  size_bytes: string | number | null;
  started_by: string | null;
  error: string | null;
}

interface BackupData {
  status: {
    configured: boolean;
    dir: string | null;
    running: boolean;
    keep: number;
    lastSuccessAt: string | null;
    lastRun: BackupRun | null;
  };
  runs: BackupRun[];
}

function formatBytes(value: string | number | null): string {
  const n = typeof value === 'string' ? Number(value) : (value ?? 0);
  if (!n) return '—';
  const units = ['B', 'KB', 'MB', 'GB', 'TB'];
  const i = Math.min(Math.floor(Math.log2(n) / 10), units.length - 1);
  return `${(n / 2 ** (10 * i)).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

export function AdminBackups() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();

  const { data, isLoading } = useQuery({
    queryKey: ['admin-backups'],
    queryFn: () => api.get<{ data: BackupData }>('/api/admin/backups'),
    select: (r) => r.data,
    // While a run is active, follow the outcome live.
    refetchInterval: (query) => (query.state.data?.data.status.running ? 3000 : false),
  });

  const runMutation = useMutation({
    mutationFn: () => api.post('/api/admin/backups/run', {}),
    onSettled: () => void qc.invalidateQueries({ queryKey: ['admin-backups'] }),
  });

  const status = data?.status;
  const ageHours = status?.lastSuccessAt
    ? (Date.now() - new Date(status.lastSuccessAt).getTime()) / 3_600_000
    : null;
  // Daily rhythm + buffer: fresh up to 26 h, warning up to 50 h (one missed day), then alarm.
  const ageTone =
    ageHours === null
      ? 'text-red-600 dark:text-red-400'
      : ageHours < 26
        ? 'text-green-600 dark:text-green-400'
        : ageHours < 50
          ? 'text-amber-600 dark:text-amber-400'
          : 'text-red-600 dark:text-red-400';

  const columns = useMemo<DataTableColumn<BackupRun>[]>(
    () => [
      {
        id: 'startedAt',
        header: t('backup.colStarted'),
        accessor: (r) => r.started_at,
        sortable: true,
        cell: (r) => (
          <span className="text-sm text-content-strong">
            {new Date(r.started_at).toLocaleString(locale)}
          </span>
        ),
      },
      {
        id: 'status',
        header: t('backup.colStatus'),
        accessor: (r) => r.status,
        sortable: true,
        cell: (r) =>
          r.status === 'success' ? (
            <span className="text-xs px-2 py-0.5 rounded-full bg-green-100 dark:bg-green-900/40 text-green-700 dark:text-green-300">
              {t('backup.statusSuccess')}
            </span>
          ) : r.status === 'running' ? (
            <span className="text-xs px-2 py-0.5 rounded-full bg-blue-100 dark:bg-blue-900/40 text-blue-700 dark:text-blue-300">
              {t('backup.statusRunning')}
            </span>
          ) : (
            <span className="text-xs px-2 py-0.5 rounded-full bg-red-100 dark:bg-red-900/40 text-red-700 dark:text-red-300">
              {t('backup.statusError')}
            </span>
          ),
      },
      {
        id: 'directory',
        header: t('backup.colDirectory'),
        accessor: (r) => r.directory ?? '',
        filterable: true,
        cell: (r) => (
          <span className="text-xs font-mono text-content-subtle">{r.directory ?? '—'}</span>
        ),
      },
      {
        id: 'size',
        header: t('backup.colSize'),
        accessor: (r) => Number(r.size_bytes ?? 0),
        sortable: true,
        align: 'right',
        cell: (r) => (
          <span className="text-sm text-content-strong">{formatBytes(r.size_bytes)}</span>
        ),
      },
      {
        id: 'startedBy',
        header: t('backup.colStartedBy'),
        accessor: (r) => r.started_by ?? '',
        cell: (r) => <span className="text-xs text-content-subtle">{r.started_by ?? '—'}</span>,
      },
    ],
    [t, locale]
  );

  return (
    <AdminPageShell
      scope="instance"
      intro={t('backup.subtitle')}
      width="wide"
      actions={
        <button
          onClick={() => runMutation.mutate()}
          disabled={!status?.configured || status.running || runMutation.isPending}
          className="rounded-lg bg-blue-600 px-4 py-2 text-sm text-white transition-colors hover:bg-blue-700 disabled:opacity-50"
        >
          {status?.running ? t('backup.runningNow') : t('backup.runNow')}
        </button>
      }
    >
      {status && !status.configured && (
        <div className="rounded-lg bg-amber-50 p-4 text-sm text-amber-800 dark:bg-amber-950/30 dark:text-amber-300">
          {t('backup.notConfigured')}
        </div>
      )}

      {status?.configured && (
        <div className="mb-6 p-4 rounded-lg bg-surface-muted flex flex-wrap gap-x-10 gap-y-2">
          <div>
            <p className="text-xs text-content-faint">{t('backup.lastSuccess')}</p>
            <p className={`text-sm font-semibold ${ageTone}`}>
              {status.lastSuccessAt
                ? t('backup.ageHours', {
                    time: new Date(status.lastSuccessAt).toLocaleString(locale),
                    hours: Math.round(ageHours ?? 0),
                  })
                : t('backup.never')}
            </p>
          </div>
          <div>
            <p className="text-xs text-content-faint">{t('backup.target')}</p>
            <p className="text-sm font-mono text-content-strong">{status.dir}</p>
          </div>
          <div>
            <p className="text-xs text-content-faint">{t('backup.keep')}</p>
            <p className="text-sm text-content-strong">
              {t('backup.keepValue', { count: status.keep })}
            </p>
          </div>
        </div>
      )}

      {isLoading ? (
        <div className="h-24 bg-surface-muted rounded-lg animate-pulse" />
      ) : (
        <DataTable
          data={data?.runs ?? []}
          columns={columns}
          getRowId={(r) => String(r.id)}
          emptyText={t('backup.empty')}
          className="h-auto"
          renderExpanded={(r) =>
            r.error ? (
              <p className="px-4 pb-2 text-xs text-red-500 dark:text-red-400">{r.error}</p>
            ) : null
          }
        />
      )}
    </AdminPageShell>
  );
}

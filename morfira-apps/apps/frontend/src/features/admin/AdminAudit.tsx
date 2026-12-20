import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import DataTable, { type DataTableColumn } from '../elements/table/DataTable.js';
import AdminPageShell from './AdminPageShell.js';

interface AuditRow {
  id: number;
  username: string;
  action: string;
  object_type: string;
  object_id: string | null;
  created_at: string;
  /** The AI run that made the change (ADR 0120) — the assistant writes under the admin's name. */
  run_id?: number | null;
  /** The human who stands behind the change, and who executed it (ADR 0420). */
  verantwortlich?: string | null;
  ausfuehrend?: string | null;
}

const ACTION_COLOR: Record<string, string> = {
  create: 'bg-green-50 dark:bg-green-950/40 text-green-700 dark:text-green-300',
  update: 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300',
  delete: 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300',
  grant_role: 'bg-violet-50 text-violet-700',
  revoke_role: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300',
};

export function AdminAudit() {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const params = useParams({ strict: false }) as { appSlug?: string };

  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
  });
  const app = apps?.find((a) => a.slug === params.appSlug);
  const appId = app?.id;

  const { data: rows, isLoading } = useQuery({
    queryKey: ['admin-audit', appId],
    queryFn: () => api.get<{ data: AuditRow[] }>(`/api/admin/apps/${appId}/audit`),
    select: (r) => r.data,
    enabled: appId !== undefined,
  });

  const columns = useMemo<DataTableColumn<AuditRow>[]>(
    () => [
      {
        id: 'when',
        header: t('audit.when'),
        accessor: (r) => r.created_at,
        sortable: true,
        cell: (r) => (
          <span className="text-xs text-content-subtle whitespace-nowrap">
            {new Date(r.created_at).toLocaleString(locale)}
          </span>
        ),
      },
      {
        id: 'user',
        header: t('audit.user'),
        accessor: (r) => r.username,
        sortable: true,
        filterable: true,
        // An assistant run writes under the admin's name; without the addition every
        // AI change read like one made by hand (demo finding L13).
        cell: (r) =>
          r.run_id ? (
            <span>
              {r.username}{' '}
              <span className="text-xs text-content-faint">
                · {t('audit.byAiRun', { runId: r.run_id })}
              </span>
            </span>
          ) : (
            r.username
          ),
      },
      {
        // Who stands behind it (ADR 0420) — for a human, themselves; for an agent, workflow or
        // schedule job, the human behind it. Empty means: No entry point named them.
        id: 'verantwortlich',
        header: t('audit.verantwortlich'),
        accessor: (r) => r.verantwortlich ?? '',
        sortable: true,
        filterable: true,
        cell: (r) =>
          r.verantwortlich ? (
            <span>
              {r.verantwortlich}
              {r.ausfuehrend && r.ausfuehrend !== 'mensch' ? (
                <span className="text-xs text-content-faint">
                  {' '}
                  · {t(`audit.ausfuehrend.${r.ausfuehrend}`, { defaultValue: r.ausfuehrend })}
                </span>
              ) : null}
            </span>
          ) : (
            <span className="text-xs text-content-faint">{t('audit.keinVerantwortlicher')}</span>
          ),
      },
      {
        id: 'action',
        header: t('audit.action'),
        accessor: (r) => r.action,
        sortable: true,
        filterable: true,
        cell: (r) => (
          <span
            className={`text-[11px] px-1.5 py-0.5 rounded ${ACTION_COLOR[r.action] ?? 'bg-surface-muted text-content-muted'}`}
          >
            {r.action}
          </span>
        ),
      },
      {
        id: 'object',
        header: t('audit.object'),
        accessor: (r) => `${r.object_type}${r.object_id ?? ''}`,
        filterable: true,
        cell: (r) => (
          <span className="text-xs font-mono text-content-subtle">
            {r.object_type}
            {r.object_id ? `#${r.object_id}` : ''}
          </span>
        ),
      },
    ],
    [t, locale]
  );

  if (!app) return <p className="text-sm text-content-faint">{t('common.loading')}</p>;

  return (
    <AdminPageShell scope="app" intro={t('audit.intro')}>
      {isLoading ? (
        <div className="space-y-1.5">
          {Array.from({ length: 5 }).map((_, i) => (
            <div key={i} className="h-9 animate-pulse rounded bg-surface-muted" />
          ))}
        </div>
      ) : (
        <DataTable
          data={rows ?? []}
          columns={columns}
          getRowId={(r) => String(r.id)}
          pageSize={25}
          compact
          emptyText={t('audit.empty')}
          className="max-h-[70vh]"
        />
      )}
    </AdminPageShell>
  );
}

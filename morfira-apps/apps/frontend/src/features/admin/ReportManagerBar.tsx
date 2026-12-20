import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';

interface ReportListItem {
  id: number;
  name: string;
  description: string | null;
  is_active: boolean;
}

interface Props {
  appId: number;
  appSlug: string;
  currentReportId: number | null;
  isDirty: boolean;
}

/**
 * Left-hand report list integrated into the report editor (analogous to `WorkflowManagerBar`):
 * select an existing report, create a new one, or delete — all without leaving the editor page.
 */
export function ReportManagerBar({ appId, appSlug, currentReportId, isDirty }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();

  const { data: reports, isLoading } = useQuery({
    queryKey: ['admin-reports', appId],
    queryFn: () => api.get<{ data: ReportListItem[] }>(`/api/admin/apps/${appId}/reports`),
    select: (r) => r.data,
  });

  const invalidate = () => void qc.invalidateQueries({ queryKey: ['admin-reports', appId] });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/reports/${id}`),
    onSuccess: (_res, id) => {
      invalidate();
      if (id === currentReportId) openNew();
    },
  });

  const guard = async () =>
    !isDirty || (await confirm({ text: t('reports.discardConfirm'), tone: 'neutral' }));

  const openNew = () => {
    void navigate({ to: '/$appSlug/admin/reports', params: { appSlug } });
  };
  const openNewGuarded = async () => {
    if (await guard()) openNew();
  };
  const open = async (id: number) => {
    if (id === currentReportId) return;
    if (!(await guard())) return;
    void navigate({
      to: '/$appSlug/admin/reports/$reportId',
      params: { appSlug, reportId: String(id) },
    });
  };

  const askDelete = async (report: ReportListItem) => {
    const ok = await confirm({
      text: t('reports.deleteConfirm', { name: report.name }),
      confirmLabel: t('common.delete'),
    });
    if (ok) deleteMutation.mutate(report.id);
  };

  return (
    <div className="flex h-full flex-col">
      <div className="flex shrink-0 items-center justify-between border-b border-gray-100 dark:border-gray-700 px-3 py-1.5">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          {t('reports.title')}
        </h3>
        <button
          onClick={() => void openNewGuarded()}
          className="rounded px-2 py-0.5 text-xs font-medium text-blue-600 dark:text-blue-400 transition-colors hover:bg-blue-50 dark:hover:bg-blue-950/40 hover:text-blue-700 dark:hover:text-blue-300"
        >
          {t('reports.newReport')}
        </button>
      </div>

      <div className="min-h-0 flex-1 space-y-1 overflow-y-auto p-2">
        {isLoading &&
          Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-9 animate-pulse rounded bg-gray-100 dark:bg-gray-700" />
          ))}

        {!isLoading && currentReportId === null && (
          <div className="rounded-lg border border-blue-400 bg-blue-50 dark:bg-blue-950/40 px-2 py-1.5 text-sm text-blue-700 dark:text-blue-300">
            {t('reports.createTitle')}
          </div>
        )}

        {!isLoading && (reports?.length ?? 0) === 0 && currentReportId !== null && (
          <p className="py-1 text-center text-xs text-gray-400 dark:text-gray-500">
            {t('reports.empty')}
          </p>
        )}

        {reports?.map((r) => (
          <div
            key={r.id}
            onClick={() => void open(r.id)}
            className={[
              'group cursor-pointer rounded-lg border text-sm transition-colors',
              r.id === currentReportId
                ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/40'
                : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-gray-300 dark:hover:border-gray-600',
              !r.is_active ? 'opacity-60' : '',
            ].join(' ')}
          >
            <div className="flex items-center gap-1 px-2 py-1.5">
              <span className="min-w-0 flex-1">
                <span
                  className={`block truncate ${r.id === currentReportId ? 'font-medium text-blue-700 dark:text-blue-300' : 'text-gray-700 dark:text-gray-200'}`}
                >
                  {r.name}
                </span>
              </span>
              <div
                className="flex items-center gap-0.5 opacity-0 transition-opacity group-hover:opacity-100"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  onClick={() => void askDelete(r)}
                  title={t('common.delete')}
                  className="flex h-5 w-5 items-center justify-center rounded text-xs text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 hover:text-red-600 dark:hover:text-red-400"
                >
                  ×
                </button>
              </div>
            </div>
          </div>
        ))}
      </div>
    </div>
  );
}

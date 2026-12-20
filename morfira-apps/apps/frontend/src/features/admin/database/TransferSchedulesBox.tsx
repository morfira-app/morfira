import { useQuery } from '@tanstack/react-query';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';

import { api } from '../../../lib/api-client.js';

export interface TransferSchedule {
  workflowId: number;
  name: string;
  collection: string;
  mode: 'upsert' | 'replace';
  cronExpression: string | null;
  isActive: boolean;
  lastRun: {
    status: string;
    startedAt: string;
    finishedAt: string | null;
    error: string | null;
  } | null;
}

/** The syncs that write into a table (ADR 0242). */
export function useTransferSchedules(appId: number, collection: string) {
  return useQuery({
    queryKey: ['database-transfer-schedules', appId, collection],
    queryFn: () =>
      api.get<{ data: TransferSchedule[] }>(
        `/api/admin/apps/${appId}/db/transfer/schedules?collection=${encodeURIComponent(collection)}`
      ),
    select: (r) => r.data,
    staleTime: 30_000,
  });
}

/**
 * “Regelmäßiger Abgleich” (regular sync) in the “Struktur” (structure) tab (ADR 0242): which workflows fill this table from an
 * external source, when they run and how the last run went. A failed sync
 * should stand out here, not only once someone notices outdated numbers.
 */
export default function TransferSchedulesBox({
  appId,
  collection,
}: {
  appId: number;
  collection: string;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const { data } = useTransferSchedules(appId, collection);
  if (!data || data.length === 0) return null;
  return (
    <section
      className="mt-4 rounded border border-edge bg-surface-sunken p-3 text-sm"
      data-testid="database-transfer-schedules"
    >
      <h3 className="mb-2 text-xs font-semibold uppercase tracking-wide text-content-muted">
        {t('database.schedule.boxTitle')}
      </h3>
      <ul className="space-y-1.5">
        {data.map((s) => {
          const failed = s.lastRun?.status === 'error' || s.lastRun?.status === 'aborted';
          return (
            <li key={s.workflowId} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
              {/* Workflows are instance-wide — their editor lives app-less (ADR 0434). */}
              <Link
                to="/admin-global/workflows/$workflowId"
                params={{ workflowId: String(s.workflowId) }}
                className="font-medium text-blue-600 hover:underline dark:text-blue-400"
              >
                {s.name}
              </Link>
              <span className="font-mono text-xs text-content-muted">
                {s.cronExpression ?? t('database.schedule.noCron')}
              </span>
              <span className="text-xs text-content-muted">
                {t(`database.transferMode${s.mode === 'replace' ? 'Replace' : 'Upsert'}`)}
              </span>
              {!s.isActive && (
                <span className="text-xs text-content-faint">
                  {t('database.schedule.inactive')}
                </span>
              )}
              <span
                className={`text-xs ${
                  failed ? 'text-red-600 dark:text-red-400' : 'text-content-muted'
                }`}
                data-testid={`database-transfer-schedule-last-${s.workflowId}`}
              >
                {s.lastRun
                  ? t(
                      `database.schedule.last_${failed ? 'failed' : s.lastRun.status === 'success' ? 'ok' : 'running'}`,
                      {
                        at: new Date(s.lastRun.startedAt).toLocaleString(locale),
                      }
                    )
                  : t('database.schedule.neverRun')}
              </span>
              {failed && s.lastRun?.error && (
                <span className="basis-full text-xs text-red-600 dark:text-red-400">
                  {s.lastRun.error}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </section>
  );
}

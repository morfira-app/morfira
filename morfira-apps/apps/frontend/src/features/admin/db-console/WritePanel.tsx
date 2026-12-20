import { useEffect, useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle, Ban } from 'lucide-react';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';

interface WritePlan {
  kind: 'insert' | 'update' | 'delete';
  table: string;
  allRows: boolean;
  snapshot: boolean;
  rowCount: number;
  snapshotId?: number;
}

interface Props {
  appId: number;
  sql: string;
  onDone: (message: string) => void;
}

/**
 * Writing in the console (ADR 0238): the **preview** first — the statement runs as the app's write role
 * and is rolled back, so the number is exact —, then run. If it hits all
 * rows, the table name must be typed; before every overwrite or delete the
 * table goes into the trash.
 */
export default function WritePanel({ appId, sql, onDone }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [plan, setPlan] = useState<WritePlan | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [typed, setTyped] = useState('');
  const url = `/api/admin/apps/${appId}/db/write`;

  const preview = useMutation({
    mutationFn: () => api.post<{ data: WritePlan }>(url, { sql, dryRun: true }),
    onSuccess: (res) => setPlan(res.data),
    onError: (err: unknown) => setError(apiErrorLine(err, t)),
  });
  useEffect(() => {
    setPlan(null);
    setError(null);
    setTyped('');
    preview.mutate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [sql, appId]);

  const run = useMutation({
    mutationFn: () =>
      api.post<{ data: WritePlan }>(url, {
        sql,
        ...(plan?.allRows ? { confirmTable: typed.trim() } : {}),
      }),
    onSuccess: (res) => {
      for (const key of ['admin-records-collections', 'record-preview', 'database-snapshots']) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
      onDone(
        [
          t('dbConsole.write.done', { count: res.data.rowCount, table: res.data.table }),
          res.data.snapshotId !== undefined ? t('database.snapshotHint') : '',
        ]
          .filter(Boolean)
          .join(' ')
      );
    },
    onError: (err: unknown) => setError(apiErrorLine(err, t)),
  });

  const confirmed = !plan?.allRows || typed.trim() === plan.table;
  return (
    <div className="space-y-2 text-sm" data-testid="db-console-write">
      {preview.isPending && (
        <p className="text-content-subtle">{t('dbConsole.write.previewing')}</p>
      )}
      {error && (
        <p className="flex items-start gap-2 rounded border border-red-300 bg-red-50 p-3 text-red-800 dark:border-red-700 dark:bg-red-900/20 dark:text-red-300">
          <Ban className="mt-0.5 h-4 w-4 shrink-0" />
          {error}
        </p>
      )}
      {plan && (
        <div className="space-y-2 rounded border border-edge p-3">
          <p className="font-medium text-content" data-testid="db-console-write-count">
            {t(`dbConsole.write.kind_${plan.kind}`, { table: plan.table, count: plan.rowCount })}
          </p>
          {plan.snapshot && (
            <p className="text-xs text-content-muted">{t('dbConsole.write.snapshotNote')}</p>
          )}
          {plan.allRows && (
            <div className="space-y-1 rounded border border-red-300 bg-red-50 p-2 dark:border-red-700 dark:bg-red-900/20">
              <p className="flex items-start gap-2 text-red-800 dark:text-red-300">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                {t('dbConsole.write.allRows', { table: plan.table })}
              </p>
              <input
                data-testid="db-console-write-confirm"
                value={typed}
                onChange={(e) => setTyped(e.target.value)}
                placeholder={plan.table}
                className="w-full rounded border border-edge bg-surface px-2 py-1 font-mono text-sm text-content"
              />
            </div>
          )}
          <button
            type="button"
            data-testid="db-console-write-run"
            disabled={!confirmed || run.isPending}
            onClick={() => {
              setError(null);
              run.mutate();
            }}
            className={`rounded px-3 py-1.5 text-sm text-white disabled:opacity-50 ${
              plan.kind === 'insert' && !plan.allRows
                ? 'bg-blue-600 hover:bg-blue-700'
                : 'bg-red-600 hover:bg-red-700'
            }`}
          >
            {t('dbConsole.write.run', { count: plan.rowCount })}
          </button>
        </div>
      )}
    </div>
  );
}

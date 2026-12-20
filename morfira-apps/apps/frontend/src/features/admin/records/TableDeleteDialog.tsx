import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { AlertTriangle } from 'lucide-react';

import { apiErrorLine } from '../../../lib/api-error-text.js';
import { api } from '../../../lib/api-client.js';
import { dependentQueriesOf, type DependentQueries } from '../../../lib/schema-loss.js';
import DependentQueriesDialog from './DependentQueriesDialog.js';

/**
 * Remove a table completely — records and schema.
 *
 * The dialog first names what disappears, and with existing records demands the
 * table name as confirmation. That is no decoration: the operation cannot be undone,
 * and the row it is opened from looks confusingly like the neighboring row.
 */

interface Props {
  appId: number;
  collection: string;
  recordCount: number;
  hasSchema: boolean;
  onDeleted: (result: { deletedRecords: number; snapshotId?: number }) => void;
  onClose: () => void;
}

export default function TableDeleteDialog({
  appId,
  collection,
  recordCount,
  hasSchema,
  onDeleted,
  onClose,
}: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const [typed, setTyped] = useState('');
  const [error, setError] = useState('');
  // Saved queries on this table (ADR 0219) — only go away too after an explicit choice.
  const [deps, setDeps] = useState<DependentQueries | null>(null);

  const deleteMutation = useMutation({
    mutationFn: (dropQueries: boolean) =>
      api.delete<{ data: { deletedRecords: number; schemaRemoved: boolean; snapshotId?: number } }>(
        `/api/admin/apps/${appId}/records/collections/${encodeURIComponent(collection)}${
          dropQueries ? '?dependentQueries=drop' : ''
        }`
      ),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['admin-saved-queries', appId] });
      void qc.invalidateQueries({ queryKey: ['sql-schema', appId] });
      void qc.invalidateQueries({ queryKey: ['admin-records-collections', appId] });
      void qc.invalidateQueries({ queryKey: ['admin-records-schemas', appId] });
      void qc.invalidateQueries({ queryKey: ['token-catalog', appId] });
      onDeleted(res.data);
    },
    onError: (err: unknown) => {
      const found = dependentQueriesOf(err);
      if (found) {
        setDeps(found);
        return;
      }
      setError(apiErrorLine(err, t));
    },
  });

  // Without records there is nothing to lose — there a click suffices.
  const needsTyping = recordCount > 0;
  const confirmed = !needsTyping || typed.trim() === collection;

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <div className="w-full max-w-md rounded-xl bg-surface p-6 shadow-2xl">
        <div className="mb-3 flex items-center gap-2">
          <AlertTriangle className="h-5 w-5 text-red-600 dark:text-red-400" />
          <h3 className="text-base font-semibold text-content">
            {t('records.deleteTableTitle', { collection })}
          </h3>
        </div>

        <ul className="mb-4 list-inside list-disc space-y-1 text-sm text-content-muted">
          <li>{t('records.deleteRecords', { count: recordCount })}</li>
          {hasSchema && <li>{t('records.deleteSchemaLine')}</li>}
          <li>{t('records.deleteHistoryKept')}</li>
        </ul>

        {needsTyping && (
          <label className="mb-4 flex flex-col gap-1">
            <span className="text-xs text-content-subtle">
              {t('records.deleteConfirmHint', { collection })}
            </span>
            <input
              type="text"
              value={typed}
              autoFocus
              onChange={(e) => setTyped(e.target.value)}
              className="rounded border border-edge bg-surface px-2 py-1.5 font-mono text-sm text-content focus:outline-none focus:ring-1 focus:ring-red-400"
            />
          </label>
        )}

        {error && <p className="mb-2 text-sm text-red-600 dark:text-red-400">{error}</p>}

        <div className="flex justify-end gap-3">
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-4 py-2 text-sm text-content-muted hover:bg-surface-muted"
          >
            {t('common.cancel')}
          </button>
          <button
            type="button"
            onClick={() => {
              setError('');
              deleteMutation.mutate(false);
            }}
            disabled={!confirmed || deleteMutation.isPending}
            className="rounded-lg bg-red-600 px-4 py-2 text-sm text-white hover:bg-red-700 disabled:opacity-50"
          >
            {deleteMutation.isPending ? t('records.deleting') : t('records.deleteTable')}
          </button>
        </div>
      </div>
      {deps && (
        <DependentQueriesDialog
          deps={deps}
          pending={deleteMutation.isPending}
          onCancel={() => setDeps(null)}
          onChoose={() => {
            setDeps(null);
            deleteMutation.mutate(true);
          }}
        />
      )}
    </div>
  );
}

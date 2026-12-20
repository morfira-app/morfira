import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { RotateCcw } from 'lucide-react';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';

type DiffKind = 'changed' | 'missing' | 'added';

interface SnapshotDiff {
  collection: string;
  counts: { same: number; changed: number; missing: number; added: number };
  rows: Array<{
    recordKey: string;
    kind: DiffKind;
    fields: Array<{ field: string; before: unknown; now: unknown }>;
  }>;
  truncated: boolean;
}

interface Props {
  appId: number;
  snapshotId: number;
  onMessage: (text: string, ok: boolean) => void;
}

const show = (v: unknown) =>
  v === null || v === undefined ? '∅' : typeof v === 'string' ? v : JSON.stringify(v);

/**
 * Comparison of a snapshot with today (ADR 0240): what has been changed, deleted or newly
 * added since — per row with the fields that differ. Selected rows can be restored
 * to the snapshot's state; before that, the table goes into the trash.
 */
export default function SnapshotCompare({ appId, snapshotId, onMessage }: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const { data, isLoading, error } = useQuery({
    queryKey: ['snapshot-compare', appId, snapshotId],
    queryFn: () =>
      api.get<{ data: SnapshotDiff }>(`/api/admin/apps/${appId}/snapshots/${snapshotId}/compare`),
    select: (r) => r.data,
  });
  const restore = useMutation({
    mutationFn: (keys: string[]) =>
      api.post<{ data: { written: number; deleted: number } }>(
        `/api/admin/apps/${appId}/snapshots/${snapshotId}/restore-rows`,
        { recordKeys: keys }
      ),
    onSuccess: (res) => {
      setPicked(new Set());
      for (const key of [
        'snapshot-compare',
        'database-snapshots',
        'admin-records-collections',
        'record-preview',
      ]) {
        void qc.invalidateQueries({ queryKey: [key] });
      }
      onMessage(
        `${t('database.compare.restored', { written: res.data.written, deleted: res.data.deleted })} ${t(
          'database.snapshotHint'
        )}`,
        true
      );
    },
    onError: (err: unknown) => onMessage(apiErrorLine(err, t), false),
  });

  if (isLoading) return <p className="text-sm text-content-subtle">{t('common.loading')}</p>;
  if (error || !data)
    return <p className="text-sm text-red-600 dark:text-red-400">{apiErrorLine(error, t)}</p>;
  const toggle = (key: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(key)) next.delete(key);
      else next.add(key);
      return next;
    });
  const all = data.rows.map((r) => r.recordKey);
  return (
    <div className="space-y-2 text-sm" data-testid="database-snapshot-compare">
      <p className="text-content-muted" data-testid="database-compare-counts">
        {t('database.compare.counts', data.counts)}
      </p>
      {data.rows.length > 0 && (
        <>
          <div className="flex items-center gap-2 text-xs">
            <button
              type="button"
              onClick={() => setPicked(picked.size === all.length ? new Set() : new Set(all))}
              className="rounded border border-edge px-2 py-0.5 text-content hover:bg-surface-muted"
            >
              {picked.size === all.length ? t('database.compare.none') : t('database.compare.all')}
            </button>
            {data.truncated && (
              <span className="text-content-faint">
                {t('database.compare.truncated', { count: data.rows.length })}
              </span>
            )}
          </div>
          <ul className="max-h-80 space-y-1 overflow-y-auto">
            {data.rows.map((r) => (
              <li key={r.recordKey} className="rounded border border-edge px-2 py-1.5">
                <label className="flex items-start gap-2">
                  <input
                    type="checkbox"
                    className="mt-1"
                    data-testid={`database-compare-pick-${r.recordKey}`}
                    checked={picked.has(r.recordKey)}
                    onChange={() => toggle(r.recordKey)}
                  />
                  <span className="min-w-0 flex-1">
                    <span className="font-mono text-content">{r.recordKey}</span>{' '}
                    <span
                      className={`text-xs ${
                        r.kind === 'missing'
                          ? 'text-red-600 dark:text-red-400'
                          : r.kind === 'added'
                            ? 'text-blue-600 dark:text-blue-400'
                            : 'text-amber-700 dark:text-amber-400'
                      }`}
                    >
                      {t(`database.compare.kind_${r.kind}`)}
                    </span>
                    {r.kind === 'changed' && (
                      <span className="block text-xs text-content-muted">
                        {r.fields.map((f) => (
                          <span key={f.field} className="mr-3 inline-block">
                            <span className="font-mono">{f.field}</span>: {show(f.before)} →{' '}
                            {show(f.now)}
                          </span>
                        ))}
                      </span>
                    )}
                  </span>
                </label>
              </li>
            ))}
          </ul>
          <button
            type="button"
            data-testid="database-compare-restore"
            disabled={picked.size === 0 || restore.isPending}
            onClick={async () => {
              const ok = await confirm({
                text: t('database.compare.restoreConfirm', {
                  count: picked.size,
                  table: data.collection,
                }),
                confirmLabel: t('database.compare.restore'),
              });
              if (ok) restore.mutate([...picked]);
            }}
            className="flex items-center gap-1 rounded bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
          >
            <RotateCcw className="h-4 w-4" />
            {t('database.compare.restoreCount', { count: picked.size })}
          </button>
          <p className="text-[11px] text-content-faint">{t('database.compare.hint')}</p>
        </>
      )}
    </div>
  );
}

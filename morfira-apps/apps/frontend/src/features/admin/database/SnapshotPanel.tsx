import { useState } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { RotateCcw, Trash2 } from 'lucide-react';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import { restoreTargetName, type SnapshotInfo } from './database-model.js';
import SnapshotCompare from './SnapshotCompare.js';

/** `morfira-20261006-020000` → time of the backup. */
function backupDate(name: string): string {
  const m = /(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})(\d{2})$/.exec(name);
  if (!m) return name;
  return new Date(+m[1]!, +m[2]! - 1, +m[3]!, +m[4]!, +m[5]!, +m[6]!).toISOString();
}

interface Props {
  appId: number;
  snapshot: SnapshotInfo;
  takenNames: ReadonlySet<string>;
  onRestored: (collection: string) => void;
  onDeselect: () => void;
  onMessage: (text: string, ok: boolean) => void;
}

/**
 * A snapshot from the trash (ADR 0232): what it is, how long it lies there — and the way
 * back. It is always restored as a **new** table under a free name; the server never overwrites
 * an existing table. The old name is suggested if it is free.
 */
export default function SnapshotPanel({
  appId,
  snapshot,
  takenNames,
  onRestored,
  onDeselect,
  onMessage,
}: Props) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [target, setTarget] = useState(() => restoreTargetName(snapshot.collection, takenNames));

  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['database-snapshots', appId] });
    void qc.invalidateQueries({ queryKey: ['admin-records-collections', appId] });
    void qc.invalidateQueries({ queryKey: ['admin-records-schemas', appId] });
    void qc.invalidateQueries({ queryKey: ['database-introspection'] });
    void qc.invalidateQueries({ queryKey: ['sql-schema', appId] });
  };

  const restore = useMutation({
    mutationFn: () =>
      api.post<{ data: { collection: string; rowCount: number } }>(
        `/api/admin/apps/${appId}/snapshots/${snapshot.id}/restore`,
        { target: target.trim() }
      ),
    onSuccess: (res) => {
      refresh();
      onMessage(
        t('database.snapshotRestored', {
          collection: res.data.collection,
          count: res.data.rowCount,
        }),
        true
      );
      onRestored(res.data.collection);
    },
    onError: (err: unknown) => onMessage(apiErrorLine(err, t), false),
  });

  const remove = useMutation({
    mutationFn: () => api.delete(`/api/admin/apps/${appId}/snapshots/${snapshot.id}`),
    onSuccess: () => {
      refresh();
      onMessage(t('database.snapshotDeleted'), true);
      onDeselect();
    },
    onError: (err: unknown) => onMessage(apiErrorLine(err, t), false),
  });

  const date = (iso: string) => new Date(iso).toLocaleString(locale);

  return (
    <section
      className="flex h-full min-h-0 flex-col rounded border border-edge bg-surface"
      data-testid="database-snapshot"
    >
      <header className="border-b border-edge px-4 py-3">
        <h2 className="font-mono text-sm font-semibold text-content">{snapshot.collection}</h2>
        <p className="text-xs text-content-subtle">
          {snapshot.reason === 'backup' && snapshot.source
            ? t('database.backup.fromBackup', { date: date(backupDate(snapshot.source)) })
            : t(`database.snapshotReason.${snapshot.reason}`)}{' '}
          · {date(snapshot.createdAt)}
          {snapshot.createdBy ? ` · ${snapshot.createdBy}` : ''}
        </p>
      </header>
      <div className="space-y-4 px-4 py-3 text-sm">
        <p className="text-content-muted">
          {t('database.snapshotContent', {
            count: snapshot.rowCount,
            fields: snapshot.fieldCount,
            until: date(snapshot.expiresAt),
          })}
        </p>
        <form
          className="space-y-2"
          onSubmit={(e) => {
            e.preventDefault();
            restore.mutate();
          }}
        >
          <label className="block text-xs font-medium text-content-muted" htmlFor="snapshot-target">
            {t('database.snapshotTarget')}
          </label>
          <div className="flex flex-wrap items-center gap-2">
            <input
              id="snapshot-target"
              data-testid="database-snapshot-target"
              value={target}
              onChange={(e) => setTarget(e.target.value)}
              className="w-72 rounded border border-edge bg-surface px-2 py-1 font-mono text-sm text-content"
            />
            <button
              type="submit"
              disabled={restore.isPending || target.trim().length === 0}
              data-testid="database-snapshot-restore"
              className="flex items-center gap-1 rounded bg-blue-600 px-3 py-1 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
            >
              <RotateCcw className="h-4 w-4" />
              {t('database.snapshotRestore')}
            </button>
          </div>
          <p className="text-[11px] text-content-faint">{t('database.snapshotTargetHint')}</p>
        </form>
        {/* If the table exists today, the state can be compared and restored row by row
            (ADR 0240) — for every snapshot, not only one from the backup. */}
        {takenNames.has(snapshot.collection) && (
          <section className="space-y-2 border-t border-edge pt-3">
            <h3 className="text-xs font-semibold uppercase tracking-wide text-content-muted">
              {t('database.compare.title', { collection: snapshot.collection })}
            </h3>
            <SnapshotCompare appId={appId} snapshotId={snapshot.id} onMessage={onMessage} />
          </section>
        )}
        <button
          type="button"
          onClick={async () => {
            const ok = await confirm({
              text: t('database.snapshotDeleteConfirm', { collection: snapshot.collection }),
              confirmLabel: t('common.delete'),
            });
            if (ok) remove.mutate();
          }}
          disabled={remove.isPending}
          className="flex items-center gap-1 rounded border border-edge px-2 py-1 text-sm text-red-600 hover:bg-red-50 disabled:opacity-50 dark:text-red-400 dark:hover:bg-red-900/20"
        >
          <Trash2 className="h-4 w-4" />
          {t('database.snapshotDelete')}
        </button>
      </div>
    </section>
  );
}

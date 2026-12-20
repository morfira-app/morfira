import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';

import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { formatBytes } from '../records/read-file-content.js';

interface BackupInfo {
  name: string;
  createdAt: string;
  sizeBytes: number;
}

interface Props {
  appId: number;
  collection: string;
  onLoaded: (snapshotId: number) => void;
  onClose: () => void;
}

/**
 * “Aus Sicherung holen” (fetch from backup) (ADR 0240): the table as it stood in a nightly backup goes
 * into the trash — the table itself stays untouched. There it is compared and chosen from.
 */
export default function BackupLoadDialog({ appId, collection, onLoaded, onClose }: Props) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const [name, setName] = useState('');
  const [error, setError] = useState<string | null>(null);
  const { data: backups, isLoading } = useQuery({
    queryKey: ['database-backups', appId],
    queryFn: () => api.get<{ data: BackupInfo[] }>(`/api/admin/apps/${appId}/db/backups`),
    select: (r) => r.data,
  });
  const chosen = name || backups?.[0]?.name || '';
  const load = useMutation({
    mutationFn: () =>
      api.post<{ data: { snapshotId: number; rowCount: number } }>(
        `/api/admin/apps/${appId}/db/backups/${encodeURIComponent(chosen)}/load`,
        { collection }
      ),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['database-snapshots', appId] });
      onLoaded(res.data.snapshotId);
    },
    onError: (err: unknown) => setError(apiErrorLine(err, t)),
  });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4">
      <form
        className="w-full max-w-md space-y-3 rounded-lg border border-edge bg-surface p-5 shadow-xl"
        data-testid="database-backup-load"
        onSubmit={(e) => {
          e.preventDefault();
          setError(null);
          load.mutate();
        }}
      >
        <h2 className="text-sm font-semibold text-content">
          {t('database.backup.title', { collection })}
        </h2>
        {isLoading ? (
          <p className="text-sm text-content-subtle">{t('common.loading')}</p>
        ) : (backups ?? []).length === 0 ? (
          <p className="text-sm text-content-muted">{t('database.backup.none')}</p>
        ) : (
          <label className="block space-y-1 text-sm">
            <span className="text-xs text-content-muted">{t('database.backup.pick')}</span>
            <select
              data-testid="database-backup-pick"
              value={chosen}
              onChange={(e) => setName(e.target.value)}
              className="w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content"
            >
              {(backups ?? []).map((b) => (
                <option key={b.name} value={b.name}>
                  {new Date(b.createdAt).toLocaleString(locale)} · {formatBytes(b.sizeBytes)}
                </option>
              ))}
            </select>
          </label>
        )}
        <p className="text-xs text-content-faint">{t('database.backup.hint')}</p>
        {error && <p className="text-sm text-red-600 dark:text-red-400">{error}</p>}
        <div className="flex justify-end gap-2">
          <button
            type="button"
            onClick={onClose}
            className="rounded px-3 py-1.5 text-sm text-content-muted hover:bg-surface-muted"
          >
            {t('common.cancel')}
          </button>
          <button
            type="submit"
            data-testid="database-backup-load-run"
            disabled={!chosen || load.isPending}
            className="rounded bg-blue-600 px-3 py-1.5 text-sm text-white hover:bg-blue-700 disabled:opacity-50"
          >
            {load.isPending ? t('database.backup.loading') : t('database.backup.load')}
          </button>
        </div>
      </form>
    </div>
  );
}

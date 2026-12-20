import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { affectedWaitingRuns, confirmAbortWaitingRuns } from './waiting-runs.js';
import {
  abfrageFehlertext,
  bestaetigeStandZuruecksetzen,
  standZuruecksetzenNoetig,
} from './workflow-abfrage/stand-rueckfrage.js';

/**
 * Shared version history for the builder shells (G4): actions, reports, workflows and
 * app variables write a snapshot on every save — this panel lists them, shows the
 * snapshot content and restores via restore. Mirror of the `VersionsPanel` in the
 * page editor, but generic over the `/api/admin/<resource>/versions` endpoints
 * (resource = `actions/5`, `reports/3`, `workflows/9` or `apps/7/variables`).
 */

interface VersionEntry {
  id: number;
  version: number;
  created_by: string;
  created_at: string;
  comment: string | null;
}

interface VersionDetail extends VersionEntry {
  snapshot: Record<string, unknown>;
}

interface Props {
  /** Versions resource path without the `/api/admin/` prefix and without the `/versions` suffix. */
  resource: string;
  /** Called after a successful restore — the shell reloads its editor state. */
  onRestored: () => void;
}

export function ConfigVersionsPanel({ resource, onRestored }: Props) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [selectedVersion, setSelectedVersion] = useState<number | null>(null);
  const [fehler, setFehler] = useState('');

  const { data: versions = [], isLoading } = useQuery({
    queryKey: ['config-versions', resource],
    queryFn: () => api.get<{ data: VersionEntry[] }>(`/api/admin/${resource}/versions`),
    select: (r) => r.data,
  });

  const { data: detail } = useQuery({
    queryKey: ['config-version-detail', resource, selectedVersion],
    queryFn: () =>
      api.get<{ data: VersionDetail }>(`/api/admin/${resource}/versions/${selectedVersion!}`),
    select: (r) => r.data,
    enabled: selectedVersion !== null,
  });

  const restoreMutation = useMutation({
    mutationFn: ({
      v,
      abortWaitingRuns,
      resetPollState,
    }: {
      v: number;
      abortWaitingRuns?: boolean;
      resetPollState?: boolean;
    }) =>
      api.post(`/api/admin/${resource}/versions/${v}/restore`, {
        ...(abortWaitingRuns ? { abortWaitingRuns: true } : {}),
        ...(resetPollState ? { resetPollState: true } : {}),
      }),
    onSuccess: async () => {
      setFehler('');
      await qc.invalidateQueries({ queryKey: ['config-versions', resource] });
      onRestored();
    },
    // Only workflows report this (ADR 0309): the old version would hit waiting runs.
    onError: async (err, vars) => {
      const runs = affectedWaitingRuns(err);
      if (runs) {
        if (await confirmAbortWaitingRuns(confirm, t, runs)) {
          restoreMutation.mutate({ ...vars, abortWaitingRuns: true });
        }
        return;
      }
      // ADR 0445 (M2): the old version invalidates the state of a retrieval in the cycle — never silently.
      if (standZuruecksetzenNoetig(err)) {
        if (await bestaetigeStandZuruecksetzen(confirm, t, 'zurueckholen')) {
          restoreMutation.mutate({ ...vars, resetPollState: true });
        }
        return;
      }
      // Otherwise nothing was here — a failed restore stayed silent (K-d).
      setFehler(abfrageFehlertext(err, t));
    },
  });

  const askRestore = async (version: number) => {
    const ok = await confirm({
      text: t('editor.versions.restoreConfirm', { n: version }),
      confirmLabel: t('editor.versions.restore'),
      tone: 'neutral', // the current state is stored as a version beforehand
    });
    if (ok) {
      setFehler('');
      restoreMutation.mutate({ v: version });
    }
  };

  return (
    <div className="flex gap-4 h-full overflow-hidden">
      {/* Version list */}
      <div className="w-64 shrink-0 border-r border-edge overflow-y-auto">
        <div className="p-3 border-b border-edge">
          <p className="text-sm font-semibold text-content-strong">{t('editor.versions.title')}</p>
          <p className="text-xs text-content-faint mt-0.5">{t('editor.versions.last50')}</p>
          {fehler ? (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400 mt-1 break-words">
              {fehler}
            </p>
          ) : null}
        </div>

        {isLoading ? (
          <div className="space-y-2 p-3">
            {Array.from({ length: 4 }).map((_, i) => (
              <div key={i} className="h-12 bg-surface-muted rounded animate-pulse" />
            ))}
          </div>
        ) : (
          <div className="divide-y divide-gray-100 dark:divide-gray-700">
            {versions.map((v) => (
              <button
                key={v.id}
                onClick={() => setSelectedVersion(v.version)}
                className={[
                  'w-full text-left px-3 py-2.5 hover:bg-surface-muted transition-colors',
                  selectedVersion === v.version ? 'bg-blue-50 dark:bg-blue-950/40' : '',
                ].join(' ')}
              >
                <div className="flex items-center justify-between mb-0.5">
                  <span className="text-xs font-semibold text-content-strong">v{v.version}</span>
                  <span className="text-xs text-content-faint">
                    {formatDate(v.created_at, locale)}
                  </span>
                </div>
                <p className="text-xs text-content-subtle">{v.created_by}</p>
                {v.comment && (
                  <p className="text-xs text-content-faint italic truncate">{v.comment}</p>
                )}
              </button>
            ))}
            {versions.length === 0 && (
              <p className="px-3 py-6 text-xs text-content-faint text-center">
                {t('editor.versions.noVersions')}
              </p>
            )}
          </div>
        )}
      </div>

      {/* Detail view */}
      <div className="flex-1 overflow-y-auto p-4">
        {!selectedVersion ? (
          <div className="flex items-center justify-center h-full text-content-faint text-sm">
            {t('editor.versions.selectVersion')}
          </div>
        ) : detail ? (
          <div className="space-y-4">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-base font-semibold text-content">
                  {t('editor.versions.version', { n: detail.version })}
                </h3>
                <p className="text-sm text-content-subtle">
                  {formatDate(detail.created_at, locale)} · {detail.created_by}
                  {detail.comment && ` · ${detail.comment}`}
                </p>
              </div>
              <button
                onClick={() => void askRestore(detail.version)}
                disabled={restoreMutation.isPending}
                className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 disabled:opacity-50"
              >
                {restoreMutation.isPending
                  ? t('editor.versions.restoring')
                  : t('editor.versions.restore')}
              </button>
            </div>

            <div className="bg-surface-sunken rounded-lg p-3">
              <p className="text-xs font-semibold text-content-subtle uppercase tracking-wide mb-2">
                {t('editor.versions.snapshot')}
              </p>
              <pre className="text-xs text-content-strong overflow-auto max-h-96 font-mono whitespace-pre-wrap">
                {JSON.stringify(detail.snapshot, null, 2)}
              </pre>
            </div>
          </div>
        ) : (
          <div className="flex items-center justify-center h-full text-content-faint text-sm">
            {t('editor.versions.loadingVersion')}
          </div>
        )}
      </div>
    </div>
  );
}

function formatDate(iso: string, locale: string): string {
  return new Date(iso).toLocaleString(locale, {
    day: '2-digit',
    month: '2-digit',
    year: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
  });
}

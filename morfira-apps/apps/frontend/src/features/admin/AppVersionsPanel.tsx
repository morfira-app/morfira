import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import { formatSchemaLosses, schemaLossOf } from '../../lib/schema-loss.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { verbundeneKontenSatz } from '../shared/verbundene-konten-satz.js';
import { formatImportResult, type ImportDeactivation } from './import-preview.js';
import { useKontoRueckfrage } from '../shared/use-konto-rueckfrage.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

/**
 * “Versionen” tab under “Apps verwalten”: app-wide versioning (migration 057). The admin saves the
 * current state of the chosen app as a named version (short/long text) and can switch back to
 * an earlier state at any time. A snapshot = the complete export bundle of the app;
 * a restore replaces the app configuration (pages/actions/reports/variables), app payload data and the
 * version history are kept. Before restoring, the current state is automatically
 * stored as a backup version.
 */

interface AppVersionEntry {
  id: number;
  version: number;
  title: string;
  description: string | null;
  created_by: string;
  created_at: string;
}

interface Props {
  apps: Application[];
  appId: number | null;
  onAppChange: (id: number) => void;
}

export function AppVersionsPanel({ apps, appId, onAppChange }: Props) {
  const kontoRueckfrage = useKontoRueckfrage(appId);
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const confirm = useConfirm();
  const qc = useQueryClient();

  const [showSave, setShowSave] = useState(false);
  const [title, setTitle] = useState('');
  const [description, setDescription] = useState('');
  const [msg, setMsg] = useState('');

  const { data: versions = [], isLoading } = useQuery({
    queryKey: ['app-versions', appId],
    queryFn: () => api.get<{ data: AppVersionEntry[] }>(`/api/admin/apps/${appId}/versions`),
    select: (r) => r.data,
    enabled: appId !== null,
  });

  const saveMutation = useMutation({
    mutationFn: () =>
      api.post(`/api/admin/apps/${appId}/versions`, {
        title: title.trim(),
        ...(description.trim() ? { description: description.trim() } : {}),
      }),
    onSuccess: () => {
      setShowSave(false);
      setTitle('');
      setDescription('');
      setMsg('');
      void qc.invalidateQueries({ queryKey: ['app-versions', appId] });
    },
    onError: (e) => setMsg(apiErrorLine(e, t)),
  });

  const askRestore = async (version: AppVersionEntry) => {
    const ok = await confirm({
      text: [
        t('manageApps.versionRestoreConfirm', { title: version.title, n: version.version }),
        kontoRueckfrage,
      ]
        .filter(Boolean)
        .join(' '),
      confirmLabel: t('manageApps.versionRestore'),
      tone: 'neutral', // the current state is stored as a safety version beforehand
    });
    if (ok) restoreMutation.mutate({ version, confirmLoss: false });
  };

  // If the return costs values (a field is missing in the version, a type does not fit — ADR 0212),
  // the server rejects without confirmation. Then ask explicitly, with the bill.
  const askLoss = async (version: AppVersionEntry, err: unknown) => {
    const losses = schemaLossOf(err);
    if (!losses) return false;
    const ok = await confirm({
      text: t('manageApps.versionRestoreLoss', { list: formatSchemaLosses(losses, t) }),
      confirmLabel: t('manageApps.versionRestoreLossConfirm'),
    });
    if (ok) restoreMutation.mutate({ version, confirmLoss: true });
    return true;
  };

  const restoreMutation = useMutation({
    mutationFn: ({ version, confirmLoss }: { version: AppVersionEntry; confirmLoss: boolean }) =>
      api.post(`/api/admin/apps/${appId}/versions/${version.id}/restore`, {
        keepTitle: t('manageApps.versionRestoreSafetyTitle'),
        ...(confirmLoss ? { confirmLoss: true } : {}),
      }),
    onSuccess: (r) => {
      // A foreign version (from an imported bundle) comes back like an import — what arrived
      // switched off in the process is listed with it (ADR 0444 § 11).
      const abgeschaltet =
        (r as { data?: { deactivated?: ImportDeactivation[] } } | null)?.data?.deactivated ?? [];
      setMsg(
        [
          t('manageApps.versionRestored'),
          verbundeneKontenSatz(r, t),
          abgeschaltet.length > 0 ? formatImportResult(abgeschaltet, t) : '',
        ]
          .filter(Boolean)
          .join(' ')
      );
      // The app's config (and thus the runtime list/nav) changed — refresh the relevant caches.
      void qc.invalidateQueries({ queryKey: ['app-versions', appId] });
      void qc.invalidateQueries({ queryKey: ['admin-apps'] });
      void qc.invalidateQueries({ queryKey: ['apps'] });
      void qc.invalidateQueries({ queryKey: ['app-nav'] });
    },
    onError: (e, vars) => {
      void askLoss(vars.version, e).then((handled) => {
        if (!handled) setMsg(apiErrorLine(e, t));
      });
    },
  });

  // Built-in part of Morfira (ADR 0450/0451): Its design is changed only by the reconciliation at startup — the
  // server fetches no version back, so none gets a button that would fail. The list stays
  // for reference, “Ist-Stand sichern” (save current state) as well.
  const bestandteil = apps.find((a) => a.id === appId)?.systemKey !== undefined;

  if (apps.length === 0) {
    return <p className="text-sm text-content-faint">{t('manageApps.versionsNoApp')}</p>;
  }

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <div>
          <label className="block text-sm font-medium text-content-strong mb-1">
            {t('manageApps.versionsSelectApp')}
          </label>
          <select
            value={appId ?? ''}
            onChange={(e) => onAppChange(Number(e.target.value))}
            className="px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface focus:outline-none focus:ring-2 focus:ring-blue-500"
          >
            {apps.map((a) => (
              <option key={a.id} value={a.id}>
                {a.name}
              </option>
            ))}
          </select>
        </div>
        <button
          onClick={() => {
            setMsg('');
            setShowSave(true);
          }}
          disabled={appId === null}
          className="px-4 py-2 bg-blue-600 text-white text-sm rounded-lg hover:bg-blue-700 transition-colors disabled:opacity-50"
        >
          {t('manageApps.versionsSave')}
        </button>
      </div>

      <p className="text-xs text-content-faint mb-4">{t('manageApps.versionsIntro')}</p>
      {bestandteil && (
        <p className="mb-4 text-xs text-content-muted" data-testid="versionen-bestandteil">
          {t('bestandteil.versionen')}
        </p>
      )}

      {msg && <p className="mb-4 text-xs text-blue-600 dark:text-blue-400">{msg}</p>}

      {isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-20 bg-surface-muted rounded-lg animate-pulse" />
          ))}
        </div>
      ) : versions.length === 0 ? (
        <p className="py-10 text-center text-sm text-content-faint">
          {t('manageApps.versionsEmpty')}
        </p>
      ) : (
        <ul className="space-y-2">
          {versions.map((v) => (
            <li key={v.id} className="rounded-lg border border-edge bg-surface p-4">
              <div className="flex items-start justify-between gap-4">
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-semibold text-content-subtle shrink-0">
                      v{v.version}
                    </span>
                    <span className="font-medium text-content truncate">{v.title}</span>
                  </div>
                  {v.description && (
                    <p className="mt-1 text-sm text-content-muted whitespace-pre-wrap">
                      {v.description}
                    </p>
                  )}
                  <p className="mt-1 text-xs text-content-faint">
                    {formatDate(v.created_at, locale)} ·{' '}
                    {t('manageApps.versionCreatedBy', { user: v.created_by })}
                  </p>
                </div>
                {!bestandteil && (
                  <button
                    onClick={() => void askRestore(v)}
                    disabled={restoreMutation.isPending}
                    className="shrink-0 px-3 py-1.5 text-xs rounded-lg border border-edge-strong text-content-strong hover:bg-surface-muted disabled:opacity-50"
                  >
                    {restoreMutation.isPending
                      ? t('manageApps.versionRestoring')
                      : t('manageApps.versionRestore')}
                  </button>
                )}
              </div>
            </li>
          ))}
        </ul>
      )}

      {showSave && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="bg-surface rounded-xl shadow-2xl p-6 max-w-md w-full mx-4">
            <h3 className="text-base font-semibold text-content mb-4">
              {t('manageApps.versionSaveTitle')}
            </h3>
            <div className="space-y-3">
              <div>
                <label
                  htmlFor="version-title"
                  className="block text-sm font-medium text-content-strong mb-1"
                >
                  {t('manageApps.versionShortLabel')}
                </label>
                <input
                  id="version-title"
                  type="text"
                  value={title}
                  onChange={(e) => setTitle(e.target.value)}
                  autoFocus
                  maxLength={200}
                  placeholder={t('manageApps.versionShortPlaceholder')}
                  className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
                />
              </div>
              <div>
                <label
                  htmlFor="version-description"
                  className="block text-sm font-medium text-content-strong mb-1"
                >
                  {t('manageApps.versionLongLabel')}
                </label>
                <textarea
                  id="version-description"
                  value={description}
                  onChange={(e) => setDescription(e.target.value)}
                  rows={4}
                  maxLength={5000}
                  placeholder={t('manageApps.versionLongPlaceholder')}
                  className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500 resize-none"
                />
              </div>
            </div>

            {msg && <p className="mt-2 text-xs text-red-500 dark:text-red-400">{msg}</p>}

            <div className="flex justify-end gap-3 mt-5">
              <button
                onClick={() => setShowSave(false)}
                className="px-4 py-2 text-sm text-content-muted hover:bg-surface-muted rounded-lg"
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={() => saveMutation.mutate()}
                disabled={!title.trim() || saveMutation.isPending}
                className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
              >
                {saveMutation.isPending ? t('manageApps.versionSaving') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}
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

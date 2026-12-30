import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useFormatLocale } from '../../lib/format-locale.js';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import { formatSchemaLosses, schemaLossOf } from '../../lib/schema-loss.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { verbundeneKontenSatz } from '../shared/verbundene-konten-satz.js';
import BestandteilHinweis from '../shared/BestandteilHinweis.js';
import { useKontoRueckfrage } from '../shared/use-konto-rueckfrage.js';

/**
 * “Werkszustand” (factory state) tab under “Apps verwalten” (ADR 0066) — the interface for the return path.
 *
 * Distinguished from the neighboring “Versionen” tab: that one shows *all* snapshots and answers “what was
 * it like on Tuesday”. Here there is exactly one distinguished state and the question “what have I
 * changed since” — with the option to bring back individual pages without losing the remaining
 * customizations. Without this separation the admin would have to guess from a date list
 * which entry was “the original”.
 */

interface FactoryPageDiff {
  slug: string;
  title: string;
  status: 'unchanged' | 'changed' | 'added' | 'removed';
}

interface FactoryDiff {
  hasFactoryState: boolean;
  capturedAt: string | null;
  pages: FactoryPageDiff[];
  summary: { changed: number; added: number; removed: number; unchanged: number };
}

interface Props {
  apps: Application[];
  appId: number | null;
  onAppChange: (id: number) => void;
}

/** Only deviations can be reset — `unchanged` and `added` have no factory state to fetch. */
const istRuecksetzbar = (s: FactoryPageDiff['status']) => s === 'changed' || s === 'removed';

export function FactoryStatePanel({ apps, appId, onAppChange }: Props) {
  const kontoRueckfrage = useKontoRueckfrage(appId);
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const confirm = useConfirm();
  const qc = useQueryClient();

  const [ausgewaehlt, setAusgewaehlt] = useState<Set<string>>(new Set());
  const [msg, setMsg] = useState('');
  const [zeigeCapture, setZeigeCapture] = useState(false);
  const [titel, setTitel] = useState('');

  const { data: diff, isLoading } = useQuery({
    queryKey: ['app-factory', appId],
    queryFn: () => api.get<{ data: FactoryDiff }>(`/api/admin/apps/${appId}/factory`),
    select: (r) => r.data,
    enabled: appId !== null,
  });

  const nachAenderung = () => {
    // The page inventory has changed — navigation and runtime caches otherwise lag behind.
    void qc.invalidateQueries({ queryKey: ['app-factory', appId] });
    void qc.invalidateQueries({ queryKey: ['app-versions', appId] });
    void qc.invalidateQueries({ queryKey: ['admin-apps'] });
    void qc.invalidateQueries({ queryKey: ['apps'] });
    void qc.invalidateQueries({ queryKey: ['app-nav'] });
  };

  const captureMutation = useMutation({
    mutationFn: () =>
      api.post(`/api/admin/apps/${appId}/factory`, { title: titel.trim() || undefined }),
    onSuccess: () => {
      setZeigeCapture(false);
      setTitel('');
      setMsg(t('factoryState.captured'));
      nachAenderung();
    },
    onError: (e) => setMsg(apiErrorLine(e, t)),
  });

  // Resetting discards the changes since the factory state — both are loss actions.
  const askResetAll = async () => {
    if (
      await confirm({
        text: [t('factoryState.resetAllConfirm'), kontoRueckfrage].filter(Boolean).join(' '),
      })
    ) {
      setMsg('');
      resetMutation.mutate({ scope: 'app' });
    }
  };

  const askResetPages = async () => {
    if (await confirm({ text: t('factoryState.resetPagesConfirm', { n: ausgewaehlt.size }) })) {
      setMsg('');
      resetMutation.mutate({ scope: 'pages', slugs: [...ausgewaehlt] });
    }
  };

  const resetMutation = useMutation({
    mutationFn: (v: { scope: 'app' | 'pages'; slugs?: string[]; confirmLoss?: boolean }) =>
      api.post(`/api/admin/apps/${appId}/factory/reset`, v),
    onSuccess: (r, v) => {
      setAusgewaehlt(new Set());
      setMsg(
        [
          v.scope === 'app' ? t('factoryState.resetAllDone') : t('factoryState.resetPagesDone'),
          verbundeneKontenSatz(r, t),
        ]
          .filter(Boolean)
          .join(' ')
      );
      nachAenderung();
    },
    // If the factory state costs values (fields that did not exist at the factory — ADR 0212), the panel asks
    // with the bill instead of showing the rejection only as text.
    onError: async (e, v) => {
      const losses = v.confirmLoss ? null : schemaLossOf(e);
      if (!losses) {
        setMsg(apiErrorLine(e, t));
        return;
      }
      const ok = await confirm({
        text: t('manageApps.versionRestoreLoss', { list: formatSchemaLosses(losses, t) }),
        confirmLabel: t('manageApps.versionRestoreLossConfirm'),
      });
      if (ok) resetMutation.mutate({ ...v, confirmLoss: true });
    },
  });

  if (apps.length === 0) {
    return <p className="text-sm text-content-faint">{t('manageApps.versionsNoApp')}</p>;
  }

  const abweichungen = (diff?.pages ?? []).filter((p) => p.status !== 'unchanged');
  const summe = diff?.summary;
  const laeuft = resetMutation.isPending || captureMutation.isPending;
  // Built-in part of Morfira (ADR 0450): the factory state is the return path for an operator who
  // rebuilds — nobody rebuilds a built-in part, and the server blocks resetting as well as locking (“Festschreiben”).
  const bestandteil = apps.find((a) => a.id === appId && a.systemKey !== undefined);

  return (
    <div>
      <div className="flex flex-wrap items-end justify-between gap-3 mb-4">
        <div>
          <label
            htmlFor="factory-app"
            className="block text-sm font-medium text-content-strong mb-1"
          >
            {t('manageApps.versionsSelectApp')}
          </label>
          <select
            id="factory-app"
            value={appId ?? ''}
            onChange={(e) => {
              setAusgewaehlt(new Set());
              setMsg('');
              onAppChange(Number(e.target.value));
            }}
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
          hidden={!!bestandteil}
          onClick={() => {
            setMsg('');
            setZeigeCapture(true);
          }}
          disabled={appId === null || laeuft}
          className="px-4 py-2 text-sm rounded-lg border border-edge-strong text-content-strong hover:bg-surface-muted disabled:opacity-50"
        >
          {t('factoryState.capture')}
        </button>
      </div>

      <p className="text-xs text-content-faint mb-4">{t('factoryState.intro')}</p>

      {msg && <p className="mb-4 text-xs text-blue-600 dark:text-blue-400">{msg}</p>}

      {bestandteil ? (
        <BestandteilHinweis name={bestandteil.name} text={t('bestandteil.werkszustand')} />
      ) : isLoading ? (
        <div className="space-y-2">
          {Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-14 bg-surface-muted rounded-lg animate-pulse" />
          ))}
        </div>
      ) : !diff?.hasFactoryState ? (
        <p className="py-10 text-center text-sm text-content-faint">{t('factoryState.none')}</p>
      ) : (
        <>
          <div className="rounded-lg border border-edge bg-surface p-4 mb-4">
            <p className="text-sm text-content">
              {t('factoryState.capturedAt', {
                date: diff.capturedAt ? formatDate(diff.capturedAt, locale) : '–',
              })}
            </p>
            <p className="mt-1 text-xs text-content-subtle">
              {t('factoryState.summary', {
                changed: summe?.changed ?? 0,
                added: summe?.added ?? 0,
                removed: summe?.removed ?? 0,
                unchanged: summe?.unchanged ?? 0,
              })}
            </p>
            <button
              onClick={() => void askResetAll()}
              disabled={laeuft || abweichungen.length === 0}
              className="mt-3 px-3 py-1.5 text-xs rounded-lg border border-amber-400 dark:border-amber-600 text-amber-700 dark:text-amber-400 hover:bg-amber-50 dark:hover:bg-amber-900/20 disabled:opacity-50"
            >
              {t('factoryState.resetAll')}
            </button>
          </div>

          {abweichungen.length === 0 ? (
            <p className="py-10 text-center text-sm text-content-faint">
              {t('factoryState.noDeviation')}
            </p>
          ) : (
            <>
              <div className="flex items-center justify-between gap-3 mb-2">
                <h3 className="text-sm font-medium text-content-strong">
                  {t('factoryState.deviations', { n: abweichungen.length })}
                </h3>
                <button
                  onClick={() => void askResetPages()}
                  disabled={laeuft || ausgewaehlt.size === 0}
                  className="px-3 py-1.5 text-xs rounded-lg bg-blue-600 text-white hover:bg-blue-700 disabled:opacity-50"
                >
                  {resetMutation.isPending
                    ? t('factoryState.resetting')
                    : t('factoryState.resetSelected', { n: ausgewaehlt.size })}
                </button>
              </div>

              <ul className="space-y-2">
                {abweichungen.map((p) => {
                  const waehlbar = istRuecksetzbar(p.status);
                  return (
                    <li key={p.slug} className="rounded-lg border border-edge bg-surface p-3">
                      <label className="flex items-center gap-3 cursor-pointer">
                        <input
                          type="checkbox"
                          checked={ausgewaehlt.has(p.slug)}
                          disabled={!waehlbar}
                          onChange={(e) => {
                            const next = new Set(ausgewaehlt);
                            if (e.target.checked) next.add(p.slug);
                            else next.delete(p.slug);
                            setAusgewaehlt(next);
                          }}
                          className="shrink-0 rounded border-edge-strong disabled:opacity-40"
                        />
                        <span className="min-w-0 flex-1">
                          <span className="block font-medium text-content truncate">{p.title}</span>
                          <span className="block text-xs text-content-faint truncate">
                            {p.slug}
                          </span>
                        </span>
                        <StatusBadge status={p.status} />
                      </label>
                      {/* `added` means: own page that never existed in the factory state — the way back
                          would be a deletion, and that is not a restore. Deliberately not offered. */}
                      {!waehlbar && (
                        <p className="mt-1 ml-7 text-xs text-content-faint">
                          {t('factoryState.addedHint')}
                        </p>
                      )}
                    </li>
                  );
                })}
              </ul>
            </>
          )}
        </>
      )}

      {zeigeCapture && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/40">
          <div className="bg-surface rounded-xl shadow-2xl p-6 max-w-md w-full mx-4">
            <h3 className="text-base font-semibold text-content mb-2">
              {t('factoryState.captureTitle')}
            </h3>
            <p className="text-xs text-content-subtle mb-4">{t('factoryState.captureHint')}</p>
            <label
              htmlFor="factory-title"
              className="block text-sm font-medium text-content-strong mb-1"
            >
              {t('manageApps.versionShortLabel')}
            </label>
            <input
              id="factory-title"
              type="text"
              value={titel}
              onChange={(e) => setTitel(e.target.value)}
              autoFocus
              maxLength={200}
              placeholder={t('factoryState.capturePlaceholder')}
              className="w-full px-3 py-2 border border-edge-strong rounded-lg text-sm bg-surface focus:outline-none focus:ring-2 focus:ring-blue-500"
            />
            <div className="flex justify-end gap-3 mt-5">
              <button
                onClick={() => setZeigeCapture(false)}
                className="px-4 py-2 text-sm text-content-muted hover:bg-surface-muted rounded-lg"
              >
                {t('common.cancel')}
              </button>
              <button
                onClick={() => captureMutation.mutate()}
                disabled={captureMutation.isPending}
                className="px-4 py-2 text-sm bg-blue-600 text-white rounded-lg hover:bg-blue-700 disabled:opacity-50"
              >
                {captureMutation.isPending ? t('manageApps.versionSaving') : t('common.save')}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StatusBadge({ status }: { status: FactoryPageDiff['status'] }) {
  const { t } = useTranslation();
  const stil =
    status === 'changed'
      ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
      : status === 'added'
        ? 'bg-green-100 text-green-800 dark:bg-green-900/40 dark:text-green-300'
        : 'bg-red-100 text-red-800 dark:bg-red-900/40 dark:text-red-300';
  return (
    <span className={`shrink-0 px-2 py-0.5 rounded text-xs font-medium ${stil}`}>
      {t(`factoryState.status.${status}`)}
    </span>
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

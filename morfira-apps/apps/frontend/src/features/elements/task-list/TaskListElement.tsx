import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { api } from '../../../lib/api-client.js';
import RunProtocol from '../workflow/RunProtocol.js';
import { taskTarget, type TaskItem } from './task-list.js';
import type { ElementProps } from '../registry.js';
import { useEigeneKarte } from '../abschnitt.js';
import ElementGearSlot from '../ElementGearSlot.js';
import { tabellenName } from '../workflow/beschriftung.js';
import Vorlagen from './Vorlagen.js';
import { useAkzent } from '../akzent.js';

interface TaskListConfig {
  title?: string;
  emptyText?: string;
  workflowIds?: number[];
  pageSlug?: string;
  approvalPageSlug?: string;
  showProtocol?: boolean;
  maxEntries?: number;
  autoRefresh?: boolean;
}

/**
 * "Meine Aufgaben" (My tasks) (ADR 0416): the waiting
 * approvals and tasks across all workflows of the app that wait for the viewer — assigned to them,
 * to one of their groups or roles, or to no one in particular. A click opens the page of the step
 * (`pageSlug` on the step, otherwise that of the element) with `?runId=`; the log of the run can be
 * expanded per entry.
 */
export default function TaskListElement({ element, appId }: ElementProps) {
  const akzent = useAkzent();
  // The card of its own — from look generation 2 from the tokens of the section card (ADR 0479).
  const karte = useEigeneKarte(element);
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { appSlug?: string };
  const cfg = element.config as unknown as TaskListConfig;
  const maxEntries = cfg.maxEntries ?? 20;
  const workflowIds = Array.isArray(cfg.workflowIds)
    ? cfg.workflowIds.filter(Number.isInteger)
    : [];

  const [items, setItems] = useState<TaskItem[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [offen, setOffen] = useState<number | null>(null);
  // Proposals from foreign agents (ADR 0422) appear in the same list — one place for everything
  // that waits for a decision (E10).
  const [vorlagen, setVorlagen] = useState(0);
  const [neuLaden, setNeuLaden] = useState(0);

  const fetchTasks = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ limit: String(maxEntries) });
      if (workflowIds.length > 0) qs.set('workflowIds', workflowIds.join(','));
      const res = await api.get<{ data: TaskItem[] }>(`/api/apps/${appId}/tasks?${qs}`);
      setItems(res.data);
      setNeuLaden((n) => n + 1);
    } catch (err) {
      setError(apiErrorLine(err, t));
    } finally {
      setLoading(false);
    }
    // workflowIds as text in the key: a new array on every render must not reload.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId, maxEntries, workflowIds.join(',')]);

  useEffect(() => {
    void fetchTasks();
  }, [fetchTasks]);

  useEffect(() => {
    if (cfg.autoRefresh === false) return;
    const id = setInterval(() => void fetchTasks(), 30_000);
    return () => clearInterval(id);
  }, [cfg.autoRefresh, fetchTasks]);

  const open = (item: TaskItem) => {
    const ziel = taskTarget(item, params.appSlug, cfg);
    if (ziel) void navigate({ to: ziel });
  };

  return (
    <div className={`flex flex-col gap-2 h-full ${karte.flaeche} p-4`} {...karte.attribut}>
      <div className="flex items-center justify-between">
        <h3 className={karte.titel('text-sm font-semibold text-gray-700 dark:text-gray-200')}>
          {cfg.title || t('element.taskList.defaultTitle')}
          {items.length + vorlagen > 0 && (
            <span className="ml-2 inline-block px-1.5 py-0.5 rounded-full bg-amber-100 dark:bg-amber-900/40 text-amber-700 dark:text-amber-300 text-xs font-medium">
              {items.length + vorlagen}
            </span>
          )}
        </h3>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => void fetchTasks()}
            disabled={loading}
            className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-50 transition-colors"
          >
            {loading ? t('element.taskList.loading') : t('element.taskList.refresh')}
          </button>
          <ElementGearSlot />
        </div>
      </div>

      {error && (
        <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-100 dark:border-red-900/40 rounded-lg p-3">
          {error}
        </div>
      )}

      <Vorlagen appId={appId} refreshKey={neuLaden} onAnzahl={setVorlagen} />

      <ul className="flex-1 min-h-0 overflow-y-auto space-y-2" data-testid="task-list">
        {items.map((item) => {
          const ziel = taskTarget(item, params.appSlug, cfg);
          return (
            <li
              key={item.runId}
              className="rounded-lg border border-gray-200 dark:border-gray-700 p-3"
            >
              <div className="flex items-start justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-sm font-medium text-gray-800 dark:text-gray-100 truncate">
                    {item.label}
                  </p>
                  {item.message && (
                    <p className="text-sm text-gray-600 dark:text-gray-300 mt-0.5">
                      {item.message}
                    </p>
                  )}
                  {item.subject && (
                    <p className="text-xs text-gray-500 dark:text-gray-400 mt-0.5">
                      {tabellenName(item.subject)} ·{' '}
                      <span className="font-mono">{item.subject.recordKey}</span>
                    </p>
                  )}
                  {item.dueAt && (
                    <p
                      className={`text-xs mt-0.5 ${
                        item.overdue
                          ? 'text-red-600 dark:text-red-400 font-medium'
                          : 'text-gray-500 dark:text-gray-400'
                      }`}
                    >
                      {t(item.overdue ? 'element.taskList.overdue' : 'element.taskList.due', {
                        date: new Date(item.dueAt).toLocaleString(locale),
                      })}
                    </p>
                  )}
                  {item.claimedBy && item.canAct === false && (
                    <p className="text-xs text-amber-600 dark:text-amber-400 mt-0.5">
                      {t('element.taskList.claimedBy', { user: item.claimedBy })}
                    </p>
                  )}
                  <p className="text-xs text-gray-400 dark:text-gray-500 mt-1">
                    {t('element.taskList.meta', {
                      workflow: item.workflowName,
                      since: item.waitingSince
                        ? new Date(item.waitingSince).toLocaleString(locale)
                        : '—',
                    })}
                  </p>
                </div>
                <div className="flex shrink-0 flex-col items-end gap-1">
                  {ziel ? (
                    <button
                      onClick={() => open(item)}
                      className={`px-3 py-1.5 text-xs font-medium rounded transition-colors ${akzent('knopf')}`}
                    >
                      {item.type === 'approval'
                        ? t('element.taskList.openApproval')
                        : t('element.taskList.open')}
                    </button>
                  ) : (
                    <span className="text-[11px] text-gray-400 dark:text-gray-500">
                      {t('element.taskList.noPage')}
                    </span>
                  )}
                  {cfg.showProtocol !== false && (
                    <button
                      onClick={() => setOffen(offen === item.runId ? null : item.runId)}
                      className="text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
                    >
                      {offen === item.runId
                        ? t('element.taskList.hideProtocol')
                        : t('element.taskList.showProtocol')}
                    </button>
                  )}
                </div>
              </div>
              {offen === item.runId && (
                <div className="mt-2 pt-2 border-t border-gray-100 dark:border-gray-700">
                  <RunProtocol appId={appId} runId={item.runId} />
                </div>
              )}
            </li>
          );
        })}
        {!loading && items.length === 0 && vorlagen === 0 && !error && (
          <li className="text-xs text-gray-400 dark:text-gray-500 text-center py-6">
            {cfg.emptyText || t('element.taskList.empty')}
          </li>
        )}
      </ul>
    </div>
  );
}

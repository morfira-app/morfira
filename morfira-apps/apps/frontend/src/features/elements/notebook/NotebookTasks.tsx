import { useLayoutEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { X } from 'lucide-react';
import { ApiClientError } from '../../../lib/api-client.js';
import { useAuthStore } from '../../../stores/auth-store.js';
import { isoDate } from '../../markdown-editor/format-commands.js';
import { dueState, parseTaskMeta, sortByDue } from '../../markdown-editor/task-meta.js';
import { renderInline } from '../../markdown-editor/table-widget.js';
import { listTasks, toggleTask, type NotebookRef, type NotebookTask } from './notebook-api.js';

interface Props {
  nbRef: NotebookRef;
  readOnly: boolean;
  /** Open the task's page, at its line (from 0). */
  onOpen: (id: string, line?: number) => void;
  /** A `[[link]]` in the task text — open the named page. */
  onOpenTitle: (title: string, section?: string) => void;
  onClose: () => void;
  /** A task was ticked off — the open page must reload its text. */
  onChanged: (id: string) => void;
}

/**
 * Task text formatted: bold, code, links as in the editor instead of
 * `**raw**`. Through the DOM (`renderInline`, the same rule as the table cells), never `innerHTML`.
 */
function Formatiert({ text }: { text: string }) {
  const ref = useRef<HTMLSpanElement | null>(null);
  useLayoutEffect(() => {
    if (ref.current) renderInline(ref.current, text);
  }, [text]);
  return <span ref={ref} data-testid="notebook-task-text" />;
}

/**
 * The notebook's open tasks **in the content area**: at
 * full width instead of the narrow page column, which stays operable next to it — with its
 * context menu. A click on a task opens its page at the line (A3); ticking off changes exactly
 * the shown line; if someone has changed the text in the meantime, the list says so (Core ADR-068).
 */
export default function NotebookTasks({
  nbRef,
  readOnly,
  onOpen,
  onOpenTitle,
  onClose,
  onChanged,
}: Props) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const qc = useQueryClient();
  const aufgabenKey = ['notebook-tasks', nbRef.appId, nbRef.elementId, nbRef.recordKey];
  const aufgaben = useQuery({ queryKey: aufgabenKey, queryFn: () => listTasks(nbRef) });
  const [fehler, setFehler] = useState<string | null>(null);
  const abhaken = useMutation({
    mutationFn: (a: NotebookTask) =>
      toggleTask(nbRef, a.id, { line: a.line, text: a.text, done: true }),
    onMutate: () => setFehler(null),
    onSuccess: (_d, a) => {
      void qc.invalidateQueries({ queryKey: aufgabenKey });
      onChanged(a.id);
    },
    onError: (err) => {
      setFehler(
        err instanceof ApiClientError && err.status === 409
          ? t('notebook.taskChanged')
          : String(err)
      );
      void qc.invalidateQueries({ queryKey: aufgabenKey });
    },
  });

  // Due date and person stand in the task line (`📅 2026-12-01 @anna`, ADR 0520).
  const ich = useAuthStore((s) => s.user?.username)?.toLowerCase() ?? '';
  const [filter, setFilter] = useState<'all' | 'due' | 'mine'>('all');
  const heute = isoDate(new Date());
  const passt = (a: NotebookTask) => {
    const meta = parseTaskMeta(a.text);
    if (filter === 'due') return meta.due !== null && dueState(meta.due, heute) !== 'later';
    if (filter === 'mine') return ich !== '' && meta.assignee?.toLowerCase() === ich;
    return true;
  };
  const gefiltert = sortByDue((aufgaben.data ?? []).filter(passt));
  const gruppen = new Map<string, NotebookTask[]>();
  for (const a of gefiltert) gruppen.set(a.id, [...(gruppen.get(a.id) ?? []), a]);
  const tag = (iso: string) => new Date(`${iso}T00:00:00`).toLocaleDateString(locale);

  // A click in the task text: a link opens its page, a link to the web a new window,
  // anything else the task's page at its line.
  const klick = (a: NotebookTask, e: React.MouseEvent<HTMLElement>) => {
    const ziel = (e.target as HTMLElement).closest<HTMLElement>('[data-wikilink], [data-href]');
    if (ziel?.dataset['wikilink']) {
      onOpenTitle(ziel.dataset['wikilink'], ziel.dataset['section']);
      return;
    }
    if (ziel?.dataset['href']) {
      window.open(ziel.dataset['href'], '_blank', 'noopener,noreferrer');
      return;
    }
    onOpen(a.id, a.line);
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="notebook-tasks">
      <div className="flex items-center gap-2 border-b border-edge px-4 py-2">
        <h2 className="min-w-0 flex-1 truncate text-lg font-semibold text-content">
          ☑ {t('notebook.openTasks')}
          {!aufgaben.isLoading && (
            <span className="ml-2 text-sm font-normal text-content-muted">{gefiltert.length}</span>
          )}
        </h2>
        <div className="flex gap-1" role="tablist">
          {(['all', 'due', 'mine'] as const).map((f) => (
            <button
              key={f}
              type="button"
              role="tab"
              aria-selected={filter === f}
              data-testid={`notebook-task-filter-${f}`}
              className={`rounded px-2 py-0.5 text-xs ${
                filter === f
                  ? 'bg-surface-muted font-medium text-content'
                  : 'text-content-muted hover:text-content'
              }`}
              onClick={() => setFilter(f)}
            >
              {t(
                f === 'all'
                  ? 'notebook.taskFilterAll'
                  : f === 'due'
                    ? 'notebook.taskFilterDue'
                    : 'notebook.taskFilterMine'
              )}
            </button>
          ))}
        </div>
        <button
          type="button"
          data-testid="notebook-tasks-close"
          className="shrink-0 rounded p-1 text-content-muted hover:bg-surface-muted hover:text-content"
          title={t('notebook.closeView')}
          aria-label={t('notebook.closeView')}
          onClick={onClose}
        >
          <X className="h-4 w-4" aria-hidden="true" />
        </button>
      </div>
      {fehler && (
        <p className="px-4 pt-2 text-xs text-red-600 dark:text-red-400" role="alert">
          {fehler}
        </p>
      )}
      <div className="min-h-0 flex-1 overflow-y-auto px-4 py-2">
        <ul className="mx-auto max-w-3xl text-sm">
          {aufgaben.isLoading && <li className="p-2 text-content-muted">…</li>}
          {!aufgaben.isLoading && gruppen.size === 0 && (
            <li className="p-2 text-content-muted">{t('notebook.noTasks')}</li>
          )}
          {[...gruppen.values()].map((liste) => (
            <li key={liste[0]!.id} className="mb-3">
              <button
                type="button"
                className="flex w-full items-baseline gap-2 rounded px-2 pt-1 text-left hover:underline"
                onClick={() => onOpen(liste[0]!.id)}
              >
                <span className="truncate text-sm font-semibold text-content">
                  {liste[0]!.title}
                </span>
                <span className="truncate text-xs text-content-muted">
                  {liste[0]!.folder ?? t('notebook.topLevel')}
                </span>
              </button>
              <ul>
                {liste.map((a) => {
                  const meta = parseTaskMeta(a.text);
                  const stand = meta.due ? dueState(meta.due, heute) : null;
                  return (
                    <li
                      key={`${a.id}:${a.line}`}
                      className="flex items-start gap-2 rounded px-2 py-1 hover:bg-surface-muted"
                    >
                      <input
                        type="checkbox"
                        className="mt-1"
                        aria-label={meta.clean}
                        disabled={readOnly || abhaken.isPending}
                        onChange={() => abhaken.mutate(a)}
                      />
                      <button
                        type="button"
                        data-testid="notebook-task"
                        className="min-w-0 flex-1 text-left text-content"
                        title={t('notebook.openTaskAt', { title: a.title })}
                        onClick={(e) => klick(a, e)}
                      >
                        <Formatiert text={meta.clean} />
                        {meta.due && stand && (
                          <span
                            data-due={stand}
                            className={`ml-1.5 whitespace-nowrap rounded-full px-1.5 text-xs ${
                              stand === 'overdue'
                                ? 'bg-red-100 text-red-700 dark:bg-red-900/40 dark:text-red-300'
                                : stand === 'today'
                                  ? 'bg-amber-100 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300'
                                  : 'bg-surface-muted text-content-muted'
                            }`}
                          >
                            {stand === 'overdue'
                              ? t('notebook.taskOverdue', { date: tag(meta.due) })
                              : stand === 'today'
                                ? t('notebook.taskToday')
                                : t('notebook.taskDue', { date: tag(meta.due) })}
                          </span>
                        )}
                        {meta.assignee && (
                          <span className="ml-1.5 whitespace-nowrap rounded-full bg-surface-muted px-1.5 text-xs text-content-muted">
                            @{meta.assignee}
                          </span>
                        )}
                      </button>
                    </li>
                  );
                })}
              </ul>
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

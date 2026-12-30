import { useState } from 'react';
import { useMutation, useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { api } from '../../../lib/api-client.js';
import { useResolvedTemplate } from '../../page-context/use-element-value.js';
import type { ElementProps } from '../registry.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useAkzent } from '../akzent.js';
import i18n from 'i18next';

interface KnowledgeInterviewConfig {
  title?: string;
  /** Slug of the app that owns the table — token-capable; empty = the app itself. */
  app?: string;
  /** The table — token-capable; empty = choice among all that the person sees. */
  collection?: string;
  notePage?: string;
}

interface InterviewTable {
  slug: string;
  appName: string;
  table: string;
}

interface InterviewQuestion {
  key: string;
  kind: string;
  field: string;
  fieldLabel: string;
  facts: string;
  examples: string[];
  question: string;
  title: string;
  answered: boolean;
}

interface InterviewResult {
  configured: boolean;
  table: InterviewTable;
  questions: InterviewQuestion[];
  budgetNotice?: string;
}

/** A token that could not be resolved is not a value. */
const angabe = (v: string) => (v.includes('${') ? '' : v.trim());

/**
 * knowledge-interview (Knowledge expansion M8, ADR 0351): the AI asks, the human answers. The server
 * collects the findings of a table without a model and has exactly one question formulated per
 * finding; each answer becomes, via “Festhalten” (record it), a note in the person's own words,
 * anchored to a field or table.
 */
export default function KnowledgeInterviewElement({ element, appId, pageId }: ElementProps) {
  const akzent = useAkzent();
  const cfg = element.config as unknown as KnowledgeInterviewConfig;
  const { t } = useTranslation();
  const resolvedTitle = useResolvedTemplate(cfg.title ?? '').trim();
  const title = angabe(resolvedTitle) || t('knowledgeInterview.defaultTitle');
  const presetApp = angabe(useResolvedTemplate(cfg.app ?? ''));
  const presetTable = angabe(useResolvedTemplate(cfg.collection ?? ''));
  const resolvedPage = angabe(useResolvedTemplate(cfg.notePage ?? ''));
  const notePage = resolvedPage || '/wissen/notizen';

  const [choice, setChoice] = useState('');
  const [showAnswered, setShowAnswered] = useState(false);

  const tables = useQuery({
    queryKey: ['knowledge-interview-tables', appId, pageId, element.id],
    queryFn: () =>
      api.get<{ data: InterviewTable[] }>(
        `/api/apps/${appId}/knowledge/interview/tables?pageId=${pageId}&elementId=${element.id}`
      ),
    select: (r) => r.data,
    enabled: !presetTable,
  });

  const [gewaehltApp, gewaehltTabelle] = choice
    ? (choice.split('/', 2) as [string, string])
    : ['', ''];
  const zielApp = presetTable ? presetApp : gewaehltApp;
  const zielTabelle = presetTable || gewaehltTabelle;

  const fragen = useMutation({
    mutationFn: () =>
      api.post<{ data: InterviewResult }>(`/api/apps/${appId}/knowledge/interview/questions`, {
        pageId,
        elementId: element.id,
        ...(zielApp ? { app: zielApp } : {}),
        table: zielTabelle,
      }),
  });
  const ergebnis = fragen.data?.data;
  const offen = (ergebnis?.questions ?? []).filter((q) => showAnswered || !q.answered);
  const beantwortet = (ergebnis?.questions ?? []).filter((q) => q.answered).length;

  return (
    <div
      className="flex flex-col gap-3 p-4 rounded-lg border border-edge bg-surface h-full overflow-hidden"
      data-testid="knowledge-interview"
    >
      <h3 className="text-sm font-semibold text-content break-words">{title}</h3>

      <div className="flex flex-wrap items-end gap-2">
        {presetTable ? (
          <p className="text-sm text-content">
            {t('knowledgeInterview.about')}{' '}
            <code className="text-xs">
              {presetApp ? `${presetApp}/${presetTable}` : presetTable}
            </code>
          </p>
        ) : (
          <label className="flex flex-col gap-1 text-xs text-content-muted min-w-0">
            {t('knowledgeInterview.chooseTable')}
            <select
              value={choice}
              onChange={(e) => {
                setChoice(e.target.value);
                fragen.reset();
              }}
              className="max-w-full px-2 py-1 border border-edge-strong rounded text-sm bg-surface text-content"
            >
              <option value="">{t('knowledgeInterview.choose')}</option>
              {(tables.data ?? []).map((x) => (
                <option key={`${x.slug}/${x.table}`} value={`${x.slug}/${x.table}`}>
                  {`${x.appName} · ${x.table}`}
                </option>
              ))}
            </select>
          </label>
        )}
        <button
          type="button"
          onClick={() => fragen.mutate()}
          disabled={!zielTabelle || fragen.isPending}
          className={`text-sm px-3 py-1.5 rounded disabled:opacity-50 ${akzent('knopf')}`}
        >
          {fragen.isPending
            ? t('knowledgeInterview.asking')
            : ergebnis
              ? t('knowledgeInterview.askAgain')
              : t('knowledgeInterview.ask')}
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto flex flex-col gap-3">
        {!ergebnis && !fragen.isPending && !fragen.error && (
          <Hinweis text={t('knowledgeInterview.intro')} />
        )}
        {fragen.isPending && <Hinweis text={t('knowledgeInterview.thinking')} />}
        {(fragen.error || tables.error) && (
          <p className="text-xs text-red-600 dark:text-red-400">
            {t('knowledgeInterview.error', { message: fehlertext(fragen.error ?? tables.error) })}
          </p>
        )}
        {ergebnis?.budgetNotice && (
          <p className="text-xs text-amber-700 dark:text-amber-400">{ergebnis.budgetNotice}</p>
        )}
        {ergebnis && !ergebnis.configured && (
          <Hinweis text={t('knowledgeInterview.notConfigured')} />
        )}
        {ergebnis?.configured && ergebnis.questions.length === 0 && (
          <Hinweis text={t('knowledgeInterview.none')} />
        )}
        {ergebnis?.configured && beantwortet > 0 && (
          <label className="flex items-center gap-1.5 text-xs text-content-muted">
            <input
              type="checkbox"
              checked={showAnswered}
              onChange={(e) => setShowAnswered(e.target.checked)}
            />
            {t('knowledgeInterview.showAnswered', { count: beantwortet })}
          </label>
        )}
        {ergebnis?.configured && (
          <ol className="flex flex-col gap-3">
            {offen.map((q) => (
              <QuestionCard
                key={q.key}
                q={q}
                appId={appId}
                pageId={pageId}
                elementId={element.id}
                app={ergebnis.table.slug}
                table={ergebnis.table.table}
                notePage={notePage}
              />
            ))}
          </ol>
        )}
      </div>
    </div>
  );
}

function Hinweis({ text }: { text: string }) {
  return <p className="text-xs text-content-faint">{text}</p>;
}

function fehlertext(err: unknown): string {
  return apiErrorLine(err, i18n.t.bind(i18n));
}

function QuestionCard({
  q,
  appId,
  pageId,
  elementId,
  app,
  table,
  notePage,
}: {
  q: InterviewQuestion;
  appId: number;
  pageId: number;
  elementId: number;
  app: string;
  table: string;
  notePage: string;
}) {
  const akzent = useAkzent();
  const { t } = useTranslation();
  const [title, setTitle] = useState(q.title);
  const [answer, setAnswer] = useState('');
  const save = useMutation({
    mutationFn: () =>
      api.post<{ data: { id: string; title: string } }>(
        `/api/apps/${appId}/knowledge/interview/answers`,
        { pageId, elementId, app, table, key: q.key, title, question: q.question, answer }
      ),
  });
  const gespeichert = save.data?.data;
  const id = `ki-${q.key.replace(/[^a-z0-9]/gi, '-')}`;

  return (
    <li
      className="rounded border border-edge p-3 flex flex-col gap-2"
      data-testid="interview-question"
    >
      <p className="text-[11px] text-content-faint">
        {q.answered ? `${t('knowledgeInterview.answered')} · ` : ''}
        {q.facts}
      </p>
      <p className="text-sm font-medium text-content">{q.question}</p>
      {gespeichert ? (
        <p className="text-xs text-green-700 dark:text-green-400" role="status">
          {t('knowledgeInterview.saved', { title: gespeichert.title })}{' '}
          <a
            href={`${notePage}?note_id=${encodeURIComponent(gespeichert.id)}`}
            className="text-blue-600 dark:text-blue-400 hover:underline"
          >
            {t('knowledgeInterview.open')}
          </a>
        </p>
      ) : (
        <form
          className="flex flex-col gap-1.5"
          onSubmit={(e) => {
            e.preventDefault();
            if (title.trim() && answer.trim()) save.mutate();
          }}
        >
          <label className="text-xs text-content-muted" htmlFor={`${id}-a`}>
            {t('knowledgeInterview.answer')}
          </label>
          <textarea
            id={`${id}-a`}
            value={answer}
            onChange={(e) => setAnswer(e.target.value)}
            rows={3}
            maxLength={20000}
            className="w-full px-2 py-1 border border-edge-strong rounded text-sm bg-surface text-content"
          />
          <label className="text-xs text-content-muted" htmlFor={`${id}-t`}>
            {t('knowledgeInterview.noteTitle')}
          </label>
          <input
            id={`${id}-t`}
            value={title}
            onChange={(e) => setTitle(e.target.value)}
            maxLength={200}
            className="w-full px-2 py-1 border border-edge-strong rounded text-sm bg-surface text-content"
          />
          {save.error && (
            <p className="text-xs text-red-600 dark:text-red-400">
              {t('knowledgeInterview.saveError', { message: fehlertext(save.error) })}
            </p>
          )}
          <div className="flex justify-end">
            <button
              type="submit"
              disabled={!title.trim() || !answer.trim() || save.isPending}
              className={`text-xs px-2 py-1 rounded disabled:opacity-50 ${akzent('knopf')}`}
            >
              {t('knowledgeInterview.save')}
            </button>
          </div>
        </form>
      )}
    </li>
  );
}

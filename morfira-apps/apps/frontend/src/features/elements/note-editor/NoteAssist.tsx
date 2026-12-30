import { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { api } from '../../../lib/api-client.js';
import { aiErrorText, type AiBudgetNotice as Notice } from '../ai-budget.js';
import AiBudgetNotice from '../AiBudgetNotice.js';
import { computeLineDiff, diffStats } from '../diff/diff.js';
import DiffLines from '../diff/DiffLines.js';
import {
  assistReplacement,
  assistTarget,
  completedBody,
  continuationInsert,
  continueTarget,
  NOTE_ASSIST_LANGUAGES,
  NOTE_ASSIST_MODES,
  NOTE_ASSIST_MORE,
  parseQuestionList,
  type AssistTarget,
  type NoteAssistMode,
} from './note-assist.js';
import { useAkzent } from '../akzent.js';

interface Props {
  appId: number;
  pageId: number;
  elementId: number;
  /** Text and selection as they stand at the moment of the click. */
  getDoc: () => { doc: string; from: number; to: number };
  /**
   * Replaces a range — as if typed: undo, autosave. `false` if different text now stands there
   * (typing continued while the AI was working); then nothing is replaced.
   */
  onApply: (from: number, to: number, expected: string, insert: string) => boolean;
  /**
   * “Vervollständigen” (complete, ADR 0351): submits the completed text as a proposal — `true` or the
   * error text. Without it the menu item is missing.
   */
  onPropose?: (body: string, reason: string) => Promise<true | string>;
}

interface Vorschlag {
  mode: NoteAssistMode;
  target: AssistTarget;
  after: string;
  lost: string[];
  notice?: Notice;
}

/**
 * “KI” (AI) menu above the note editor (Knowledge expansion M6, ADR 0343). Five actions; the result
 * comes **always as a comparison** and is put into the text only with “Übernehmen” (accept) — never silently.
 */
export default function NoteAssist({
  appId,
  pageId,
  elementId,
  getDoc,
  onApply,
  onPropose,
}: Props) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState<NoteAssistMode | 'complete' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [vorschlag, setVorschlag] = useState<Vorschlag | null>(null);
  const [fragen, setFragen] = useState<{ questions: string[]; notice?: Notice } | null>(null);
  const menuRef = useRef<HTMLDivElement | null>(null);
  // Submenu “Übersetzen” (translate) and the field for the free-form request (ADR 0520).
  const [sprachen, setSprachen] = useState(false);
  const [auftrag, setAuftrag] = useState<string | null>(null);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent) => {
      if (menuRef.current && !menuRef.current.contains(e.target as Node)) setOpen(false);
    };
    document.addEventListener('mousedown', close);
    return () => document.removeEventListener('mousedown', close);
  }, [open]);

  const run = async (
    mode: NoteAssistMode,
    extra: { language?: string; instruction?: string } = {}
  ) => {
    setOpen(false);
    setSprachen(false);
    setAuftrag(null);
    setError(null);
    const { doc, from, to } = getDoc();
    // “Weiterschreiben” (continue writing) starts at the caret and sends the text before it as a run-up.
    const weiter = mode === 'continue' ? continueTarget(doc, to) : null;
    const target = mode === 'continue' ? (weiter?.target ?? null) : assistTarget(doc, from, to);
    if (!target) {
      setError(t('noteEditor.assistEmpty'));
      return;
    }
    const text = weiter ? weiter.context : target.text;
    setBusy(mode);
    try {
      const res = await api.post<{
        data: { text: string; lost: string[]; budgetNotice?: Notice };
      }>(`/api/apps/${appId}/ai/note-assist`, { pageId, elementId, mode, text, ...extra });
      setVorschlag({
        mode,
        target,
        after: weiter
          ? continuationInsert(weiter.context, res.data.text)
          : assistReplacement(mode, target, res.data.text),
        lost: res.data.lost ?? [],
        ...(res.data.budgetNotice ? { notice: res.data.budgetNotice } : {}),
      });
    } catch (err) {
      // Without AI this is not a fault of the note, but a missing building block — in plain text.
      const code = (err as { code?: unknown } | null)?.code;
      setError(
        code === 'AI_NOT_CONFIGURED' ? t('noteEditor.assistNotConfigured') : aiErrorText(t, err)
      );
    } finally {
      setBusy(null);
    }
  };

  // “Vervollständigen”: the questions on the whole note, not on the selection — what the note
  // leaves open is what gets answered.
  const complete = async () => {
    setOpen(false);
    setError(null);
    const target = assistTarget(getDoc().doc, 0, 0);
    if (!target) {
      setError(t('noteEditor.assistEmpty'));
      return;
    }
    setBusy('complete');
    try {
      const res = await api.post<{ data: { text: string; budgetNotice?: Notice } }>(
        `/api/apps/${appId}/ai/note-assist`,
        { pageId, elementId, mode: 'gaps', text: target.text }
      );
      const questions = parseQuestionList(res.data.text).slice(0, 8);
      if (questions.length === 0) setError(t('noteEditor.completeNone'));
      else
        setFragen({
          questions,
          ...(res.data.budgetNotice ? { notice: res.data.budgetNotice } : {}),
        });
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      setError(
        code === 'AI_NOT_CONFIGURED' ? t('noteEditor.assistNotConfigured') : aiErrorText(t, err)
      );
    } finally {
      setBusy(null);
    }
  };

  return (
    <div ref={menuRef} className="relative">
      <button
        type="button"
        aria-haspopup="menu"
        aria-expanded={open}
        disabled={busy !== null}
        onClick={() => setOpen((v) => !v)}
        title={t('noteEditor.assistHint')}
        className="px-2 py-1 rounded border border-gray-300 dark:border-gray-600 hover:bg-gray-50 dark:hover:bg-gray-800 disabled:opacity-50"
      >
        {busy ? t('noteEditor.assistBusy') : `✨ ${t('noteEditor.assist')}`}
      </button>
      {open && (
        <div
          role="menu"
          className="absolute right-0 z-20 mt-1 max-h-[70vh] w-60 overflow-y-auto rounded-lg border border-edge bg-surface py-1 shadow-lg"
        >
          {NOTE_ASSIST_MODES.map((mode) => (
            <button
              key={mode}
              type="button"
              role="menuitem"
              onClick={() => void run(mode)}
              className="block w-full px-3 py-1.5 text-left text-xs text-content hover:bg-surface-muted"
            >
              {t(`noteEditor.assistMode_${mode}`)}
            </button>
          ))}
          <div className="my-1 border-t border-edge" />
          {NOTE_ASSIST_MORE.map((mode) => (
            <button
              key={mode}
              type="button"
              role="menuitem"
              onClick={() => void run(mode)}
              className="block w-full px-3 py-1.5 text-left text-xs text-content hover:bg-surface-muted"
            >
              {t(`noteEditor.assistMode_${mode}`)}
            </button>
          ))}
          <button
            type="button"
            role="menuitem"
            data-testid="assist-continue"
            onClick={() => void run('continue')}
            className="block w-full px-3 py-1.5 text-left text-xs text-content hover:bg-surface-muted"
          >
            {t('noteEditor.assistMode_continue')}
          </button>
          <button
            type="button"
            role="menuitem"
            aria-expanded={sprachen}
            data-testid="assist-translate"
            onClick={() => setSprachen((v) => !v)}
            className="block w-full px-3 py-1.5 text-left text-xs text-content hover:bg-surface-muted"
          >
            {t('noteEditor.assistMode_translate')} ▾
          </button>
          {sprachen && (
            <div className="flex flex-wrap gap-1 px-3 pb-1.5">
              {NOTE_ASSIST_LANGUAGES.map((language) => (
                <button
                  key={language}
                  type="button"
                  onClick={() => void run('translate', { language })}
                  className="rounded border border-edge px-1.5 py-0.5 text-[11px] text-content hover:bg-surface-muted"
                >
                  {t(`noteEditor.assistLanguage_${language}`)}
                </button>
              ))}
            </div>
          )}
          <button
            type="button"
            role="menuitem"
            aria-expanded={auftrag !== null}
            data-testid="assist-custom"
            onClick={() => setAuftrag((a) => (a === null ? '' : null))}
            className="block w-full px-3 py-1.5 text-left text-xs text-content hover:bg-surface-muted"
          >
            {t('noteEditor.assistMode_custom')} ▾
          </button>
          {auftrag !== null && (
            <form
              className="flex flex-col gap-1 px-3 pb-1.5"
              onSubmit={(e) => {
                e.preventDefault();
                if (auftrag.trim().length >= 3) void run('custom', { instruction: auftrag.trim() });
              }}
            >
              <textarea
                autoFocus
                rows={2}
                maxLength={500}
                value={auftrag}
                onChange={(e) => setAuftrag(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === 'Enter' && !e.shiftKey) {
                    e.preventDefault();
                    e.currentTarget.form?.requestSubmit();
                  }
                }}
                placeholder={t('noteEditor.assistCustomPlaceholder')}
                aria-label={t('noteEditor.assistMode_custom')}
                className="w-full rounded border border-edge-strong bg-surface px-2 py-1 text-xs text-content"
              />
              <button
                type="submit"
                disabled={auftrag.trim().length < 3}
                className="self-end rounded bg-accent px-2 py-0.5 text-[11px] text-accent-contrast disabled:opacity-50"
              >
                {t('noteEditor.assistCustomRun')}
              </button>
            </form>
          )}
          {onPropose && (
            <button
              type="button"
              role="menuitem"
              onClick={() => void complete()}
              className="block w-full border-t border-edge px-3 py-1.5 text-left text-xs text-content hover:bg-surface-muted"
            >
              {t('noteEditor.complete')}
            </button>
          )}
          <p className="border-t border-edge px-3 py-1.5 text-[11px] text-content-muted">
            {t('noteEditor.assistScope')}
          </p>
        </div>
      )}
      {error && (
        <p
          role="alert"
          className="absolute right-0 z-20 mt-1 w-64 rounded border border-red-200 bg-surface p-2 text-xs text-red-600 dark:border-red-900 dark:text-red-400"
        >
          {error}
        </p>
      )}
      {fragen && onPropose && (
        <CompleteDialog
          questions={fragen.questions}
          notice={fragen.notice ?? null}
          onCancel={() => setFragen(null)}
          onSubmit={(answers) => {
            const body = completedBody(getDoc().doc, answers, new Date());
            const n = answers.filter((a) => a.answer.trim()).length;
            return onPropose(body, t('noteEditor.completeReason', { count: n }));
          }}
        />
      )}
      {vorschlag && (
        <AssistDialog
          vorschlag={vorschlag}
          onCancel={() => setVorschlag(null)}
          onAccept={() => {
            const { from, to, text } = vorschlag.target;
            if (!onApply(from, to, text, vorschlag.after)) setError(t('noteEditor.assistStale'));
            setVorschlag(null);
          }}
        />
      )}
    </div>
  );
}

function AssistDialog({
  vorschlag,
  onCancel,
  onAccept,
}: {
  vorschlag: Vorschlag;
  onCancel: () => void;
  onAccept: () => void;
}) {
  const akzent = useAkzent();
  const { t } = useTranslation();
  const lines = useMemo(
    () => computeLineDiff(vorschlag.target.text, vorschlag.after),
    [vorschlag.target.text, vorschlag.after]
  );
  const { added, removed } = diffStats(lines);
  const unchanged = added === 0 && removed === 0;
  const acceptRef = useRef<HTMLButtonElement | null>(null);
  useEffect(() => {
    acceptRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t(`noteEditor.assistMode_${vorschlag.mode}`)}
    >
      <div className="flex max-h-[85vh] w-full max-w-3xl flex-col rounded-xl bg-surface shadow-2xl">
        <div className="flex items-baseline gap-2 border-b border-edge px-4 py-3">
          <h3 className="text-sm font-semibold text-content">
            {t(`noteEditor.assistMode_${vorschlag.mode}`)}
          </h3>
          <span className="text-xs text-content-muted">
            {vorschlag.mode === 'continue'
              ? t('noteEditor.assistAtCursor')
              : vorschlag.target.selection
                ? t('noteEditor.assistOnSelection')
                : t('noteEditor.assistOnNote')}
          </span>
          <span className="ml-auto font-mono text-xs">
            <span className="text-green-600 dark:text-green-400">+{added}</span>{' '}
            <span className="text-red-600 dark:text-red-400">−{removed}</span>
          </span>
        </div>
        {vorschlag.lost.length > 0 && (
          <p
            role="alert"
            className="mx-4 mt-3 rounded bg-amber-50 px-3 py-2 text-xs text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
          >
            {t('noteEditor.assistLost', { refs: vorschlag.lost.join(', ') })}
          </p>
        )}
        <div className="mx-4 my-3 min-h-0 flex-1 overflow-auto rounded border border-edge">
          {unchanged ? (
            <p className="p-3 text-xs text-content-muted">{t('noteEditor.assistUnchanged')}</p>
          ) : (
            <DiffLines lines={lines} />
          )}
        </div>
        <div className="px-4">
          <AiBudgetNotice notice={vorschlag.notice ?? null} />
        </div>
        <div className="flex justify-end gap-3 border-t border-edge px-4 py-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-4 py-2 text-sm text-content-muted hover:bg-surface-muted"
          >
            {t('noteEditor.assistDiscard')}
          </button>
          <button
            ref={acceptRef}
            type="button"
            disabled={unchanged}
            onClick={onAccept}
            className={`rounded-lg px-4 py-2 text-sm disabled:opacity-50 ${akzent('knopf')}`}
          >
            {t('noteEditor.assistAccept')}
          </button>
        </div>
      </div>
    </div>
  );
}

/**
 * “Vervollständigen” (ADR 0351): the AI's questions, below each a field for the answer. What is submitted
 * is a proposal — the person responsible decides on it (M1), not this dialog.
 */
function CompleteDialog({
  questions,
  notice,
  onCancel,
  onSubmit,
}: {
  questions: string[];
  notice: Notice | null;
  onCancel: () => void;
  onSubmit: (answers: Array<{ question: string; answer: string }>) => Promise<true | string>;
}) {
  const akzent = useAkzent();
  const { t } = useTranslation();
  const [answers, setAnswers] = useState<string[]>(() => questions.map(() => ''));
  const [state, setState] = useState<'idle' | 'sending' | 'done'>('idle');
  const [fehler, setFehler] = useState<string | null>(null);
  const beantwortet = answers.filter((a) => a.trim()).length;
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onCancel();
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [onCancel]);

  const submit = async () => {
    setState('sending');
    setFehler(null);
    const r = await onSubmit(
      questions.map((question, i) => ({ question, answer: answers[i] ?? '' }))
    );
    if (r === true) setState('done');
    else {
      setFehler(r);
      setState('idle');
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      role="dialog"
      aria-modal="true"
      aria-label={t('noteEditor.completeTitle')}
    >
      <div className="flex max-h-[85vh] w-full max-w-2xl flex-col rounded-xl bg-surface shadow-2xl">
        <div className="border-b border-edge px-4 py-3">
          <h3 className="text-sm font-semibold text-content">{t('noteEditor.completeTitle')}</h3>
          <p className="mt-0.5 text-xs text-content-muted">{t('noteEditor.completeIntro')}</p>
        </div>
        {state === 'done' ? (
          <p className="m-4 text-sm text-green-700 dark:text-green-400" role="status">
            {t('noteEditor.completeDone', { count: beantwortet })}
          </p>
        ) : (
          <ol className="min-h-0 flex-1 overflow-auto px-4 py-3 flex flex-col gap-3">
            {questions.map((q, i) => (
              <li key={i} className="flex flex-col gap-1">
                <label htmlFor={`complete-${i}`} className="text-sm text-content">
                  {q}
                </label>
                <textarea
                  id={`complete-${i}`}
                  rows={2}
                  value={answers[i] ?? ''}
                  onChange={(e) =>
                    setAnswers((alt) => alt.map((a, j) => (j === i ? e.target.value : a)))
                  }
                  placeholder={t('noteEditor.completeSkip')}
                  className="w-full rounded border border-edge-strong bg-surface px-2 py-1 text-sm text-content"
                />
              </li>
            ))}
          </ol>
        )}
        <div className="px-4">
          <AiBudgetNotice notice={notice} />
          {fehler && (
            <p role="alert" className="text-xs text-red-600 dark:text-red-400">
              {t('noteEditor.completeError', { message: fehler })}
            </p>
          )}
        </div>
        <div className="flex justify-end gap-3 border-t border-edge px-4 py-3">
          <button
            type="button"
            onClick={onCancel}
            className="rounded-lg px-4 py-2 text-sm text-content-muted hover:bg-surface-muted"
          >
            {state === 'done' ? t('noteEditor.completeClose') : t('noteEditor.assistDiscard')}
          </button>
          {state !== 'done' && (
            <button
              type="button"
              disabled={beantwortet === 0 || state === 'sending'}
              onClick={() => void submit()}
              className={`rounded-lg px-4 py-2 text-sm disabled:opacity-50 ${akzent('knopf')}`}
            >
              {t('noteEditor.completeSubmit')}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

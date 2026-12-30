import { useEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';

import { apiErrorLine } from '../../../lib/api-error-text.js';
import { refOf, sourceLabel, type Fundstelle } from './fundstellen.js';
import { useAkzent } from '../akzent.js';

/** What the rating passes to the action — the caller turns it into the action parameters. */
export interface FeedbackInput {
  rating: 1 | -1;
  comment?: string;
  correction?: string;
  source?: Fundstelle;
}

/** What came of it: only booked, or a proposal on the source note. */
export type FeedbackOutcome = 'feedback' | 'proposal';

interface Props {
  /** Citations of the answer; only notes (with `document_id`) can carry a proposal. */
  sources: Fundstelle[];
  onSend: (input: FeedbackInput) => Promise<FeedbackOutcome>;
}

type Phase =
  | { kind: 'ask' }
  | { kind: 'report' }
  | { kind: 'sending'; rating: 1 | -1 }
  | { kind: 'done'; outcome: FeedbackOutcome; title?: string; rating: 1 | -1 }
  | { kind: 'error'; message: string; report: boolean };

/**
 * 👍/👎 below an answer from Knowledge (Knowledge expansion M2, ADR 0341).
 *
 * 👎 asks “Was stimmt nicht?” (what is wrong?) and — if there is a source note — “Wie wäre es richtig?”
 * (what would be right?). Only with this second entry does it become a proposal on the note; the
 * hint on the field says so, so that nobody believes “stimmt nicht” (is wrong) alone already changes something.
 */
export default function AnswerFeedback({ sources, onSend }: Props) {
  const akzent = useAkzent();
  const { t } = useTranslation();
  const notes = sources.filter((q) => q.document_id);
  const [phase, setPhase] = useState<Phase>({ kind: 'ask' });
  const [comment, setComment] = useState('');
  const [correction, setCorrection] = useState('');
  const [target, setTarget] = useState(0);
  const formRef = useRef<HTMLFormElement | null>(null);
  // The form opens below the answer, often below the visible history (on the phone always)
  // — without scrolling it into view, “Senden” (send) would be out of sight.
  const opened = phase.kind === 'report';
  useEffect(() => {
    if (opened) formRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [opened]);

  const send = async (input: FeedbackInput) => {
    setPhase({ kind: 'sending', rating: input.rating });
    try {
      const outcome = await onSend(input);
      setPhase({
        kind: 'done',
        outcome,
        rating: input.rating,
        ...(input.source?.title ? { title: input.source.title } : {}),
      });
    } catch (err) {
      setPhase({
        kind: 'error',
        message: apiErrorLine(err, t),
        report: input.rating < 0,
      });
    }
  };

  if (phase.kind === 'done') {
    return (
      <p className="text-[11px] text-green-600 dark:text-green-400" role="status">
        {phase.outcome === 'proposal'
          ? t('element.knowledge.feedbackProposal', { title: phase.title ?? '' })
          : phase.rating > 0
            ? t('element.knowledge.feedbackThanks')
            : t('element.knowledge.feedbackSaved')}
      </p>
    );
  }

  const reporting =
    phase.kind === 'report' ||
    (phase.kind === 'sending' && phase.rating < 0) ||
    (phase.kind === 'error' && phase.report);
  if (reporting) {
    const source = notes[target];
    return (
      <form
        ref={formRef}
        className="space-y-2 rounded-lg border border-edge bg-surface p-2 text-xs"
        onSubmit={(e) => {
          e.preventDefault();
          if (!comment.trim()) return;
          void send({
            rating: -1,
            comment: comment.trim(),
            ...(correction.trim() && source ? { correction: correction.trim() } : {}),
            ...(source ? { source } : {}),
          });
        }}
      >
        <label className="block space-y-1">
          <span className="font-medium text-content">{t('element.knowledge.feedbackWhat')}</span>
          <textarea
            value={comment}
            onChange={(e) => setComment(e.target.value)}
            rows={2}
            required
            className="w-full rounded border border-edge bg-surface px-2 py-1 text-content"
          />
        </label>
        {notes.length > 1 && (
          <label className="block space-y-1">
            <span className="font-medium text-content">{t('element.knowledge.feedbackWhere')}</span>
            <select
              value={target}
              onChange={(e) => setTarget(Number(e.target.value))}
              className="w-full rounded border border-edge bg-surface px-2 py-1 text-content"
            >
              {notes.map((q, i) => (
                <option key={i} value={i}>
                  [{refOf(q, sources.indexOf(q))}] {sourceLabel(q)}
                </option>
              ))}
            </select>
          </label>
        )}
        {source && (
          <label className="block space-y-1">
            <span className="font-medium text-content">{t('element.knowledge.feedbackRight')}</span>
            <textarea
              value={correction}
              onChange={(e) => setCorrection(e.target.value)}
              rows={2}
              className="w-full rounded border border-edge bg-surface px-2 py-1 text-content"
            />
            <span className="block text-content-muted">
              {t('element.knowledge.feedbackRightHint', { title: source.title ?? '' })}
            </span>
          </label>
        )}
        {phase.kind === 'error' && (
          <p className="text-red-600 dark:text-red-400" role="alert">
            {phase.message}
          </p>
        )}
        <div className="flex gap-2">
          <button
            type="submit"
            disabled={phase.kind === 'sending' || !comment.trim()}
            className={`rounded px-2 py-1 disabled:opacity-50 ${akzent('knopf')}`}
          >
            {t('element.knowledge.feedbackSend')}
          </button>
          <button
            type="button"
            onClick={() => setPhase({ kind: 'ask' })}
            className="rounded px-2 py-1 text-content-muted hover:underline"
          >
            {t('element.knowledge.feedbackCancel')}
          </button>
        </div>
      </form>
    );
  }

  return (
    <div className="flex items-center gap-1 text-[11px] text-content-muted">
      <span>{t('element.knowledge.feedbackAsk')}</span>
      <button
        type="button"
        aria-label={t('element.knowledge.feedbackUp')}
        title={t('element.knowledge.feedbackUp')}
        disabled={phase.kind === 'sending'}
        onClick={() => void send({ rating: 1 })}
        className="rounded px-1 hover:bg-surface-muted"
      >
        👍
      </button>
      <button
        type="button"
        aria-label={t('element.knowledge.feedbackDown')}
        title={t('element.knowledge.feedbackDown')}
        onClick={() => setPhase({ kind: 'report' })}
        className="rounded px-1 hover:bg-surface-muted"
      >
        👎
      </button>
      {phase.kind === 'error' && (
        <span className="text-red-600 dark:text-red-400" role="alert">
          {phase.message}
        </span>
      )}
    </div>
  );
}

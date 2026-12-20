import { useEffect, useMemo, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../../lib/api-error-text.js';

import { useConfirm } from '../../shared/ConfirmProvider.js';
import { findQuote } from '../../markdown-editor/comment-anchor.js';
import {
  addComment,
  deleteComment,
  listComments,
  updateComment,
  type NotebookComment,
  type NotebookRef,
} from './notebook-api.js';

/** Query key of a page's comments — sidebar and editor share the existing data. */
export const commentsKey = (r: NotebookRef, noteId: string) =>
  ['notebook-comments', r.appId, r.elementId, noteId] as const;

interface Props {
  nbRef: NotebookRef;
  noteId: string;
  /** The text of the page — it shows whether the commented spot is still there. */
  text: string;
  onJump: (line: number) => void;
  /** A text passage on which a comment is currently being started (from the selection in the editor). */
  quote?: string | null;
  onQuoteUsed?: () => void;
  /** A quote whose comment is to be highlighted (click on the spot in the text). */
  focusQuote?: string | null;
}

const zeit = (v: string) => {
  const d = new Date(v);
  return Number.isNaN(d.getTime())
    ? ''
    : d.toLocaleString(undefined, { dateStyle: 'short', timeStyle: 'short' });
};

/**
 * Comments on text passages (ADR 0521): the sidebar tab. A comment lies next to the
 * text and hangs on the spot through its quote; if the wording is no longer in the text, the
 * comment stays on the page and says so. Commenting is not writing to the note — it also works
 * where someone may only read.
 */
export default function NotebookComments({
  nbRef,
  noteId,
  text,
  onJump,
  quote,
  onQuoteUsed,
  focusQuote,
}: Props) {
  const { t } = useTranslation();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const key = commentsKey(nbRef, noteId);
  const { data, isLoading, error } = useQuery({
    queryKey: key,
    queryFn: () => listComments(nbRef, noteId),
  });
  const [erledigte, setErledigte] = useState(false);
  const [neu, setNeu] = useState('');
  const [antwortAuf, setAntwortAuf] = useState<string | null>(null);
  const [antwort, setAntwort] = useState('');
  const [bearbeite, setBearbeite] = useState<{ id: string; body: string } | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const feld = useRef<HTMLTextAreaElement | null>(null);

  // If a text passage comes from the editor, the field is already waiting for the comment on it.
  useEffect(() => {
    if (quote) feld.current?.focus();
  }, [quote]);

  const nachher = () => {
    void qc.invalidateQueries({ queryKey: key });
    // The count on the tab comes with the page.
    void qc.invalidateQueries({
      queryKey: ['notebook-note', nbRef.appId, nbRef.elementId, noteId],
    });
  };
  const melde = (err: unknown) => setFehler(apiErrorLine(err, t));
  const anlegen = useMutation({
    mutationFn: (c: { body: string; quote?: string; parentId?: string }) =>
      addComment(nbRef, noteId, c),
    onMutate: () => setFehler(null),
    onSuccess: nachher,
    onError: melde,
  });
  const aendern = useMutation({
    mutationFn: (c: { id: string; body?: string; resolved?: boolean }) =>
      updateComment(nbRef, noteId, c.id, {
        ...(c.body !== undefined ? { body: c.body } : {}),
        ...(c.resolved !== undefined ? { resolved: c.resolved } : {}),
      }),
    onMutate: () => setFehler(null),
    onSuccess: nachher,
    onError: melde,
  });
  const loeschen = useMutation({
    mutationFn: (id: string) => deleteComment(nbRef, noteId, id),
    onMutate: () => setFehler(null),
    onSuccess: nachher,
    onError: melde,
  });

  const alle = useMemo(() => data ?? [], [data]);
  const antworten = useMemo(() => {
    const karte = new Map<string, NotebookComment[]>();
    for (const c of alle) {
      if (c.parentId) karte.set(c.parentId, [...(karte.get(c.parentId) ?? []), c]);
    }
    return karte;
  }, [alle]);
  const wurzeln = alle.filter((c) => !c.parentId && (erledigte || !c.resolvedAt));
  const erledigtZahl = alle.filter((c) => !c.parentId && c.resolvedAt).length;

  const springe = (zitat: string) => {
    const stelle = findQuote(text, zitat);
    if (stelle) onJump(text.slice(0, stelle.from).split('\n').length - 1);
  };
  const absenden = () => {
    const body = neu.trim();
    if (!body) return;
    anlegen.mutate(
      { body, ...(quote ? { quote } : {}) },
      {
        onSuccess: () => {
          setNeu('');
          onQuoteUsed?.();
        },
      }
    );
  };
  const knopf =
    'rounded px-1.5 py-0.5 text-xs text-accent hover:bg-surface-muted disabled:opacity-50';
  const eingabe =
    'w-full rounded border border-edge bg-surface px-2 py-1 text-sm text-content placeholder:text-content-muted';

  const zeile = (c: NotebookComment, istAntwort: boolean) => (
    <div key={c.id} className={istAntwort ? 'mt-2 border-l-2 border-edge pl-2' : ''}>
      <div className="text-xs text-content-muted">
        <span className="font-medium text-content">{c.author}</span> · {zeit(c.createdAt)}
        {c.updatedAt && ` · ${t('notebook.commentEdited')}`}
      </div>
      {bearbeite?.id === c.id ? (
        <form
          className="mt-1 flex flex-col gap-1"
          onSubmit={(e) => {
            e.preventDefault();
            const body = bearbeite.body.trim();
            if (body) aendern.mutate({ id: c.id, body }, { onSuccess: () => setBearbeite(null) });
          }}
        >
          <textarea
            autoFocus
            rows={2}
            maxLength={4000}
            value={bearbeite.body}
            onChange={(e) => setBearbeite({ id: c.id, body: e.target.value })}
            aria-label={t('notebook.commentEdit')}
            className={eingabe}
          />
          <div className="flex gap-1">
            <button type="submit" className={knopf} disabled={aendern.isPending}>
              {t('notebook.apply')}
            </button>
            <button type="button" className={knopf} onClick={() => setBearbeite(null)}>
              {t('notebook.cancel')}
            </button>
          </div>
        </form>
      ) : (
        <p className="whitespace-pre-wrap break-words text-content">{c.body}</p>
      )}
      {bearbeite?.id !== c.id && (
        <div className="mt-0.5 flex flex-wrap gap-x-1">
          {!istAntwort && (
            <button
              type="button"
              className={knopf}
              onClick={() => {
                setAntwortAuf(antwortAuf === c.id ? null : c.id);
                setAntwort('');
              }}
            >
              {t('notebook.commentReply')}
            </button>
          )}
          {!istAntwort && c.canResolve && (
            <button
              type="button"
              className={knopf}
              disabled={aendern.isPending}
              data-testid="notebook-comment-resolve"
              onClick={() => aendern.mutate({ id: c.id, resolved: !c.resolvedAt })}
            >
              {c.resolvedAt ? t('notebook.commentReopen') : t('notebook.commentResolve')}
            </button>
          )}
          {c.canEdit && (
            <button
              type="button"
              className={knopf}
              onClick={() => setBearbeite({ id: c.id, body: c.body })}
            >
              {t('notebook.commentEdit')}
            </button>
          )}
          {c.canResolve && (
            <button
              type="button"
              className={`${knopf} text-red-600 dark:text-red-400`}
              disabled={loeschen.isPending}
              onClick={() =>
                void (async () => {
                  const ja = await confirm({
                    title: t('notebook.commentDeleteTitle'),
                    text: t('notebook.commentDeleteText'),
                    confirmLabel: t('notebook.delete'),
                  });
                  if (ja) loeschen.mutate(c.id);
                })()
              }
            >
              {t('notebook.delete')}
            </button>
          )}
        </div>
      )}
    </div>
  );

  return (
    <div className="flex flex-col gap-2" data-testid="notebook-comments">
      {isLoading && <p className="text-content-muted">…</p>}
      {error && <p className="text-red-600 dark:text-red-400">{t('notebook.panelError')}</p>}
      {fehler && (
        <p className="text-xs text-red-600 dark:text-red-400" role="alert">
          {fehler}
        </p>
      )}
      {!isLoading && !error && wurzeln.length === 0 && (
        <p className="text-content-muted">{t('notebook.panelEmpty.comments')}</p>
      )}
      <ul className="space-y-2">
        {wurzeln.map((c) => {
          const da = c.quote ? findQuote(text, c.quote) !== null : true;
          return (
            <li
              key={c.id}
              data-comment-id={c.id}
              className={`rounded border p-2 ${
                focusQuote && c.quote === focusQuote ? 'border-accent' : 'border-edge'
              } ${c.resolvedAt ? 'opacity-60' : ''}`}
            >
              {c.quote && (
                <button
                  type="button"
                  disabled={!da}
                  title={da ? t('notebook.commentJump') : t('notebook.commentQuoteGone')}
                  className="mb-1 block w-full truncate border-l-2 border-amber-400 pl-2 text-left text-xs italic text-content-muted hover:text-content disabled:cursor-default disabled:line-through"
                  onClick={() => springe(c.quote ?? '')}
                >
                  {c.quote}
                </button>
              )}
              {c.quote && !da && (
                <p className="mb-1 text-[11px] text-content-muted">
                  {t('notebook.commentQuoteGone')}
                </p>
              )}
              {zeile(c, false)}
              {(antworten.get(c.id) ?? []).map((a) => zeile(a, true))}
              {antwortAuf === c.id && (
                <form
                  className="mt-2 flex flex-col gap-1"
                  onSubmit={(e) => {
                    e.preventDefault();
                    const body = antwort.trim();
                    if (!body) return;
                    anlegen.mutate(
                      { body, parentId: c.id },
                      {
                        onSuccess: () => {
                          setAntwort('');
                          setAntwortAuf(null);
                        },
                      }
                    );
                  }}
                >
                  <textarea
                    autoFocus
                    rows={2}
                    maxLength={4000}
                    value={antwort}
                    onChange={(e) => setAntwort(e.target.value)}
                    placeholder={t('notebook.commentReplyPlaceholder')}
                    aria-label={t('notebook.commentReply')}
                    className={eingabe}
                  />
                  <button
                    type="submit"
                    className={`${knopf} self-start`}
                    disabled={anlegen.isPending || !antwort.trim()}
                  >
                    {t('notebook.commentReply')}
                  </button>
                </form>
              )}
            </li>
          );
        })}
      </ul>
      {erledigtZahl > 0 && (
        <button
          type="button"
          className={`${knopf} self-start`}
          aria-pressed={erledigte}
          onClick={() => setErledigte((v) => !v)}
        >
          {erledigte
            ? t('notebook.commentHideResolved')
            : t('notebook.commentShowResolved', { count: erledigtZahl })}
        </button>
      )}
      <form
        className="flex flex-col gap-1 border-t border-edge pt-2"
        onSubmit={(e) => {
          e.preventDefault();
          absenden();
        }}
      >
        {quote && (
          <div className="flex items-start gap-1 text-xs">
            <span className="min-w-0 flex-1 truncate border-l-2 border-amber-400 pl-2 italic text-content-muted">
              {quote}
            </span>
            <button
              type="button"
              className="shrink-0 rounded px-1 text-content-muted hover:bg-surface-muted"
              aria-label={t('notebook.commentQuoteRemove')}
              title={t('notebook.commentQuoteRemove')}
              onClick={onQuoteUsed}
            >
              ×
            </button>
          </div>
        )}
        <textarea
          ref={feld}
          rows={2}
          maxLength={4000}
          value={neu}
          data-testid="notebook-comment-input"
          onChange={(e) => setNeu(e.target.value)}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && (e.ctrlKey || e.metaKey)) {
              e.preventDefault();
              absenden();
            }
          }}
          placeholder={quote ? t('notebook.commentOnQuote') : t('notebook.commentOnPage')}
          aria-label={t('notebook.commentNew')}
          className={eingabe}
        />
        <button
          type="submit"
          data-testid="notebook-comment-submit"
          className="self-start rounded bg-accent px-2 py-1 text-xs text-accent-contrast disabled:opacity-50"
          disabled={anlegen.isPending || !neu.trim()}
        >
          {t('notebook.commentNew')}
        </button>
      </form>
    </div>
  );
}

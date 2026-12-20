import { useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ApiClientError } from '../../../lib/api-client.js';
import { useConfirm } from '../../shared/ConfirmProvider.js';
import {
  listNotes,
  listTags,
  removeTag,
  renameTag,
  type NotebookRef,
  type TidyFailure,
} from './notebook-api.js';
import { sweepAll } from './notebook-tidy-model.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';

/**
 * The notebook's tags (ADR 0504).
 *
 * A list with counts; a click shows the pages with this tag. Renaming merges with
 * an existing one, removing takes it out of every page — both in the text of the pages and
 * only within the notebook's area. What could not be changed unambiguously stands there afterwards.
 */
export default function NotebookTags({
  nbRef,
  canEdit,
  onOpen,
  onChanged,
  onClose,
}: {
  nbRef: NotebookRef;
  canEdit: boolean;
  onOpen: (id: string) => void;
  onChanged: () => void;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const confirm = useConfirm();
  const qc = useQueryClient();
  const [gewaehlt, setGewaehlt] = useState<string | null>(null);
  const [neuerName, setNeuerName] = useState<string | null>(null);
  const [laeuft, setLaeuft] = useState<string | null>(null);
  const [fehler, setFehler] = useState<string | null>(null);
  const [nichtGeaendert, setNichtGeaendert] = useState<TidyFailure[]>([]);

  const tagsKey = ['notebook-tags', nbRef.appId, nbRef.elementId];
  const tags = useQuery({ queryKey: tagsKey, queryFn: () => listTags(nbRef) });
  const seiten = useQuery({
    queryKey: ['notebook-tag-pages', nbRef.appId, nbRef.elementId, gewaehlt],
    queryFn: () => listNotes(nbRef, undefined, gewaehlt!),
    enabled: gewaehlt !== null,
  });

  const nachher = (ergebnis: { changed: number; failed: TidyFailure[] }, tag: string | null) => {
    setLaeuft(null);
    setNichtGeaendert(ergebnis.failed);
    setGewaehlt(tag);
    void qc.invalidateQueries({ queryKey: tagsKey });
    void qc.invalidateQueries({ queryKey: ['notebook-tag-pages', nbRef.appId, nbRef.elementId] });
    onChanged();
  };

  const versuche = async (f: () => Promise<void>) => {
    setFehler(null);
    try {
      await f();
    } catch (err) {
      setLaeuft(null);
      setFehler(err instanceof ApiClientError ? apiErrorLine(err, t) : t('notebook.tagsFailed'));
    }
  };

  const umbenennen = (alt: string, neu: string) =>
    versuche(async () => {
      const ziel = neu.trim().replace(/^#/, '');
      if (!ziel || ziel === alt) return;
      setNeuerName(null);
      setLaeuft(t('notebook.tagsRenaming', { tag: alt }));
      const r = await sweepAll(() => renameTag(nbRef, alt, ziel));
      nachher(r, ziel);
    });

  const entfernen = (tag: string) =>
    versuche(async () => {
      const ok = await confirm({
        title: t('notebook.tagsRemoveTitle', { tag }),
        text: t('notebook.tagsRemoveText', { tag }),
        confirmLabel: t('notebook.tagsRemove'),
      });
      if (!ok) return;
      setLaeuft(t('notebook.tagsRemoving', { tag }));
      const r = await sweepAll(() => removeTag(nbRef, tag));
      nachher(r, null);
    });

  const liste = tags.data ?? [];
  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="notebook-tags">
      <div className="flex items-center border-b border-edge p-2">
        <span className="flex-1 text-sm font-semibold text-content">{t('notebook.tags')}</span>
        <button type="button" className="text-xs text-content-muted" onClick={onClose}>
          ✕
        </button>
      </div>
      <div className="min-h-0 flex-1 space-y-2 overflow-y-auto p-2 text-sm">
        {fehler && (
          <p role="alert" className="text-red-700 dark:text-red-300">
            {fehler}
          </p>
        )}
        {laeuft && <p className="text-content-muted">{laeuft}</p>}
        {nichtGeaendert.length > 0 && (
          <details className="rounded border border-edge px-2 py-1 text-xs">
            <summary>{t('notebook.tagsUnchanged', { count: nichtGeaendert.length })}</summary>
            <ul className="mt-1 list-disc pl-4">
              {nichtGeaendert.map((f) => (
                <li key={f.id}>
                  {f.title ?? f.id}: {f.message}
                </li>
              ))}
            </ul>
          </details>
        )}
        {tags.isLoading && <p className="text-content-muted">…</p>}
        {!tags.isLoading && liste.length === 0 && (
          <p className="text-content-muted">{t('notebook.tagsNone')}</p>
        )}
        <ul className="space-y-0.5">
          {liste.map(({ tag, count }) => (
            <li key={tag}>
              {neuerName !== null && gewaehlt === tag ? (
                <form
                  onSubmit={(e) => {
                    e.preventDefault();
                    void umbenennen(tag, neuerName);
                  }}
                >
                  <input
                    autoFocus
                    value={neuerName}
                    aria-label={t('notebook.tagsNewName')}
                    onChange={(e) => setNeuerName(e.target.value)}
                    onKeyDown={(e) => e.key === 'Escape' && setNeuerName(null)}
                    className="w-full rounded border border-edge bg-surface px-2 py-0.5 text-sm"
                  />
                  <span className="text-xs text-content-muted">{t('notebook.tagsMergeHint')}</span>
                </form>
              ) : (
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    className={`flex-1 truncate rounded px-2 py-1 text-left hover:bg-surface-muted ${gewaehlt === tag ? 'font-medium text-content' : 'text-content'}`}
                    style={{ paddingLeft: `${0.5 + (tag.split('/').length - 1) * 0.9}rem` }}
                    aria-pressed={gewaehlt === tag}
                    onClick={() => setGewaehlt(gewaehlt === tag ? null : tag)}
                  >
                    #{tag} <span className="text-xs text-content-muted">{count}</span>
                  </button>
                  {canEdit && gewaehlt === tag && laeuft === null && (
                    <>
                      <button
                        type="button"
                        className="rounded px-1 text-xs text-content-muted hover:bg-surface-muted"
                        title={t('notebook.tagsRename')}
                        aria-label={t('notebook.tagsRename')}
                        onClick={() => setNeuerName(tag)}
                      >
                        ✎
                      </button>
                      <button
                        type="button"
                        className="rounded px-1 text-xs text-content-muted hover:bg-surface-muted"
                        title={t('notebook.tagsRemove')}
                        aria-label={t('notebook.tagsRemove')}
                        onClick={() => void entfernen(tag)}
                      >
                        🗑
                      </button>
                    </>
                  )}
                </div>
              )}
              {gewaehlt === tag && neuerName === null && (
                <ul className="mb-1 ml-4 border-l border-edge pl-2">
                  {seiten.isLoading && <li className="text-content-muted">…</li>}
                  {(seiten.data?.notes ?? []).map((n) => (
                    <li key={n.id}>
                      <button
                        type="button"
                        className="w-full truncate rounded px-1 py-0.5 text-left text-accent hover:bg-surface-muted"
                        onClick={() => onOpen(n.id)}
                      >
                        {n.title}
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </li>
          ))}
        </ul>
      </div>
    </div>
  );
}

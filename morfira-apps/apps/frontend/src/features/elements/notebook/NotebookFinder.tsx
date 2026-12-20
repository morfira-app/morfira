import { useEffect, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { searchNotes, type NotebookRef } from './notebook-api.js';

interface Props {
  nbRef: NotebookRef;
  /** Search term (not empty). */
  query: string;
  onOpen: (id: string) => void;
  onClose: () => void;
}

/** Highlight the term in the excerpt — as text, never as HTML. */
function markiert(text: string, frage: string) {
  const begriffe = frage
    .split(/\s+/)
    .map((w) => w.trim())
    .filter((w) => w.length >= 3);
  if (begriffe.length === 0) return text;
  const muster = new RegExp(
    `(${begriffe.map((b) => b.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')).join('|')})`,
    'gi'
  );
  return text.split(muster).map((teil, i) =>
    i % 2 === 1 ? (
      <mark key={i} className="rounded bg-yellow-200 px-0.5 text-content dark:bg-yellow-700">
        {teil}
      </mark>
    ) : (
      teil
    )
  );
}

/**
 * The middle column in search mode (notebook phase 4; Core ADR-068): hits with the place where found, short
 * enough for the narrow column — search, choose, keep searching as in OneNote. The open tasks
 * stand in the content area (`NotebookTasks`).
 */
export default function NotebookFinder({ nbRef, query, onOpen, onClose }: Props) {
  const { t } = useTranslation();
  const frage = query.trim();
  const [verzoegert, setVerzoegert] = useState(frage);
  useEffect(() => {
    const id = setTimeout(() => setVerzoegert(frage), 300);
    return () => clearTimeout(id);
  }, [frage]);

  const suche = useQuery({
    queryKey: ['notebook-search', nbRef.appId, nbRef.elementId, nbRef.recordKey, verzoegert],
    queryFn: () => searchNotes(nbRef, verzoegert),
    enabled: verzoegert.length > 0,
  });
  const laedt = suche.isLoading || verzoegert !== frage;

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="notebook-search">
      <div className="flex items-center gap-2 border-b border-edge p-2">
        <span className="min-w-0 flex-1 truncate text-sm font-semibold text-content">
          {t('notebook.searchResults', { q: frage })}
        </span>
        <button
          type="button"
          className="shrink-0 rounded px-2 py-1 text-xs text-content-muted hover:bg-surface-muted"
          onClick={onClose}
        >
          {t('notebook.backToPages')}
        </button>
      </div>
      <ul className="min-h-0 flex-1 overflow-y-auto p-1 text-sm">
        {laedt && <li className="p-2 text-content-muted">…</li>}
        {!laedt && (suche.data ?? []).length === 0 && (
          <li className="p-2 text-content-muted">{t('notebook.noHits')}</li>
        )}
        {!laedt &&
          (suche.data ?? []).map((h) => (
            <li key={h.id}>
              <button
                type="button"
                className="w-full rounded px-2 py-1.5 text-left hover:bg-surface-muted"
                onClick={() => onOpen(h.id)}
              >
                <span className="block truncate font-medium text-content">{h.title}</span>
                <span className="block truncate text-xs text-content-muted">
                  {h.folder ?? t('notebook.topLevel')}
                </span>
                {h.snippet && (
                  <span className="mt-0.5 line-clamp-2 block text-xs text-content-muted">
                    {markiert(h.snippet, frage)}
                  </span>
                )}
              </button>
            </li>
          ))}
      </ul>
    </div>
  );
}

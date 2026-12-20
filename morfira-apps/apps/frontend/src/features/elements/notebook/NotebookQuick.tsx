import { useTranslation } from 'react-i18next';
import type { NotebookEntry } from './notebook-model.js';
import type { NotebookQuickView, QuickList } from './notebook-personal.js';
import { zeile } from './NotebookSectionList.js';

/**
 * Quick access of the notebook: favorites and “Zuletzt
 * geöffnet” (recently opened) above the sections — each list can be shown and hidden (notebook menu) and collapsed
 * (header row) — and the same lists below the empty search field, so that the quick access stays
 * even when the blocks are off.
 */

type Listen = Record<QuickList, NotebookEntry[]>;

const KOPF: Record<QuickList, { zeichen: string; key: 'notebook.favorites' | 'notebook.recent' }> =
  {
    favorites: { zeichen: '★ ', key: 'notebook.favorites' },
    recent: { zeichen: '', key: 'notebook.recent' },
  };

export function QuickLists(p: {
  lists: Listen;
  view: NotebookQuickView;
  openId: string | null;
  onOpen: (id: string) => void;
  onToggle: (art: QuickList) => void;
}) {
  const { t } = useTranslation();
  return (
    <>
      {(['favorites', 'recent'] as const).map((art) => {
        const seiten = p.lists[art];
        if (!p.view[art].show || seiten.length === 0) return null;
        const offen = p.view[art].open;
        return (
          <div key={art} className="mb-1 border-b border-edge pb-1" data-testid={`notebook-${art}`}>
            <button
              type="button"
              aria-expanded={offen}
              data-testid={`notebook-${art}-toggle`}
              onClick={() => p.onToggle(art)}
              className="flex w-full items-center gap-1 rounded px-1 pt-1 text-left text-xs font-semibold uppercase tracking-wide text-content-muted hover:text-content"
            >
              <span aria-hidden="true" className="w-3 shrink-0 text-center">
                {offen ? '▾' : '▸'}
              </span>
              <span className="min-w-0 flex-1 truncate">
                {KOPF[art].zeichen}
                {t(KOPF[art].key)}
              </span>
              {!offen && <span className="font-normal normal-case">{seiten.length}</span>}
            </button>
            {offen &&
              seiten.map((e) => (
                <button
                  key={e.id}
                  type="button"
                  className={zeile(e.id === p.openId)}
                  title={e.folder ?? t('notebook.topLevel')}
                  onClick={() => p.onOpen(e.id)}
                >
                  <span className="flex-1 truncate">{e.title}</span>
                </button>
              ))}
          </div>
        );
      })}
    </>
  );
}

/**
 * Below the empty search field (L2): the favorites and the recently opened pages, until you type.
 * `onMouseDown` prevents the field from losing focus before the click and the list from closing.
 */
export function QuickSuggest(p: { lists: Listen; onOpen: (id: string) => void }) {
  const { t } = useTranslation();
  const gruppen = (['favorites', 'recent'] as const).filter((art) => p.lists[art].length > 0);
  if (gruppen.length === 0) return null;
  return (
    <div
      className="absolute inset-x-2 top-full z-20 mt-1 max-h-80 overflow-y-auto rounded border border-edge bg-surface py-1 shadow-lg"
      data-testid="notebook-search-quick"
      onMouseDown={(e) => e.preventDefault()}
    >
      {gruppen.map((art) => (
        <div key={art}>
          <div className="px-3 pt-1 text-xs font-semibold uppercase tracking-wide text-content-muted">
            {KOPF[art].zeichen}
            {t(KOPF[art].key)}
          </div>
          {p.lists[art].map((e) => (
            <button
              key={e.id}
              type="button"
              className="block w-full truncate px-3 py-1 text-left text-sm hover:bg-surface-muted focus:bg-surface-muted focus:outline-none"
              title={e.folder ?? t('notebook.topLevel')}
              onClick={() => p.onOpen(e.id)}
            >
              {e.title}
            </button>
          ))}
        </div>
      ))}
    </div>
  );
}

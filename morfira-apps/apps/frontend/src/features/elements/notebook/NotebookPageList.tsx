import type { DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { NotebookEntry } from './notebook-model.js';
import {
  ablageRahmen,
  blockOf,
  dropZone,
  hasSubpages,
  indentBlock,
  placeBlock,
  sameOrder,
  visiblePages,
  type Ablage,
  type Gezogen,
  type Ordnung,
  type Wo,
} from './notebook-tree.js';
import { AblageMarke, Klappe, zeile } from './NotebookSectionList.js';
import { useKontextAusloeser, zeilenMenue } from './NotebookContextMenu.js';
import { NotizZeichen } from './notebook-style.js';
import { useFormatLocale } from '../../../lib/format-locale.js';

interface Props {
  /** All pages of the section in their order — also the collapsed ones. */
  pages: readonly NotebookEntry[];
  openId: string | null;
  loading: boolean;
  /** Selection of several pages (ADR 0504); `null` = off. */
  selection: ReadonlySet<string> | null;
  onToggleSelect: (id: string) => void;
  onOpen: (id: string) => void;
  /** Ordering allowed: dragging, Tab and Shift+Tab. */
  canOrder: boolean;
  collapsed: ReadonlySet<string>;
  onCollapse: (id: string, zu: boolean) => void;
  gezogen: Gezogen | null;
  ziel: Ablage | null;
  onZiel: (a: Ablage | null) => void;
  onDragStart: (art: 'page', id: string) => (e: DragEvent) => void;
  onDragEnd: () => void;
  /** New order of the section — reordering, indenting and outdenting. */
  onOrder: (items: Ordnung) => void;
  /** Context menu of a page (ADR 0529). */
  onMenu?: (id: string, at: { x: number; y: number }) => void;
  /** The address of a page — middle click and Ctrl+click open it in a new tab (E4). */
  hrefOf?: (id: string) => string;
}

/**
 * The pages of a section (ADR 0524): subpages collapsible, Tab and Shift+Tab indent and outdent the
 * page together with its subpages, dragging by thirds — top before, middle as a subpage,
 * bottom after. What happens to a page happens to its block.
 */
export default function NotebookPageList(p: Props) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const sichtbar = visiblePages(p.pages, p.collapsed);
  // 🔒 says something only if the list mixes private and shared pages (L7) — otherwise it stood on
  // every row and was noise.
  const gemischt =
    p.pages.some((s) => s.visibility === 'private') &&
    p.pages.some((s) => s.visibility !== 'private');
  // Single line (L7): the date as a hint on hover, not as a second line. It is the state
  // in Core (“gespeichert am” — saved on), not the `updated` from the head of the note (E5).
  const gespeichert = (s: NotebookEntry) =>
    s.updatedAt
      ? `${s.title} — ${t('notebook.savedAt', { date: new Date(s.updatedAt).toLocaleDateString(locale) })}`
      : s.title;
  const block = p.gezogen?.art === 'page' ? blockOf(p.pages, p.gezogen.id) : [];
  const ausloeser = useKontextAusloeser();
  // New tab as with a link (E4): middle click, Ctrl/Cmd click. Shift stays free.
  const imNeuenTab = (id: string) => {
    const href = p.hrefOf?.(id);
    if (href) window.open(href, '_blank', 'noopener');
  };

  const ordnung = (ziel: { id: string; wo: Wo } | null) =>
    block.length > 0 ? placeBlock(p.pages, block, ziel) : null;
  // The position comes from the mouse on dropping, not from the state: if the drop follows the last
  // `dragover` before the redraw, the previous position would still stand there (seen so in the walkthrough).
  const stelle = (e: DragEvent<HTMLElement>): Wo => {
    const r = e.currentTarget.getBoundingClientRect();
    return dropZone(e.clientY - r.top, r.height);
  };
  const ueber = (id: string) => (e: DragEvent<HTMLElement>) => {
    const wo = stelle(e);
    if (!ordnung({ id, wo })) return;
    e.preventDefault();
    p.onZiel({ art: 'page', id, wo });
  };
  const verlassen = (e: DragEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) p.onZiel(null);
  };
  const ablegen = (e: DragEvent, ziel: { id: string; wo: Wo } | null) => {
    e.preventDefault();
    const neu = ordnung(ziel);
    p.onDragEnd();
    if (!neu || sameOrder(neu, p.pages)) return;
    // Into a collapsed page: expand, otherwise what was just dropped would disappear.
    if (ziel?.wo === 'inside') p.onCollapse(ziel.id, false);
    p.onOrder(neu);
  };

  return (
    <ul className="min-h-0 flex-1 overflow-y-auto p-1" data-testid="notebook-pages">
      {p.loading && <li className="p-2 text-sm text-content-muted">…</li>}
      {!p.loading && p.pages.length === 0 && (
        <li className="p-2 text-sm text-content-muted">{t('notebook.noPages')}</li>
      )}
      {sichtbar.map((s) => {
        const index = p.pages.indexOf(s);
        const kinder = hasSubpages(p.pages, index);
        const offen = !p.collapsed.has(s.id);
        const unter = kinder ? blockOf(p.pages, s.id).length - 1 : 0;
        const m = p.onMenu ? ausloeser((at) => p.onMenu?.(s.id, at)) : null;
        return (
          <li
            key={s.id}
            className={`flex items-center ${ablageRahmen(p.ziel, 'page', s.id)}`}
            style={{ paddingLeft: `${(s.indent ?? 0) * 1.1}rem` }}
            onDragOver={ueber(s.id)}
            onDragLeave={verlassen}
            onDrop={(e) => ablegen(e, { id: s.id, wo: stelle(e) })}
          >
            {kinder ? (
              <Klappe offen={offen} name={s.title} onToggle={() => p.onCollapse(s.id, offen)} />
            ) : (
              <span className="w-4 shrink-0" aria-hidden="true" />
            )}
            <button
              type="button"
              className={`min-w-0 ${zeile(s.id === p.openId)}`}
              {...zeilenMenue(m)}
              onClick={(e) => {
                if (p.selection) return p.onToggleSelect(s.id);
                if ((e.ctrlKey || e.metaKey) && p.hrefOf) return imNeuenTab(s.id);
                p.onOpen(s.id);
              }}
              onAuxClick={(e) => {
                if (e.button !== 1 || p.selection || !p.hrefOf) return;
                e.preventDefault();
                imNeuenTab(s.id);
              }}
              onKeyDown={(e) => {
                if (m?.taste(e)) return;
                if (kinder && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
                  e.preventDefault();
                  p.onCollapse(s.id, e.key === 'ArrowLeft');
                  return;
                }
                if (!p.canOrder || p.selection || e.key !== 'Tab') return;
                if (e.altKey || e.ctrlKey || e.metaKey) return;
                // If it does not work (first page, already at the top, too deep), focus moves on as usual.
                const neu = indentBlock(p.pages, s.id, e.shiftKey ? -1 : 1);
                if (!neu) return;
                e.preventDefault();
                p.onOrder(neu);
              }}
              aria-current={s.id === p.openId ? 'page' : undefined}
              {...(p.selection
                ? { role: 'checkbox', 'aria-checked': p.selection.has(s.id) }
                : kinder
                  ? { 'aria-expanded': offen }
                  : {})}
              draggable={p.canOrder && !p.selection}
              onDragStart={p.onDragStart('page', s.id)}
              onDragEnd={p.onDragEnd}
              data-page={s.title}
            >
              {p.selection && (
                <span aria-hidden="true" className="shrink-0">
                  {p.selection.has(s.id) ? '☑' : '☐'}
                </span>
              )}
              <NotizZeichen icon={s.icon} />
              <span className="min-w-0 flex-1 truncate" title={gespeichert(s)}>
                {s.title}
              </span>
              {kinder && !offen && (
                <span
                  className="shrink-0 text-xs text-content-muted"
                  title={t('notebook.subpages', { count: unter })}
                >
                  +{unter}
                </span>
              )}
              {gemischt && s.visibility === 'private' && (
                <span aria-label={t('noteEditor.private')}>🔒</span>
              )}
            </button>
            <AblageMarke ziel={p.ziel} art="page" id={s.id} name={s.title} unterseite />
          </li>
        );
      })}
      {block.length > 0 && (
        <li
          className={`h-8 rounded ${ablageRahmen(p.ziel, 'end', '')}`}
          data-testid="notebook-drop-end"
          onDragOver={(e) => {
            if (!ordnung(null)) return;
            e.preventDefault();
            p.onZiel({ art: 'end', id: '', wo: 'before' });
          }}
          onDragLeave={verlassen}
          onDrop={(e) => ablegen(e, null)}
        >
          <AblageMarke ziel={p.ziel} art="end" id="" name="" />
        </li>
      )}
    </ul>
  );
}

import type { DragEvent } from 'react';
import { useTranslation } from 'react-i18next';
import type { Section } from './notebook-model.js';
import {
  ablageRahmen,
  dropZone,
  hasSubsections,
  sectionDrop,
  trifft,
  visibleSections,
  type Ablage,
  type Gezogen,
  type Wo,
} from './notebook-tree.js';
import { useKontextAusloeser, zeilenMenue } from './NotebookContextMenu.js';
import { NotizZeichen } from './notebook-style.js';

/** A row of the lists in the notebook — sections, pages, favorites. */
export const zeile = (aktiv: boolean) =>
  `flex w-full items-center gap-2 rounded px-2 py-1.5 text-left text-sm ${
    aktiv ? 'bg-surface-muted font-medium text-content' : 'text-content hover:bg-surface-muted'
  }`;

/**
 * Where it would be dropped (E5, ADR 0529): an insertion line before or after and a small label with
 * the target — „vor „Kunden““ (before “Kunden”), „in „Kunden““ (into “Kunden”). Neither catches the mouse, so that dragging continues.
 */
export function AblageMarke({
  ziel,
  art,
  id,
  name,
  unterseite = false,
}: {
  ziel: Ablage | null;
  art: Ablage['art'];
  id: string;
  name: string;
  /** Into means “as a subpage” for pages. */
  unterseite?: boolean;
}) {
  const { t } = useTranslation();
  if (!trifft(ziel, art, id)) return null;
  const text =
    art === 'end'
      ? t('notebook.dropEnd')
      : ziel.wo === 'before'
        ? t('notebook.dropBefore', { name })
        : ziel.wo === 'after'
          ? t('notebook.dropAfter', { name })
          : t(unterseite ? 'notebook.dropInsidePage' : 'notebook.dropInside', { name });
  return (
    <>
      {ziel.wo !== 'inside' && (
        <span
          aria-hidden="true"
          data-testid="notebook-drop-line"
          className={`pointer-events-none absolute inset-x-1 z-10 h-0.5 rounded bg-accent ${
            ziel.wo === 'before' ? '-top-px' : '-bottom-px'
          }`}
        >
          <span className="absolute -left-1 -top-[3px] h-2 w-2 rounded-full bg-accent" />
        </span>
      )}
      <span
        data-testid="notebook-drop-hint"
        className="pointer-events-none absolute right-1 top-1/2 z-10 max-w-[70%] -translate-y-1/2 truncate rounded bg-accent px-1.5 py-0.5 text-[11px] text-accent-contrast shadow"
      >
        {text}
      </span>
    </>
  );
}

/** The arrow for expanding and collapsing — as wide as its placeholder, so that nothing jumps. */
export function Klappe({
  offen,
  name,
  onToggle,
}: {
  offen: boolean;
  name: string;
  onToggle: () => void;
}) {
  const { t } = useTranslation();
  return (
    <button
      type="button"
      className="w-4 shrink-0 rounded text-xs text-content-muted hover:bg-surface-muted"
      aria-expanded={offen}
      aria-label={t(offen ? 'notebook.collapse' : 'notebook.expand', { name })}
      title={t(offen ? 'notebook.collapse' : 'notebook.expand', { name })}
      onClick={onToggle}
      tabIndex={-1}
    >
      {offen ? '▾' : '▸'}
    </button>
  );
}

interface Props {
  /**
   * Are there pages on the top level? Without them “Oberste Ebene” (top level) stands there only while it is chosen
   * or something is being dragged — it remains a drop target.
   */
  topLevelPages?: boolean;
  sections: readonly Section[];
  current: string | null;
  collapsed: ReadonlySet<string>;
  onCollapse: (path: string, zu: boolean) => void;
  onSelect: (path: string | null) => void;
  /** Sections may be dragged (not at the place of work, only with write permission). */
  canDrag: boolean;
  gezogen: Gezogen | null;
  ziel: Ablage | null;
  onZiel: (a: Ablage | null) => void;
  onDragStart: (art: 'section', id: string) => (e: DragEvent) => void;
  onDragEnd: () => void;
  /** A page (with its subpages) into this section; `null` = top level. */
  onDropPage: (pageId: string, path: string | null) => void;
  /** A section before, after or into (ADR 0524). */
  onDropSection: (from: string, onto: string, wo: Wo) => void;
  /** Context menu of a section (ADR 0529); `null` = top level. */
  onMenu?: (path: string | null, at: { x: number; y: number }) => void;
}

/**
 * The section tree (ADR 0524): collapsible, and dragging by thirds — top before, middle into,
 * bottom after. A page on a section moves there, with its subpages.
 */
export default function NotebookSectionList(p: Props) {
  const { t } = useTranslation();
  const sichtbar = visibleSections(p.sections, p.collapsed);
  const ausloeser = useKontextAusloeser();
  const menue = (path: string | null) =>
    p.onMenu ? ausloeser((at) => p.onMenu?.(path, at)) : null;

  // The position comes from the mouse on dropping, not from the state of the last `dragover` — it
  // may not have been drawn yet on dropping. The top level has no siblings: there a section
  // can only go into it.
  const stelle = (e: DragEvent<HTMLElement>, path: string): Wo => {
    if (path === '') return 'inside';
    const r = e.currentTarget.getBoundingClientRect();
    return dropZone(e.clientY - r.top, r.height);
  };
  const ueber = (path: string) => (e: DragEvent<HTMLElement>) => {
    const g = p.gezogen;
    if (!g) return;
    if (g.art === 'page') {
      e.preventDefault();
      p.onZiel({ art: 'section', id: path, wo: 'inside' });
      return;
    }
    const wo = stelle(e, path);
    if (!sectionDrop(p.sections, g.id, path, wo)) return;
    e.preventDefault();
    p.onZiel({ art: 'section', id: path, wo });
  };
  const verlassen = (e: DragEvent<HTMLElement>) => {
    if (!e.currentTarget.contains(e.relatedTarget as Node | null)) p.onZiel(null);
  };
  const ablegen = (path: string) => (e: DragEvent<HTMLElement>) => {
    e.preventDefault();
    const g = p.gezogen;
    const wo = stelle(e, path);
    p.onDragEnd();
    if (!g) return;
    if (g.art === 'page') p.onDropPage(g.id, path || null);
    else p.onDropSection(g.id, path, wo);
  };

  return (
    <>
      {(p.topLevelPages !== false ||
        p.current === null ||
        p.gezogen !== null ||
        p.sections.length === 0) && (
        <div className={ablageRahmen(p.ziel, 'section', '')}>
          <button
            type="button"
            className={zeile(p.current === null)}
            onClick={() => p.onSelect(null)}
            onDragOver={ueber('')}
            onDragLeave={verlassen}
            onDrop={ablegen('')}
            {...zeilenMenue(menue(null))}
          >
            <span className="flex-1 truncate">{t('notebook.topLevel')}</span>
          </button>
          <AblageMarke ziel={p.ziel} art="section" id="" name={t('notebook.topLevel')} />
        </div>
      )}
      {sichtbar.map((s) => {
        const kinder = hasSubsections(p.sections, s.path);
        const offen = !p.collapsed.has(s.path);
        const m = menue(s.path);
        return (
          <div
            key={s.path}
            className={`flex items-center ${ablageRahmen(p.ziel, 'section', s.path)}`}
            style={{ paddingLeft: `${s.depth * 0.9}rem` }}
            onDragOver={ueber(s.path)}
            onDragLeave={verlassen}
            onDrop={ablegen(s.path)}
          >
            {kinder ? (
              <Klappe offen={offen} name={s.name} onToggle={() => p.onCollapse(s.path, offen)} />
            ) : (
              <span className="w-4 shrink-0" aria-hidden="true" />
            )}
            <button
              type="button"
              className={`min-w-0 ${zeile(p.current === s.path)}`}
              onClick={() => p.onSelect(s.path)}
              {...zeilenMenue(m)}
              onKeyDown={(e) => {
                if (m?.taste(e)) return;
                if (kinder && (e.key === 'ArrowRight' || e.key === 'ArrowLeft')) {
                  e.preventDefault();
                  p.onCollapse(s.path, e.key === 'ArrowLeft');
                }
              }}
              title={s.path}
              data-section={s.path}
              {...(kinder ? { 'aria-expanded': offen } : {})}
              draggable={p.canDrag}
              onDragStart={p.onDragStart('section', s.path)}
              onDragEnd={p.onDragEnd}
            >
              <NotizZeichen icon={s.icon} color={s.color} />
              <span className="flex-1 truncate">{s.name}</span>
              {s.count > 0 && <span className="text-xs text-content-muted">{s.count}</span>}
            </button>
            <AblageMarke ziel={p.ziel} art="section" id={s.path} name={s.name} />
          </div>
        );
      })}
    </>
  );
}

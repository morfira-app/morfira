import { useEffect, useMemo, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { BookOpen, LayoutGrid, FileText, Zap, GitBranch, Search, Settings } from 'lucide-react';

import { api } from '../../lib/api-client.js';
import { useHelpSearch, type HelpCategory } from '../help/use-help-doc.js';
import { verwaltungsEintrag } from '../verwaltung/register.js';
import {
  BETRIEB_GRUPPEN,
  BETRIEB_REITER_TITEL,
  istBetriebsReiter,
} from '../admin/betrieb-gliederung.js';
import { KI_MODELLE_REITER_TITEL } from '../admin/ki-modelle-gliederung.js';
import { useIstAdmin } from '../../stores/ansicht-store.js';

type HitKind = 'app' | 'page' | 'action' | 'workflow' | 'nav' | 'help';

interface QuickSearchHit {
  kind: 'app' | 'page' | 'action' | 'workflow';
  title: string;
  context?: string;
  href: string;
  /** Entry of the Administration in which the page lives as a tab (Core administration, ADR 0452). */
  bereich?: string;
}

/** An entry of the hit list — brought into one form from all three sources. */
export interface PaletteEntry {
  kind: HitKind;
  title: string;
  context?: string;
  /** Navigation target; for help hits, `help` is set instead. */
  href?: string;
  help?: { category: HelpCategory; typeKey: string };
}

/** Fixed targets that need no search — they should still be reachable via the palette. */
const NAV_TARGETS: { key: string; href: string }[] = [
  { key: 'help', href: '/help' },
  { key: 'templates', href: '/templates' },
  { key: 'setup', href: '/setup' },
  { key: 'apps', href: '/admin-global/apps' },
];

/**
 * The tabs of “Verwaltung › Betrieb” (Administration › Operations) as targets (ADR 0461) — from the
 * list next to the bundle (`betrieb-gliederung.ts`), not copied; only for instance admins who may
 * open them. The setup has its own target (`/setup`, above). The first step of the command
 * palette — the other bundles follow with their lists.
 */
const BETRIEB_ZIELE: { reiter: string; titelKey: string; gruppeKey: string }[] =
  BETRIEB_GRUPPEN.flatMap((g) =>
    g.reiter
      .filter((r) => istBetriebsReiter(r) && r !== 'setup')
      .map((r) => ({
        reiter: r,
        titelKey: BETRIEB_REITER_TITEL[r as keyof typeof BETRIEB_REITER_TITEL],
        gruppeKey: g.titelKey,
      }))
  );

/**
 * The tabs of the apps in “KI & Wissen › KI-Modelle” (AI & Knowledge › AI models) (ADR 0462) —
 * connections and prices. The pages of the bundle there (models in Core, assistants, playground) are
 * found by the search on the server via their title (`quick-search.ts`, place from the outline).
 */
const KI_MODELLE_ZIELE = Object.entries(KI_MODELLE_REITER_TITEL).map(([reiter, titelKey]) => ({
  reiter,
  titelKey,
}));

const ICONS: Record<HitKind, typeof LayoutGrid> = {
  app: LayoutGrid,
  page: FileText,
  action: Zap,
  workflow: GitBranch,
  nav: Settings,
  help: BookOpen,
};

/** Does `haystack` contain all characters of `needle` in order? (the same rule as in the backend) */
export function fuzzyMatch(haystack: string, needle: string): boolean {
  const h = haystack.toLowerCase();
  const n = needle.toLowerCase();
  if (!n) return true;
  if (h.includes(n)) return true;
  let i = 0;
  for (const ch of h) {
    if (ch === n[i]) i++;
    if (i === n.length) return true;
  }
  return false;
}

/**
 * Command and search palette (⌘K / Ctrl+K).
 *
 * With dozens of admin pages, any number of apps and pages, and 59 building-block helps, navigation
 * was pure click work — there was no way to jump directly to a known target.
 *
 * Three sources, deliberately kept **separate** instead of mixed into one ranking: targets of the
 * interface (fixed), objects of the instance (`/api/search`, RBAC-scoped) and the building-block
 * help (`/api/help/search`, German full-text search with snippets). Two different notions of
 * relevance in one pot would yield an order nobody can predict.
 *
 * Without a third-party library: Tailwind-only is a project rule, and a palette is an input field
 * with a list — a dependency with its own license review is not worth it for that.
 */
export default function CommandPalette({ open, onClose }: { open: boolean; onClose: () => void }) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const istAdmin = useIstAdmin();
  const [query, setQuery] = useState('');
  const [active, setActive] = useState(0);
  const inputRef = useRef<HTMLInputElement>(null);
  const listRef = useRef<HTMLUListElement>(null);

  const { data: objects = [] } = useQuery({
    queryKey: ['quick-search', query],
    queryFn: () =>
      api.get<{ data: QuickSearchHit[] }>(`/api/search?q=${encodeURIComponent(query.trim())}`),
    select: (r) => r.data,
    enabled: open && query.trim().length >= 2,
    staleTime: 15_000,
  });

  const { data: helpHits = [] } = useHelpSearch(open ? query : '');

  const entries = useMemo<PaletteEntry[]>(() => {
    const q = query.trim();
    const nav: PaletteEntry[] = NAV_TARGETS.filter((n) =>
      fuzzyMatch(t(`palette.nav.${n.key}`), q)
    ).map((n): PaletteEntry => ({ kind: 'nav', title: t(`palette.nav.${n.key}`), href: n.href }));
    // Only from two characters, like the search itself — empty, eight tabs would otherwise stand
    // before the fixed targets.
    if (istAdmin && q.length >= 2) {
      const betrieb = `${t('verwaltung.titel')} › ${t('nav.groupOperations')}`;
      for (const z of BETRIEB_ZIELE) {
        const titel = t(z.titelKey);
        if (!fuzzyMatch(titel, q)) continue;
        nav.push({
          kind: 'nav',
          title: titel,
          context: `${betrieb} › ${t(z.gruppeKey)}`,
          href: `/admin-global/operations?tab=${encodeURIComponent(z.reiter)}`,
        });
      }
      const kiModelle = `${t('verwaltung.titel')} › ${t('verwaltung.ki.ai-models.titel')}`;
      for (const z of KI_MODELLE_ZIELE) {
        const titel = t(z.titelKey);
        if (!fuzzyMatch(titel, q)) continue;
        nav.push({
          kind: 'nav',
          title: titel,
          context: kiModelle,
          href: `/admin-global/ai-models?tab=${encodeURIComponent(z.reiter)}`,
        });
      }
    }

    const objs: PaletteEntry[] = objects.map((o) => {
      // A page of the Core administration names its place in the Administration instead of an app
      // (ADR 0452).
      const eintrag = o.bereich ? verwaltungsEintrag(o.bereich) : undefined;
      const context = eintrag ? `${t('verwaltung.titel')} › ${t(eintrag.titelKey)}` : o.context;
      return {
        kind: o.kind,
        title: o.title,
        ...(context ? { context } : {}),
        href: o.href,
      };
    });

    const help: PaletteEntry[] = helpHits.slice(0, 6).map((h) => ({
      kind: 'help',
      title: h.title,
      context: t(`helpCenter.category.${h.category}`),
      help: { category: h.category, typeKey: h.type_key },
    }));

    return [...nav, ...objs, ...help];
  }, [query, objects, helpHits, t, istAdmin]);

  // Reset on opening and set the focus; the selection follows the hit list.
  useEffect(() => {
    if (!open) return;
    setQuery('');
    setActive(0);
    inputRef.current?.focus();
  }, [open]);

  useEffect(() => setActive(0), [query]);

  // Keep the active entry in view when stepping through by keyboard.
  useEffect(() => {
    listRef.current?.children[active]?.scrollIntoView({ block: 'nearest' });
  }, [active]);

  if (!open) return null;

  const choose = (entry: PaletteEntry | undefined) => {
    if (!entry) return;
    onClose();
    if (entry.help) {
      // The help dialog hangs on its call site; the palette therefore jumps into the Help center,
      // where the same material is searchable, instead of building up a second dialog host.
      void navigate({ to: '/help' });
      return;
    }
    if (entry.href) void navigate({ to: entry.href });
  };

  const onKeyDown = (e: React.KeyboardEvent) => {
    if (e.key === 'ArrowDown') {
      e.preventDefault();
      setActive((i) => (entries.length === 0 ? 0 : (i + 1) % entries.length));
    } else if (e.key === 'ArrowUp') {
      e.preventDefault();
      setActive((i) => (entries.length === 0 ? 0 : (i - 1 + entries.length) % entries.length));
    } else if (e.key === 'Enter') {
      e.preventDefault();
      choose(entries[active]);
    } else if (e.key === 'Escape') {
      e.preventDefault();
      onClose();
    }
  };

  return createPortal(
    <div
      className="fixed inset-0 z-[120] flex items-start justify-center bg-black/40 p-4 pt-[10vh]"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label={t('palette.title')}
    >
      <div
        className="flex max-h-[70vh] w-full max-w-xl flex-col overflow-hidden rounded-xl bg-white shadow-2xl dark:bg-gray-900"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-center gap-2 border-b border-gray-200 px-3 dark:border-gray-700">
          <Search className="h-4 w-4 shrink-0 text-gray-400" />
          <input
            ref={inputRef}
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            onKeyDown={onKeyDown}
            placeholder={t('palette.placeholder')}
            aria-label={t('palette.placeholder')}
            data-testid="palette-input"
            className="w-full bg-transparent py-3 text-sm text-gray-800 placeholder:text-gray-400 focus:outline-none dark:text-gray-100"
          />
        </div>

        <ul ref={listRef} className="min-h-0 flex-1 overflow-y-auto p-1">
          {entries.length === 0 ? (
            <li className="px-3 py-6 text-center text-xs text-gray-400 dark:text-gray-500">
              {query.trim().length < 2 ? t('palette.hint') : t('help.noResults')}
            </li>
          ) : (
            entries.map((entry, i) => {
              const Icon = ICONS[entry.kind];
              return (
                <li key={`${entry.kind}-${entry.title}-${i}`}>
                  <button
                    onMouseEnter={() => setActive(i)}
                    onClick={() => choose(entry)}
                    className={[
                      'flex w-full items-center gap-2.5 rounded-lg px-3 py-2 text-left',
                      i === active ? 'bg-blue-50 dark:bg-blue-950/40' : '',
                    ].join(' ')}
                  >
                    <Icon className="h-4 w-4 shrink-0 text-gray-400" />
                    <span className="min-w-0 flex-1">
                      <span className="block truncate text-sm text-gray-800 dark:text-gray-100">
                        {entry.title}
                      </span>
                      {entry.context && (
                        <span className="block truncate text-[11px] text-gray-400 dark:text-gray-500">
                          {entry.context}
                        </span>
                      )}
                    </span>
                    <span className="shrink-0 text-[10px] uppercase tracking-wide text-gray-400">
                      {t(`palette.kind.${entry.kind}`)}
                    </span>
                  </button>
                </li>
              );
            })
          )}
        </ul>
      </div>
    </div>,
    document.body
  );
}

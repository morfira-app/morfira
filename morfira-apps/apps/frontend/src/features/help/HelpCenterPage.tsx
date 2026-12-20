import { useMemo, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { BookOpen, ChevronDown, ChevronRight, FileText, Search } from 'lucide-react';

import { api } from '../../lib/api-client.js';
import { useIstAdmin } from '../../stores/ansicht-store.js';
import type { Application } from '@morfira/types';

import HelpDialog from './HelpDialog.js';
import HelpLanguageBadge from './HelpLanguageBadge.js';
import {
  useHelpIndex,
  useHelpSearch,
  usePageHelp,
  type HelpCategory,
  type HelpIndexEntry,
} from './use-help-doc.js';
import HelpMarkdown from './help-markdown.js';
import { appAnzeigeName } from '../shared/app-name.js';

/**
 * Help center — the catalog of all building-block help as a **page of its own**.
 *
 * The knowledge was fully there (ADR 0060: per building block overview, limits, options table,
 * valid examples) — but reachable only via the "?" button in the properties panel of a builder.
 * Whoever wanted to know *which* building blocks exist at all had to click them one by one; the
 * existing full-text search was buried in the same dialog. This page turns that around: first the
 * overview, then the building block.
 * Deliberately no second renderer — a hit opens the same `HelpDialog` as in the builder.

/** Order in the catalog: from "what the user sees" to "what runs in the background". */
export const CATEGORY_ORDER: HelpCategory[] = [
  // Guides first — whoever builds should find the "how" before the building-block reference (ADR 0088).
  'design',
  // Industry guides right after: first "what the industry means", then the building block (ADR 0398).
  'branche',
  // Setup guides (ADR 0426): connecting agents, among others.
  'anleitung',
  'element',
  'action_step',
  'workflow_step',
  'report_block',
];

/**
 * Group the index by category. Help entries **without content** stay out: a catalog entry that
 * shows an empty page on click is worse than no entry — the index also contains placeholder rows
 * for types whose help is not written yet.
 * Pure + exported so that the rule is testable (`help-center-grouping.test.ts`).
 */
export function groupHelpIndex(entries: HelpIndexEntry[]): Map<HelpCategory, HelpIndexEntry[]> {
  const map = new Map<HelpCategory, HelpIndexEntry[]>();
  for (const entry of entries) {
    if (!entry.has_content) continue;
    const list = map.get(entry.category) ?? [];
    list.push(entry);
    map.set(entry.category, list);
  }
  return map;
}

/**
 * Up to this many pages, an app's help is also shown expanded for admins (ADR 0198). The Core
 * console with 32 pages stays closed — there the list pushed the catalog below the fold —, the
 * Knowledge app with eleven is open: there one looks for the page, not the building block.
 */
export const APP_HELP_OPEN_MAX = 12;

/** Whether the section "Hilfe dieser App" (help of this app) starts expanded (pure). Whoever does not build has only it. */
export function appHelpStartsOpen(isAdmin: boolean, pageCount: number): boolean {
  return !isAdmin || pageCount <= APP_HELP_OPEN_MAX;
}

/**
 * Display title of a building-block help (pure): the generator writes `# Bezeichnung (\`key\`)`
 * as the heading, and it appeared with the backticks in the tile — above the key, which stands
 * below it once more anyway.
 */
export function displayTitle(title: string): string {
  return title.replace(/\s*\(`[^`]+`\)\s*$/, '').trim() || title;
}

export default function HelpCenterPage() {
  const { t } = useTranslation();
  const [query, setQuery] = useState('');
  const [open, setOpen] = useState<{
    category: HelpCategory;
    typeKey: string;
    title: string;
  } | null>(null);

  // The app from the address — the same query the `AppShell` runs anyway (cache hit).
  const params = useParams({ strict: false }) as { appSlug?: string };
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
    enabled: Boolean(params.appSlug),
  });
  const app = apps?.find((a) => a.slug === params.appSlug);
  const { data: seitenHilfen } = usePageHelp(app?.id);
  const [offeneSeite, setOffeneSeite] = useState<string | null>(null);
  const isAdmin = useIstAdmin();
  const seitenZahl = seitenHilfen?.length ?? 0;
  // `null` = not touched yet ⇒ the default (ADR 0198); a click fixes the state.
  const [appHilfeGewaehlt, setAppHilfeOffen] = useState<boolean | null>(null);
  const appHilfeOffen = appHilfeGewaehlt ?? appHelpStartsOpen(isAdmin, seitenZahl);
  // Whoever does not build does not need the building-block catalog: a user of the Knowledge app
  // saw 159 builder building blocks and above them, collapsed, the eleven pages they were after.
  // While the page help is still loading, the app view already applies in the app context —
  // otherwise the catalog flashed up for a moment. If the app has none, it stays with the catalog as before.
  const nurAppHilfe =
    !isAdmin && Boolean(params.appSlug) && (seitenHilfen === undefined || seitenZahl > 0);

  const { data: index, isLoading } = useHelpIndex();
  const { data: hits, isFetching: searching } = useHelpSearch(query);

  // From 2 characters the page switches from the catalog to the hit list (the same threshold as the
  // search hook — below it, it does not even query).
  const isSearchMode = query.trim().length >= 2;

  const grouped = useMemo(() => groupHelpIndex(index ?? []), [index]);

  const total = useMemo(
    () => [...grouped.values()].reduce((sum, list) => sum + list.length, 0),
    [grouped]
  );

  return (
    <div className="mx-auto max-w-5xl space-y-6">
      <header className="space-y-2">
        <h1 className="flex items-center gap-2 text-xl font-semibold text-gray-800 dark:text-gray-100">
          <BookOpen className="h-5 w-5 text-blue-600 dark:text-blue-400" />
          {nurAppHilfe
            ? t('helpCenter.appTitle', { app: app ? appAnzeigeName(app, t) : '' })
            : t('helpCenter.title')}
        </h1>
        <p className="text-sm text-gray-500 dark:text-gray-400">
          {nurAppHilfe ? t('helpCenter.appIntro') : t('helpCenter.intro', { count: total })}
        </p>
      </header>

      {!nurAppHilfe && (
        <div className="relative">
          <Search className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-gray-400" />
          <input
            type="search"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder={t('helpCenter.searchPlaceholder')}
            aria-label={t('helpCenter.searchPlaceholder')}
            className="w-full rounded-lg border border-gray-200 py-2 pl-9 pr-3 text-sm focus:outline-none focus:ring-2 focus:ring-blue-400 dark:border-gray-700 dark:bg-gray-800 dark:text-gray-100"
          />
        </div>
      )}

      {isLoading && (
        <p className="text-sm text-gray-400 dark:text-gray-500">{t('common.loading')}</p>
      )}

      {isSearchMode ? (
        <section className="space-y-2">
          <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-400">
            {t('helpCenter.results')}
          </h2>
          {searching && <p className="text-sm text-gray-400 dark:text-gray-500">…</p>}
          {hits && hits.length === 0 && !searching && (
            <p className="text-sm text-gray-400 dark:text-gray-500">{t('help.noResults')}</p>
          )}
          <ul className="space-y-2">
            {hits?.map((hit) => (
              <li key={`${hit.category}/${hit.type_key}`}>
                <button
                  onClick={() =>
                    setOpen({ category: hit.category, typeKey: hit.type_key, title: hit.title })
                  }
                  className="w-full rounded-lg border border-gray-200 p-3 text-left transition-colors hover:border-blue-400 hover:bg-blue-50/50 dark:border-gray-700 dark:hover:border-blue-500 dark:hover:bg-blue-950/20"
                >
                  <span className="flex items-baseline gap-2">
                    <span className="text-sm font-medium text-gray-800 dark:text-gray-100">
                      {displayTitle(hit.title)}
                    </span>
                    <span className="text-[11px] text-gray-400">
                      {t(`helpCenter.category.${hit.category}`)}
                    </span>
                    <HelpLanguageBadge lang={hit.lang} />
                  </span>
                  <span className="mt-1 block text-xs text-gray-500 dark:text-gray-400">
                    {hit.snippet}
                  </span>
                </button>
              </li>
            ))}
          </ul>
        </section>
      ) : (
        <div className="space-y-6">
          {/* The help of THIS app stands on top — open, except for admins in an app with many
              pages (ADR 0198). Without an app in the context the section is omitted entirely. */}
          {seitenHilfen && seitenHilfen.length > 0 ? (
            <section className="space-y-2">
              <h2>
                <button
                  type="button"
                  onClick={() => setAppHilfeOffen(!appHilfeOffen)}
                  aria-expanded={appHilfeOffen}
                  className="flex items-center gap-1 text-xs font-semibold uppercase tracking-wide text-gray-400 hover:text-gray-600 dark:hover:text-gray-200"
                >
                  {appHilfeOffen ? (
                    <ChevronDown className="h-3.5 w-3.5" />
                  ) : (
                    <ChevronRight className="h-3.5 w-3.5" />
                  )}
                  {t('helpCenter.appHelp', { app: app ? appAnzeigeName(app, t) : '' })} (
                  {seitenHilfen.length})
                </button>
              </h2>
              <ul
                hidden={!appHilfeOffen}
                className="divide-y divide-gray-100 dark:divide-gray-800 rounded-lg border border-gray-200 dark:border-gray-700"
              >
                {seitenHilfen.map((seite) => (
                  <li key={seite.slug}>
                    <button
                      type="button"
                      onClick={() => setOffeneSeite(offeneSeite === seite.slug ? null : seite.slug)}
                      className="flex w-full items-center gap-2 px-3 py-2 text-left text-sm hover:bg-gray-50 dark:hover:bg-gray-800/60"
                    >
                      <FileText className="h-4 w-4 shrink-0 text-gray-400" />
                      <span className="font-medium text-gray-700 dark:text-gray-200">
                        {seite.title}
                      </span>
                    </button>
                    {/* Expand instead of a window: a manual is read in one go, and a
                        window per page would mean opening and closing 32 times. */}
                    {offeneSeite === seite.slug && (
                      <div className="border-t border-gray-100 px-4 py-3 dark:border-gray-800">
                        <HelpMarkdown content={seite.help} />
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            </section>
          ) : null}
          {!nurAppHilfe &&
            CATEGORY_ORDER.map((category) => {
              const entries = grouped.get(category);
              if (!entries || entries.length === 0) return null;
              return (
                <section key={category} className="space-y-2">
                  <h2 className="text-xs font-semibold uppercase tracking-wide text-gray-400">
                    {t(`helpCenter.category.${category}`)} ({entries.length})
                  </h2>
                  <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                    {entries.map((entry) => (
                      <li key={entry.type_key}>
                        <button
                          onClick={() =>
                            setOpen({
                              category: entry.category,
                              typeKey: entry.type_key,
                              title: entry.title,
                            })
                          }
                          className="w-full rounded-lg border border-gray-200 px-3 py-2 text-left transition-colors hover:border-blue-400 hover:bg-blue-50/50 dark:border-gray-700 dark:hover:border-blue-500 dark:hover:bg-blue-950/20"
                        >
                          <span className="flex items-center gap-1.5">
                            <span className="block truncate text-sm font-medium text-gray-800 dark:text-gray-100">
                              {displayTitle(entry.title)}
                            </span>
                            <HelpLanguageBadge lang={entry.lang} />
                          </span>
                          <span className="block truncate font-mono text-[11px] text-gray-400">
                            {entry.type_key}
                          </span>
                        </button>
                      </li>
                    ))}
                  </ul>
                </section>
              );
            })}
        </div>
      )}

      {open && (
        <HelpDialog
          category={open.category}
          typeKey={open.typeKey}
          title={displayTitle(open.title)}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}

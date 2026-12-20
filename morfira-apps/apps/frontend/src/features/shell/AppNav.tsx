import { useEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation } from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { Application, AppNavResponse } from '@morfira/types';
import { api } from '../../lib/api-client.js';
import { usePageText } from '../../lib/page-text.js';
import { flattenTree } from '../page-editor/page-tree.js';
import { renderIcon } from '../icons/index.js';
import { appAnzeigeName } from '../shared/app-name.js';
import NavCount from './NavCount.js';
import { AKTIV_EINTRAG, AKTIV_STRICH_ZEILE } from './mobile-nav.js';
import {
  applyChoices,
  badgeCount,
  initialCollapsed,
  isCollapsible,
  openAncestors,
  parentIds,
  toggleCollapsed,
  visibleNodes,
  type CollapseChoices,
} from './nav-collapse.js';

/** One indent step (px) per nesting level for the multi-level menu. */
const NAV_INDENT = 14;
/**
 * Extra indent (px) for entries without a collapse arrow, once the menu has arrows: the arrow
 * pushes the title of its group to the right by this width. Without compensation, a page without
 * subpages would stand to the left of the groups at the same level, and a subpage would hardly be
 * indented.
 */
const CHEVRON_SLOT = 10;

interface Props {
  app: Application;
  currentPageSlug: string | undefined;
  /**
   * `true`: column and background come from the shell (above them sit the system logo and, if any,
   * the app selection). The menu then renders only its content — otherwise there would be two
   * nested columns with a double border.
   */
  embedded?: boolean;
  /**
   * `true`: there is no permanent app selection (mode `none`). Then the menu itself carries the
   * return path — otherwise it would lead only via the system logo, and without a stored logo that
   * would be just the instance name as a link: an exit nobody finds.
   */
  showAllAppsLink?: boolean;
}

/** Remembered collapse decisions of an app's page groups (per browser). */
function readNavChoices(key: string): CollapseChoices {
  try {
    const parsed: unknown = JSON.parse(localStorage.getItem(key) ?? '{}');
    if (!parsed || typeof parsed !== 'object' || Array.isArray(parsed)) return {};
    return Object.fromEntries(
      Object.entries(parsed).filter((e): e is [string, boolean] => typeof e[1] === 'boolean')
    );
  } catch {
    // Blocked storage or a broken entry: then the app's configuration applies — the same as what a
    // user sees on the very first opening.
    return {};
  }
}
function writeNavChoice(key: string, slug: string, collapsed: boolean): void {
  try {
    localStorage.setItem(key, JSON.stringify({ ...readNavChoices(key), [slug]: collapsed }));
  } catch {
    // Without storage the decision holds only until reload.
  }
}

/** Expand arrow of a page group (rotated when collapsed). */
function NavChevron({ open }: { open: boolean }) {
  return (
    <svg
      className={`w-3 h-3 transition-transform ${open ? '' : '-rotate-90'}`}
      viewBox="0 0 20 20"
      fill="currentColor"
      aria-hidden="true"
    >
      <path
        fillRule="evenodd"
        d="M5.23 7.21a.75.75 0 011.06.02L10 11.17l3.71-3.94a.75.75 0 111.08 1.04l-4.25 4.5a.75.75 0 01-1.08 0l-4.25-4.5a.75.75 0 01.02-1.06z"
        clipRule="evenodd"
      />
    </svg>
  );
}

/**
 * The app's menu: its pages, nothing else. Since ADR 0432 the Administration no longer stands below
 * it (two collapsible groups, closed by default) but is a mode of its own of the sidebar
 * (`features/verwaltung/VerwaltungNav.tsx`) — the shell shows either this menu or that one.
 */
export function AppNav({ app, currentPageSlug, embedded = false, showAllAppsLink = false }: Props) {
  const { t, i18n } = useTranslation();
  const text = usePageText();
  const { data, isLoading } = useQuery({
    // The titles come in the reader's language (ADR 0026) — the key carries it, like the page load.
    queryKey: ['app-nav', app.id, i18n.language],
    queryFn: () => api.get<AppNavResponse>(`/api/apps/${app.id}/nav`),
    staleTime: 30_000,
  });

  // Multi-level menu: build the page tree from parentId (DFS order + depth) for indentation.
  // Orphans (parent hidden/missing) and cycles fall back to the top level.
  const navTree = useMemo(
    () =>
      flattenTree(
        (data?.data ?? []).map((p) => ({ ...p, parent_id: p.parentId, sort_order: p.sortOrder }))
      ),
    [data]
  );

  // Collapsible levels (meta.collapseMode on the PARENT page). The initial state comes from the
  // configuration, afterwards what the user clicked last wins — even across reloads (per browser
  // and app) — the builder determines the first impression, not the interaction in the long run.
  const navNodes = useMemo(
    () =>
      navTree.map((p) => ({
        id: p.id,
        slug: p.slug,
        depth: p.depth,
        parentId: p.parent_id,
        collapseMode: p.meta.collapseMode,
      })),
    [navTree]
  );
  const parents = useMemo(() => parentIds(navNodes), [navNodes]);
  const hasChevrons = useMemo(
    () => navNodes.some((n) => isCollapsible(n, parents)),
    [navNodes, parents]
  );
  const hasPageIcons = useMemo(() => navTree.some((p) => !!p.meta.icon), [navTree]);
  const choicesKey = `morfira-nav-collapse-${app.id}`;
  const activeId = navNodes.find((n) => n.slug === currentPageSlug)?.id;
  const [collapsed, setCollapsed] = useState<Set<number>>(() => new Set());
  const [userTouched, setUserTouched] = useState(false);
  // For which page the ancestors were last opened: only a page change opens them again.
  // Otherwise the first click that closes the current page's group would reopen it immediately.
  const revealedFor = useRef<string | undefined>(undefined);

  // Only once the pages are there is the configured initial state settled. A later nav reload must
  // not reset the user's clicks — hence `userTouched`.
  useEffect(() => {
    if (navNodes.length === 0) return;
    if (!userTouched) {
      const configured = applyChoices(
        initialCollapsed(navNodes),
        navNodes,
        readNavChoices(choicesKey)
      );
      setCollapsed(openAncestors(configured, navNodes, activeId));
    } else if (revealedFor.current !== currentPageSlug) {
      setCollapsed((c) => openAncestors(c, navNodes, activeId));
    }
    revealedFor.current = currentPageSlug;
  }, [navNodes, userTouched, choicesKey, activeId, currentPageSlug]);

  const visible = useMemo(() => visibleNodes(navNodes, collapsed), [navNodes, collapsed]);

  // Counter on the page entry (ADR 0192) — queried only if a page names one. The path in the key
  // makes the number catch up on a page change (at most every 30 s) without the menu polling like
  // a dashboard.
  const { pathname } = useLocation();
  const hasNavCounts = useMemo(() => navTree.some((p) => p.meta.navCount), [navTree]);
  const { data: navCounts } = useQuery({
    queryKey: ['app-nav-counts', app.id, pathname],
    queryFn: () => api.get<{ data: Record<number, number> }>(`/api/apps/${app.id}/nav-counts`),
    select: (r) => r.data,
    enabled: hasNavCounts,
    staleTime: 30_000,
    placeholderData: (vorher) => vorher,
    retry: false,
  });
  const visibleIds = useMemo(() => new Set(visible.map((n) => n.id)), [visible]);

  return (
    <div
      className={
        embedded
          ? 'flex min-h-0 flex-1 flex-col'
          : 'w-56 bg-shell-spalte bg-(image:--shell-verlauf) bg-fixed flex flex-col shrink-0'
      }
    >
      {/* The app name is omitted in the embedded case: above it already stands the instance name or
          the app selection, and the same name twice in a row says nothing additional. */}
      {!embedded && (
        <div className="px-4 py-4 border-b border-shell-linie">
          <h2 className="text-shell-titel font-semibold text-sm truncate">
            {appAnzeigeName(app, t)}
          </h2>
        </div>
      )}

      <nav className="flex-1 overflow-y-auto py-2">
        {showAllAppsLink && (
          // `/` alone opens the start app (ADR 0352) — the overview of all apps is `?auswahl`.
          <Link
            to="/"
            search={{ auswahl: true }}
            className="mx-2 my-px flex h-8 items-center gap-2 rounded-md px-4 text-[13.5px] text-shell-leise transition-colors hover:bg-shell-hover hover:text-shell-text-stark"
          >
            <svg
              className="h-3.5 w-3.5 shrink-0"
              viewBox="0 0 20 20"
              fill="currentColor"
              aria-hidden="true"
            >
              <path d="M3 3h6v6H3V3zm8 0h6v6h-6V3zM3 11h6v6H3v-6zm8 0h6v6h-6v-6z" />
            </svg>
            {t('nav.allApps')}
          </Link>
        )}

        {isLoading &&
          Array.from({ length: 4 }).map((_, i) => (
            <div key={i} className="mx-2 my-1 h-7 bg-shell-hover rounded-md animate-pulse" />
          ))}

        {navTree
          .filter((page) => visibleIds.has(page.id))
          .map((page) => {
            const title = text(page.meta.title) || page.slug;
            const isActive = page.slug === currentPageSlug;
            const node = {
              id: page.id,
              depth: page.depth,
              parentId: page.parent_id,
              collapseMode: page.meta.collapseMode,
            };
            const collapsible = isCollapsible(node, parents);
            const isOpen = !collapsed.has(page.id);

            return (
              <div
                key={page.id}
                className={`flex items-center ${isActive ? AKTIV_STRICH_ZEILE : ''}`}
              >
                {/* The arrow is a button of its own NEXT TO the link: expanding/collapsing must not
                    mean leaving the page — and navigating must not mean the branch closes. */}
                {collapsible ? (
                  <button
                    type="button"
                    onClick={() => {
                      const next = toggleCollapsed(collapsed, page.id);
                      setUserTouched(true);
                      setCollapsed(next);
                      writeNavChoice(choicesKey, page.slug, next.has(page.id));
                    }}
                    aria-expanded={isOpen}
                    aria-label={t(isOpen ? 'nav.collapse' : 'nav.expand', { title })}
                    data-testid={`nav-toggle-${page.id}`}
                    className="ml-2 shrink-0 rounded p-1 text-shell-symbol hover:bg-shell-hover hover:text-shell-text-stark"
                    style={{ marginLeft: 8 + page.depth * NAV_INDENT }}
                  >
                    <NavChevron open={isOpen} />
                  </button>
                ) : null}
                <Link
                  to="/$appSlug/$pageSlug"
                  params={{ appSlug: app.slug, pageSlug: page.slug }}
                  // Indent per nesting level; a collapse arrow already carries the indentation.
                  style={
                    collapsible
                      ? undefined
                      : {
                          paddingLeft:
                            16 + page.depth * NAV_INDENT + (hasChevrons ? CHEVRON_SLOT : 0),
                        }
                  }
                  className={[
                    'flex h-8 flex-1 items-center pr-3 my-px rounded-md text-[13.5px] transition-colors min-w-0',
                    collapsible ? 'pl-1.5 mr-2' : 'mx-2',
                    isActive
                      ? AKTIV_EINTRAG
                      : 'text-shell-text hover:bg-shell-hover hover:text-shell-text-stark',
                  ].join(' ')}
                >
                  {/* The page icon chosen in the page builder (`meta.icon`). It was saved and
                      delivered by the server, but never drawn. If any page has one, the others
                      keep the space free — otherwise the titles would be offset. */}
                  {hasPageIcons && (
                    <span
                      aria-hidden="true"
                      className={`mr-2.5 inline-flex w-4 shrink-0 justify-center text-base leading-none ${isActive ? 'text-shell-marke' : 'text-shell-symbol'}`}
                    >
                      {renderIcon(page.meta.icon, 'leading-none')}
                    </span>
                  )}
                  <span className="truncate">{title}</span>
                  <NavCount
                    className="ml-auto"
                    value={navCounts ? badgeCount(node, navNodes, navCounts, collapsed) : undefined}
                    label={t('nav.badgePage', {
                      count: navCounts ? badgeCount(node, navNodes, navCounts, collapsed) : 0,
                    })}
                  />
                </Link>
              </div>
            );
          })}

        {!isLoading && data?.data.length === 0 && (
          <p className="px-4 py-3 text-xs text-shell-hinweis">{t('nav.noPages')}</p>
        )}
      </nav>
    </div>
  );
}

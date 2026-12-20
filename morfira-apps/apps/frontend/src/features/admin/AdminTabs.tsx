import { useEffect, type ComponentType, type ReactNode } from 'react';
import { useNavigate, useParams, useSearch } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';

import VerwaltungRahmen from '../verwaltung/VerwaltungRahmen.js';
import { reiterAlias, reiterZiel } from '../verwaltung/reiter-aliasse.js';

/**
 * Which search parameters travel along when switching **to this tab** (ADR 0461, per-tab
 * rule): `alle` (all; default — the building blocks keep `?app=`), `keine` (none; pages of a built-in part:
 * `?vid=5` from “Agenten” would otherwise open the version dialog of skill 5 in “Agenten-Skills”) or exactly
 * the named ones (`['run']` — “Läufe” takes the opened run along, nothing else).
 */
export type ReiterParameter = 'alle' | 'keine' | readonly string[];

export interface AdminTab {
  key: string;
  label: string;
  Component: ComponentType;
  /**
   * Done checkmark on the tab. For tabs that are worked off once (setup) — they are deliberately
   * placed first and afterward still looked like open work.
   */
  done?: boolean;
  /** Tab rule for the search part (see {@link ReiterParameter}); `alle` if not given. */
  parameter?: ReiterParameter;
  /** Group in the vertical secondary navigation (key from `gruppen` on `AdminTabs`). */
  gruppe?: string;
}

/** A group of the vertical secondary navigation (ADR 0461). */
export interface AdminTabGruppe {
  key: string;
  label: string;
}

/** The active tab as the URL dictates it — unknown or missing ⇒ the first. */
export function activeTabKey(tabs: AdminTab[], wanted: unknown): string {
  const fallback = tabs[0]?.key ?? '';
  if (typeof wanted !== 'string') return fallback;
  return tabs.some((t) => t.key === wanted) ? wanted : fallback;
}

/** The search part after switching to `tab` — according to that tab's rule (pure, ADR 0461). */
export function sucheNachWechsel(
  tab: AdminTab,
  vorher: Record<string, unknown>
): Record<string, unknown> {
  const regel = tab.parameter ?? 'alle';
  if (regel === 'alle') return { ...vorher, tab: tab.key };
  if (regel === 'keine') return { tab: tab.key };
  const mit = regel.filter((k) => k !== 'tab' && vorher[k] !== undefined);
  return { ...Object.fromEntries(mit.map((k) => [k, vorher[k]])), tab: tab.key };
}

/**
 * Generic tab container for the admin administration pages. Groups thematically related “light”
 * admin pages (lists/forms, no full-screen editor) under one nav entry to keep the
 * menu clear. Each tab renders an existing, app-self-resolving
 * admin component (it pulls its `appId` via `useParams` from the still app-embedded route);
 * only the active tab is mounted, so that data queries run only on opening.
 *
 * **The active tab is in the URL** (`?tab=<key>`, ADR 0098): deep link, reload persistence,
 * browser back, and help as well as the admin assistant can point to a specific tab.
 *
 * **An unknown tab** (ADR 0461): if the entry (`bereich`) knows an **alias** for it — the
 * tab moved, was renamed or (like the finished setup) is only there temporarily —,
 * it redirects to its target, with `replace` (browser back leads behind the old address,
 * not into a loop). Without an alias it falls back to the first tab as before — a bookmark
 * should open the page, not fail.
 *
 * Writing uses `replace` (no history spam while clicking through) and `resetScroll: false`
 * (a tab change is not a page change). A search change does not remount the bundle route
 * — proven in spike V1, recorded in `admin-tabs-url.test.tsx`. **Which parameters
 * travel along is decided by the target tab** (`parameter`, ADR 0461 — before, per bar `nurReiter`, ADR 0452):
 * in a mixed entry, tabs with different rules sit side by side.
 *
 * **Above the tab bar sits the frame of the page** (ADR 0432): path and title of the bundle from the
 * administration register. `bereich` is the register key; every bundle page passes it
 * along (guard `verwaltung-modus.test.ts`). Without it — only in tests — only the tab bar remains.
 *
 * **With `gruppen`** (ADR 0461) a **vertical secondary
 * navigation** stands to the left of the content instead of the tab row, with the tabs under group headings — from about six
 * sub-items a row wraps and loses the outline. Below `md` it becomes a selection
 * above the content (groups as `optgroup`).
 *
 * **`unterzeile`** sits in the frame under the title, above the tab bar — a line that applies to the
 * whole entry, not to one tab (ADR 0462: the overview of “KI-Modelle” across both
 * worlds).
 */
export default function AdminTabs({
  tabs,
  bereich,
  gruppen,
  unterzeile,
}: {
  tabs: AdminTab[];
  bereich?: string;
  gruppen?: readonly AdminTabGruppe[];
  unterzeile?: ReactNode;
}) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { appSlug?: string };
  const search = useSearch({ strict: false }) as { tab?: unknown };
  const active = activeTabKey(tabs, search.tab);
  const ActiveComponent = (tabs.find((x) => x.key === active) ?? tabs[0])?.Component;

  // A tab that does not exist here (currently), but whose new location the entry knows.
  const gewuenscht = typeof search.tab === 'string' ? search.tab : null;
  const alias =
    bereich && gewuenscht && !tabs.some((x) => x.key === gewuenscht)
      ? reiterAlias(bereich, gewuenscht)
      : null;
  const aliasZiel = alias ? reiterZiel(alias, bereich!, params.appSlug ?? null) : null;
  const aliasTab = alias && aliasZiel ? alias.tab : null;
  useEffect(() => {
    if (!aliasZiel || aliasTab === null) return;
    void navigate({
      to: aliasZiel,
      // The same content in another place: its parameters keep applying, only the tab changes.
      search: (prev: Record<string, unknown>) => ({ ...prev, tab: aliasTab }),
      replace: true,
      resetScroll: false,
    });
  }, [aliasZiel, aliasTab, navigate]);

  const wechsel = (tab: AdminTab) =>
    void navigate({
      to: '.',
      search: (prev: Record<string, unknown>) => sucheNachWechsel(tab, prev),
      replace: true,
      resetScroll: false,
    });

  const inhalt = aliasTab !== null ? null : ActiveComponent ? <ActiveComponent /> : null;

  if (gruppen && gruppen.length > 0) {
    const reiterDer = (g: AdminTabGruppe) => tabs.filter((x) => x.gruppe === g.key);
    return (
      <div className="flex h-full flex-col">
        {bereich && <VerwaltungRahmen bereich={bereich} unterzeile={unterzeile} />}
        <div className="flex min-h-0 flex-1 flex-col md:flex-row md:gap-6">
          <label className="mb-4 block shrink-0 md:hidden">
            <span className="sr-only">{t('adminTabs.auswahl')}</span>
            <select
              data-testid="admin-tab-auswahl"
              value={active}
              onChange={(e) => {
                const ziel = tabs.find((x) => x.key === e.target.value);
                if (ziel) wechsel(ziel);
              }}
              className="w-full rounded border border-edge bg-surface px-3 py-2 text-sm text-content"
            >
              {gruppen.map((g) => (
                <optgroup key={g.key} label={g.label}>
                  {reiterDer(g).map((x) => (
                    <option key={x.key} value={x.key}>
                      {x.done ? `${x.label} ✓` : x.label}
                    </option>
                  ))}
                </optgroup>
              ))}
            </select>
          </label>
          <nav
            aria-label={t('adminTabs.zweitnavigation')}
            data-testid="admin-zweitnavigation"
            className="hidden w-52 shrink-0 space-y-4 overflow-auto border-r border-edge pr-3 md:block"
          >
            {gruppen.map((g) => (
              <div key={g.key} data-testid={`admin-tab-gruppe-${g.key}`}>
                <p
                  id={`admin-tab-gruppe-${g.key}`}
                  className="px-2 pb-1 text-xs font-semibold uppercase tracking-wide text-content-faint"
                >
                  {g.label}
                </p>
                <div
                  role="tablist"
                  aria-orientation="vertical"
                  aria-labelledby={`admin-tab-gruppe-${g.key}`}
                  className="flex flex-col gap-0.5"
                >
                  {reiterDer(g).map((x) => (
                    <button
                      key={x.key}
                      type="button"
                      role="tab"
                      aria-selected={x.key === active}
                      data-testid={`admin-tab-${x.key}`}
                      onClick={() => wechsel(x)}
                      className={[
                        'flex items-center gap-1.5 rounded px-2 py-1.5 text-left text-sm transition-colors',
                        x.key === active
                          ? 'bg-surface-muted font-medium text-[var(--accent-text)]'
                          : 'text-content-subtle hover:bg-surface-muted hover:text-content-strong',
                      ].join(' ')}
                    >
                      <span className="min-w-0 flex-1">{x.label}</span>
                      {x.done && (
                        <Check className="h-3.5 w-3.5 shrink-0 text-green-600 dark:text-green-400" />
                      )}
                    </button>
                  ))}
                </div>
              </div>
            ))}
          </nav>
          <div className="min-h-0 flex-1 overflow-auto">{inhalt}</div>
        </div>
      </div>
    );
  }

  return (
    <div className="flex h-full flex-col">
      {bereich && <VerwaltungRahmen bereich={bereich} unterzeile={unterzeile} />}
      <div role="tablist" className="flex shrink-0 flex-wrap gap-1 border-b border-edge">
        {tabs.map((x) => (
          <button
            key={x.key}
            type="button"
            role="tab"
            aria-selected={x.key === active}
            data-testid={`admin-tab-${x.key}`}
            onClick={() => wechsel(x)}
            className={[
              'flex items-center gap-1.5 rounded-t px-3 py-2 text-sm font-medium transition-colors',
              x.key === active
                ? '-mb-px border-b-2 border-[var(--accent-linie,var(--app-accent,#2563eb))] text-[var(--accent-text)]'
                : 'text-content-subtle hover:text-content-strong',
            ].join(' ')}
          >
            {x.label}
            {x.done && <Check className="h-3.5 w-3.5 text-green-600 dark:text-green-400" />}
          </button>
        ))}
      </div>
      <div className="min-h-0 flex-1 overflow-auto pt-5">{inhalt}</div>
    </div>
  );
}

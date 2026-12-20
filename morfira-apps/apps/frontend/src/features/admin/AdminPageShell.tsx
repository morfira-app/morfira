import type { ReactNode } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { api } from '../../lib/api-client.js';
import { useVerwaltungsModus } from '../verwaltung/modus.js';

/**
 * The content width belongs to the **bundle**, not to the single tab — otherwise the column jumps
 * on tab change. Only pages with their own full-screen layout (console, split
 * editor, live preview) carry `full`.
 */
export type AdminPageWidth = 'default' | 'wide' | 'full';

const WIDTH_CLASS: Record<AdminPageWidth, string> = {
  default: 'max-w-4xl',
  wide: 'max-w-5xl',
  full: '',
};

export interface AdminPageShellProps {
  /**
   * Only for single pages **without** a frame. A bundle carries its title in the frame above the
   * tab bar (`VerwaltungRahmen`, ADR 0432) — a second `<h1>` below it would say nothing
   * additional.
   */
  title?: string;
  /** One sentence: what one does on this tab. */
  intro?: string;
  /**
   * Below the intro: the link to the counterpart in “KI & Wissen” (ADR 0459,
   * `GegenstueckVerweis`) — a sentence with a jump, not a second intro.
   */
  verweis?: ReactNode;
  /**
   * Level for which this page's settings apply. Visible as a badge only where it **differs** from the
   * level of the administration mode (ADR 0432) — otherwise header, path and color already say it,
   * and a third repetition makes invisible the one page on which it matters
   * (today “MCP-Zugänge”: instance-wide, but in the app's bundle).
   */
  scope: 'app' | 'instance';
  /**
   * The name of the app the page applies to, when it does not come from the address — the
   * app-bound building blocks on the instance level choose their app themselves (ADR 0434).
   */
  appName?: string;
  /** Primary actions of the page (right in the header), e.g. “Neue App” (new app). */
  actions?: ReactNode;
  width?: AdminPageWidth;
  /** Content fills the remaining height instead of growing along (console, split editors). */
  fill?: boolean;
  children: ReactNode;
}

/** The name of the app from the route slug; `undefined` outside an app context. */
function useCurrentAppName(enabled: boolean): string | undefined {
  const params = useParams({ strict: false }) as { appSlug?: string };
  // The same query that the `AppShell` runs anyway (`staleTime: 60_000`) — no additional
  // request, just a cache hit.
  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
    select: (r) => r.data,
    enabled,
  });
  return apps?.find((a) => a.slug === params.appSlug)?.name;
}

/**
 * Common design of **all** administration pages (ADR 0098) — not of the four editors that
 * compose `BuilderShellLayout` (rule 19a).
 *
 * It carries header, intro sentence, level badge, primary actions and the content width. Before, every
 * page built that itself: three font sizes, three grays, four widths — and on tab change
 * within **one** bundle the column jumped.
 *
 * **Padding comes exactly once**, namely from the `<main>` of the `AppShell` (`p-6`). The shell adds
 * none; the tab components gave theirs up.
 */
export default function AdminPageShell({
  title,
  intro,
  verweis,
  scope,
  appName: appNameVorgabe,
  actions,
  width = 'default',
  fill = false,
  children,
}: AdminPageShellProps) {
  const { t } = useTranslation();
  const modus = useVerwaltungsModus();
  const wieModus = modus !== null && (scope === 'instance') === (modus.ebene === 'instanz');
  const appAusAdresse = useCurrentAppName(
    scope === 'app' && !wieModus && appNameVorgabe === undefined
  );
  const appName = appNameVorgabe ?? appAusAdresse;

  // Without a resolved app name the badge stays away instead of claiming “Gilt nur für ‘’” (applies only to ‘’).
  const scopeLabel = wieModus
    ? null
    : scope === 'instance'
      ? t('adminShell.scopeInstance')
      : appName
        ? t('adminShell.scopeApp', { app: appName })
        : null;

  return (
    <div
      className={['flex flex-col gap-4', fill ? 'h-full min-h-0' : '', WIDTH_CLASS[width]]
        .filter(Boolean)
        .join(' ')}
    >
      <header className="flex flex-wrap items-start justify-between gap-3">
        {/* `flex-1 min-w-0`: the head may shrink so that the primary actions stay on the same
            line on the right instead of sliding under the intro sentence. */}
        <div className="min-w-0 flex-1 space-y-1">
          {(title || scopeLabel) && (
            <div className="flex flex-wrap items-center gap-2">
              {title && <h1 className="text-lg font-semibold text-content">{title}</h1>}
              {scopeLabel && (
                <span
                  data-testid="admin-scope-badge"
                  className="rounded-full bg-surface-muted px-2 py-0.5 text-xs text-content-muted"
                >
                  {scopeLabel}
                </span>
              )}
            </div>
          )}
          {intro && <p className="max-w-3xl text-sm text-content-muted">{intro}</p>}
          {verweis}
        </div>
        {actions && <div className="flex shrink-0 flex-wrap items-center gap-2">{actions}</div>}
      </header>

      {/* `space-y-5` is the standard spacing of stacked administration blocks; in the `fill` case the
          remaining height counts instead, there the content sets its own spacing. */}
      <div className={fill ? 'min-h-0 flex-1' : 'space-y-5'}>{children}</div>
    </div>
  );
}

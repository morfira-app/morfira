import { useQuery } from '@tanstack/react-query';
import { Link, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useEffect } from 'react';
import { CircleHelp } from 'lucide-react';
import { optikGeneration, type Appearance } from '@morfira/builder-shared';
import type { LocalizableText } from '@morfira/types';
import { api } from '../../lib/api-client.js';
import { usePageText } from '../../lib/page-text.js';
import { PageRenderer } from '../page-viewer/PageRenderer.js';
import { appearanceStyle, cascadeColorScheme, safeLogoSrc } from '../shell/theme-vars.js';
import { useThemeStore } from '../../stores/theme-store.js';
import { useAppearanceStylesheet } from '../shell/use-appearance-stylesheet.js';
import {
  OptikGenerationBereich,
  SEITENGRUND,
  optikGenerationAttribut,
} from '../shell/optik-generation.js';
import { renderIcon } from '../icons/index.js';
import PageHelpDialog from '../help/PageHelpDialog.js';
import { usePageHelpStore } from '../../stores/page-help-store.js';

interface PublicApp {
  id: number;
  slug: string;
  name: string;
  meta: { theme?: Appearance };
  /** Instance default for the appearance — the upper half of the cascade (ADR 0094). */
  appearance?: Appearance | null;
}

interface PublicNavPage {
  id: number;
  slug: string;
  parentId: number | null;
  meta: { title?: LocalizableText; label?: string; icon?: string };
}

const PUBLIC_BASE = '/api/public/apps';

/**
 * Anonymous, read-only public viewer (C1). Renders an app marked `is_public` without a login, using
 * the public endpoint family (`/api/public/apps`) via the PageRenderer's `apiBase`. Only display
 * elements (text/KPI/table/chart …) work here; interactive/writing elements need auth by design.
 * Non-public apps return 404 → a neutral "not available" notice (no RBAC bypass).
 *
 * **Appearance (ADR 0094):** Until now this view carried only the app logo — accent, base tone,
 * font and table style were dropped. The one page an outsider gets to see was therefore the only
 * unbranded one. Now the same cascade runs here as in the signed-in shell, including
 * `data-app-scope` as the anchor for phase 5.
 */
export default function PublicAppView() {
  const { t, i18n } = useTranslation();
  const text = usePageText();
  const params = useParams({ strict: false }) as { appId?: string; pageSlug?: string };
  const appId = Number(params.appId);
  const valid = Number.isFinite(appId) && appId > 0;

  const {
    data: app,
    isLoading,
    isError,
  } = useQuery({
    queryKey: ['public-app', appId],
    queryFn: () => api.get<{ data: PublicApp }>(`${PUBLIC_BASE}/${appId}`),
    select: (r) => r.data,
    enabled: valid,
    retry: false,
  });

  // Titles come in the visitor's language (ADR 0026) — the key carries it.
  const { data: nav } = useQuery({
    queryKey: ['public-nav', appId, i18n.language],
    queryFn: () => api.get<{ data: PublicNavPage[] }>(`${PUBLIC_BASE}/${appId}/nav`),
    select: (r) => r.data,
    enabled: valid && !!app,
  });

  // Same rule as in the shell: the color scheme from the cascade is a **suggestion** — if the
  // visitor has already switched it themselves, their choice wins (`userSet` in the theme store).
  const theme = useThemeStore((s) => s.theme);
  const applyAppDefault = useThemeStore((s) => s.applyAppDefault);
  const appScheme = cascadeColorScheme(app?.appearance, app?.meta.theme);
  useEffect(() => {
    applyAppDefault(appScheme);
  }, [appScheme, applyAppDefault]);
  // The anonymous view carries the released stylesheet too — otherwise it would look different from
  // the same app when signed in (ADR 0095).
  useAppearanceStylesheet(app?.slug);
  // Without a sign-in there is no help menu; the page help therefore gets its own button in this
  // header bar — the same place as in the shell, not another row on the page.
  const pageHelp = usePageHelpStore((s) => s.help);
  const pageHelpOpen = usePageHelpStore((s) => s.open);
  const setPageHelpOpen = usePageHelpStore((s) => s.setOpen);

  if (!valid || isError) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900">
        <p className="text-sm text-gray-500 dark:text-gray-400">{t('public.notAvailable')}</p>
      </div>
    );
  }
  if (isLoading || !app) {
    return (
      <div className="min-h-screen flex items-center justify-center bg-gray-50 dark:bg-gray-900">
        <p className="text-sm text-gray-400 dark:text-gray-500">{t('common.loading')}</p>
      </div>
    );
  }

  const topPages = (nav ?? []).filter((p) => p.parentId === null);
  const pageSlug = params.pageSlug ?? topPages[0]?.slug ?? '';
  const logoUrl = safeLogoSrc(app.meta.theme?.logoUrl);
  // The appearance generation travels with the app (ADR 0474) — the public view shows the same look
  // as the signed-in shell; it has no administration mode.
  const optikGen = optikGeneration(app.meta.theme);

  // Window height like the signed-in shell: only a fixed height gives `<main>` a measure in which
  // filling elements can grow (ADR 0187). Scrolling happens in the content, the header stays put.
  return (
    <div
      className={`h-screen flex flex-col ${optikGen >= 2 ? SEITENGRUND : 'bg-surface-sunken'} font-[var(--app-font,inherit)]`}
      style={appearanceStyle(app.appearance, app.meta.theme, theme)}
      data-app-scope={app.slug}
      {...optikGenerationAttribut(optikGen)}
    >
      <header className="flex shrink-0 items-center gap-3 px-6 py-3 bg-surface border-b border-edge">
        {logoUrl && <img src={logoUrl} alt="" className="h-7 w-auto" />}
        <h1 className="text-base font-semibold text-content">{app.name}</h1>
        {topPages.length > 1 && (
          <nav className="flex items-center gap-1 ml-4">
            {topPages.map((p) => (
              <Link
                key={p.id}
                to="/public/$appId/$pageSlug"
                params={{ appId: String(appId), pageSlug: p.slug }}
                className="inline-flex items-center gap-1.5 px-2 py-1 text-sm rounded-lg text-content-muted hover:bg-surface-muted [&.active]:bg-surface-muted [&.active]:font-medium"
              >
                {renderIcon(p.meta.icon, 'text-base leading-none')}
                {text(p.meta.title) || p.meta.label || p.slug}
              </Link>
            ))}
          </nav>
        )}
        {pageHelp && (
          <button
            type="button"
            onClick={() => setPageHelpOpen(true)}
            title={t('pageHelp.open')}
            aria-label={t('pageHelp.open')}
            data-testid="page-help-button"
            className="ml-auto inline-flex h-8 w-8 shrink-0 items-center justify-center rounded-lg text-content-muted hover:bg-surface-muted"
          >
            <CircleHelp className="h-4 w-4" />
          </button>
        )}
      </header>

      <main className="flex-1 p-6 overflow-auto">
        {pageSlug ? (
          <OptikGenerationBereich generation={optikGen}>
            {/* From appearance generation 2 on, the shell sets the page title (ADR 0478) — here as an
                `<h2>`, because the header bar already carries the app name as `<h1>`. */}
            <PageRenderer
              appId={appId}
              pageSlug={pageSlug}
              apiBase={PUBLIC_BASE}
              announceHelp
              titelEbene={2}
            />
          </OptikGenerationBereich>
        ) : (
          <p className="text-sm text-content-faint">{t('public.noPages')}</p>
        )}
      </main>

      {pageHelpOpen && pageHelp && (
        <PageHelpDialog
          content={pageHelp.content}
          pageTitle={pageHelp.pageTitle}
          onClose={() => setPageHelpOpen(false)}
        />
      )}
    </div>
  );
}

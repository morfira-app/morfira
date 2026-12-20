import {
  createRouter,
  createRoute,
  createRootRoute,
  Outlet,
  redirect,
  useParams,
  useNavigate,
  useLocation,
  useSearch,
} from '@tanstack/react-router';
import { useQuery } from '@tanstack/react-query';
import { useEffect, lazy, Suspense } from 'react';
import { useTranslation } from 'react-i18next';
import { useAuthStore } from './stores/auth-store.js';
import LoginPage from './features/auth/LoginPage.js';
import GeraetPage from './features/auth/GeraetPage.js';
import PublicAppView from './features/public/PublicAppView.js';
import AppShell from './features/shell/AppShell.js';
import StartScreen from './features/shell/StartScreen.js';
import ShareTargetPage from './features/shell/ShareTargetPage.js';
import KeinZugang from './features/shell/KeinZugang.js';
import OAuthZustimmung from './features/shell/OAuthZustimmung.js';
import ConnectorOAuthCallback from './features/shell/ConnectorOAuthCallback.js';
import { merkeRueckruf } from './features/admin/connector-oauth.js';
import { RouteErrorFallback } from './features/shared/AppErrorBoundary.js';
import AufsichtPage from './features/aufsicht/AufsichtPage.js';
import HeutePage from './features/heute/HeutePage.js';
import AgentenPage from './features/agenten/AgentenPage.js';
import { PageRenderer } from './features/page-viewer/PageRenderer.js';
import { EditorShell } from './features/page-editor/EditorShell.js';
import { AdminPages } from './features/admin/AdminPages.js';
import { AdminApps } from './features/admin/AdminApps.js';
import AdminOperationsHubPage from './features/admin/AdminOperationsHubPage.js';
import AdminSettingsPage from './features/admin/AdminSettingsPage.js';
import HelpCenterPage from './features/help/HelpCenterPage.js';
import TemplateGalleryPage from './features/admin/template-gallery/TemplateGalleryPage.js';
import SetupPage from './features/admin/SetupPage.js';
// Tab bundles (for clarity): thematically related “light” admin pages under one entry each.
import AdminDataPage from './features/admin/AdminDataPage.js';
import AdminConnectionsPage from './features/admin/AdminConnectionsPage.js';
import AdminKiModellePage from './features/admin/AdminKiModellePage.js';
import AdminBenachrichtigungenPage from './features/admin/AdminBenachrichtigungenPage.js';
import AdminAccessPage from './features/admin/AdminAccessPage.js';
import { AppPapierkorb } from './features/admin/AppPapierkorb.js';
import { AdminRoles } from './features/admin/AdminRoles.js';
import VerwaltungRahmen from './features/verwaltung/VerwaltungRahmen.js';
import BestandteilHinweis from './features/shared/BestandteilHinweis.js';
import VerwaltungUebersicht from './features/verwaltung/VerwaltungUebersicht.js';
import {
  coreConsoleRouten,
  entfallenerEintragRouten,
  weiterleitungsRouten,
} from './features/verwaltung/weiterleitungen.js';
import { bestandteilEintragRouten } from './features/verwaltung/bestandteil-routen.js';
import AdminBuildingBlocksPage from './features/admin/AdminBuildingBlocksPage.js';
// Lazy-loaded: the React-Flow-based builders are heavy + admin-only (Coding-Regel 28).
const ActionBuilderShell = lazy(() => import('./features/admin/ActionBuilderShell.js'));
const WorkflowBuilderShell = lazy(() => import('./features/admin/WorkflowBuilderShell.js'));
const ReportBuilderShell = lazy(() => import('./features/admin/ReportBuilderShell.js'));
// The notice pulls in the report renderer for the QR code — so it is loaded only on demand.
const WurzelAushang = lazy(() => import('./features/admin/WurzelAushang.js'));
// “Dieses Gerät einrichten” (set up this device; ADR 0585) — public, pulls in the report renderer for the QR code.
const GeraetEinrichtenPage = lazy(
  () => import('./features/geraet-einrichten/GeraetEinrichtenPage.js')
);
import { api } from './lib/api-client.js';
import type { Application, AppNavResponse } from '@morfira/types';
import { pickStartPage } from './features/shell/start-page.js';
import { festeEinstiege, kundenApps } from './features/shared/anwender-apps.js';
import { appAnzeigeName } from './features/shared/app-name.js';

interface AdminPageLite {
  id: number;
  meta: { title: string };
}

function useAppFromSlug(appSlug: string | undefined) {
  const { data: appsData } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
  });
  return { appsData, app: appsData?.data.find((a) => a.slug === appSlug) };
}

/**
 * Start screen without an open app. The content lives in `features/shell/StartScreen.tsx` — only
 * the loading of the app list remains here, which decides “are there apps yet”.
 */
function SelectAppHint() {
  const { t } = useTranslation();
  // `?auswahl` is the app overview behind “Alle Apps” (all apps; ADR 0352); without it the shell redirects to
  // the start app, and here only the hint for the meantime appears.
  const auswahl = (useSearch({ strict: false }) as { auswahl?: unknown }).auswahl === true;
  const { data } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
  });
  if (!data)
    return <div className="text-sm text-gray-400 dark:text-gray-500">{t('common.loading')}</div>;
  // The start screen shows the customer's apps — the Core administration lives in the Administration (ADR 0452),
  // Knowledge has its own area (ADR 0453) and does not count as an app: an instance that has only
  // Knowledge shows the admin the ways to the first app of their own.
  const apps = kundenApps(data.data);
  return (
    <StartScreen
      hasApps={apps.length > 0}
      einstiege={festeEinstiege(data.data)}
      {...(auswahl ? { apps } : {})}
    />
  );
}

function SelectPageHint() {
  const { t } = useTranslation();
  return <div className="text-sm text-gray-400 dark:text-gray-500">{t('shell.selectPage')}</div>;
}

/**
 * `/$appSlug` opens the app's start page (ADR 0190) instead of an empty hint. It shares the menu data
 * with `AppNav` (same query key) — no additional fetch.
 */
function AppStart() {
  const params = useParams({ strict: false }) as { appSlug?: string };
  const navigate = useNavigate();
  const { appsData, app } = useAppFromSlug(params.appSlug);
  const { i18n } = useTranslation();
  const { data: nav } = useQuery({
    queryKey: ['app-nav', app?.id, i18n.language],
    queryFn: () => api.get<AppNavResponse>(`/api/apps/${app!.id}/nav`),
    staleTime: 30_000,
    enabled: app !== undefined,
  });
  // The server computes the start page per person (ADR 0330): that of their role or that of the app —
  // only if they may see the page.
  const ziel = nav ? pickStartPage(nav.startPage ?? undefined, nav.data) : null;
  useEffect(() => {
    if (app && ziel) {
      void navigate({
        to: '/$appSlug/$pageSlug',
        params: { appSlug: app.slug, pageSlug: ziel },
        replace: true,
      });
    }
  }, [app, ziel, navigate]);
  // If the app is not in the person's list, there is nothing to choose — a clear statement
  // instead of “choose a page from the navigation” (phase 5, `KeinZugang`).
  if (appsData && !app) return <KeinZugang />;
  // Without pages (or while the data loads) the hint remains.
  return <SelectPageHint />;
}

const rootRoute = createRootRoute({ component: Outlet });

const loginRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/login',
  component: LoginPage,
});

/**
 * Without a session the barriers lead to login — on a shared device (ADR 0328) to the
 * person selection: the device is logged in, only the person is missing.
 */
function ohneSitzung(href: string): never {
  if (useAuthStore.getState().device) throw redirect({ to: '/geraet' });
  throw redirect({ to: '/login', search: { redirect: href } });
}

// ── Person selection of a shared device (ADR 0328) ─────────────────────────────
const geraetRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/geraet',
  beforeLoad: () => {
    const { device, token } = useAuthStore.getState();
    if (!device) throw redirect({ to: '/login' });
    if (token) throw redirect({ to: '/' });
  },
  component: GeraetPage,
});

// ── “Dieses Gerät einrichten” (ADR 0585): without login ──────────────────────────────────────
// The page is needed precisely by a device that does not yet trust the instance — hence before
// every barrier. It contains only public content (the root certificate and the instructions).
function GeraetEinrichtenSeite() {
  return (
    <Suspense fallback={null}>
      <GeraetEinrichtenPage />
    </Suspense>
  );
}

const geraetEinrichtenRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/geraet-einrichten',
  component: GeraetEinrichtenSeite,
});

// ── Public viewer (C1): anonymous read-only, no auth guard ────────────────────
const publicAppRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/public/$appId',
  component: PublicAppView,
});
const publicAppPageRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/public/$appId/$pageSlug',
  component: PublicAppView,
});

// ── Auth guard (renders AppShell) ─────────────────────────────────────────────
const authRoute = createRoute({
  getParentRoute: () => rootRoute,
  id: '_auth',
  beforeLoad: ({ location }) => {
    if (!useAuthStore.getState().token) ohneSitzung(location.href);
  },
  component: AppShell,
});

// ── Admin guard (full-screen editor, no AppShell) ─────────────────────────────
const adminRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/admin',
  beforeLoad: ({ location }) => {
    const auth = useAuthStore.getState();
    if (!auth.token) ohneSitzung(location.href);
    // isAdmin check is enforced server-side; we let the UI load and show an error if 403
  },
  component: Outlet,
});

// Admin: page list for an app
const adminAppPagesRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/apps/$appId/pages',
  component: AdminPages,
});

// Admin: legacy redirect / default admin landing
const adminIndexRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/',
  component: AdminPages,
});

// Admin: notice “Diesem Server vertrauen” (trust this server; ADR 0584) — a print page without app shell. The server
// checks the permission (`/api/admin/*`); without a session `adminRoute` leads to login.
function WurzelAushangSeite() {
  const { t } = useTranslation();
  return (
    <Suspense fallback={<div className="p-6 text-sm text-gray-400">{t('common.loading')}</div>}>
      <WurzelAushang />
    </Suspense>
  );
}

const adminAushangRoute = createRoute({
  getParentRoute: () => adminRoute,
  // Written relatively: the first path level is `/admin`, `aushang` is no app slug (ADR 0193).
  path: 'aushang/wurzelzertifikat',
  component: WurzelAushangSeite,
});

// Admin: page editor
const adminEditorRoute = createRoute({
  getParentRoute: () => adminRoute,
  path: '/apps/$appId/pages/$pageId/edit',
  component: EditorShell,
});

// ── App viewer routes ─────────────────────────────────────────────────────────
const indexRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/',
  component: SelectAppHint,
});

// ── Instance level: `/admin-global/…` is the one address of every instance page (ADR 0434) ───
// Without an app in the address: the pages belong to no app, and the setup (`/setup`) links
// here before the first app exists. The former app-embedded addresses
// (`/<app>/admin-global/…`, `/<app>/admin/workflows…`) redirect (`weiterleitungen.ts`). The
// return path into the app is known by the shell (`rueckweg.ts`), not by the address. Protected like every
// administration page: login via `_auth`, the server checks the permission at `/api/admin/*`
// (`requireAdmin`), and the menu shows the level only to instance admins.
const adminGlobalAppsRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/admin-global/apps',
  component: AdminApps,
});

const adminGlobalOperationsRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/admin-global/operations',
  component: AdminOperationsHubPage,
});

const adminGlobalSettingsRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/admin-global/settings',
  component: AdminSettingsPage,
});

const adminGlobalConnectionsRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/admin-global/connections',
  component: GlobalConnectionsPage,
});

// “KI & Wissen › KI-Modelle” (ADR 0462): a mixed entry — connections and prices of the apps
// next to models, assistants and playground of the Core. It takes over the address of the former pure
// entry “Modelle & Kosten” (models & costs), hence no redirect; the factory `bestandteilEintragRouten` no longer builds
// it (the entry is not in `BESTANDTEIL_EINTRAEGE`).
const adminGlobalKiModelleRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/admin-global/ai-models',
  component: AdminKiModellePage,
});

// “Ganze Instanz › Benachrichtigungen” (ADR 0465): recipient list and “Wer bekommt was?” (who gets what?) of the apps next to
// channels and event rules of the Core. The former pure entry `/admin-global/ai-notifications` redirects
// here (`entfallenerEintragRouten`, with `?tab=` to the place of the page).
const adminGlobalBenachrichtigungenRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/admin-global/notifications',
  component: AdminBenachrichtigungenPage,
});

// “Bausteine” (building blocks) bundle (step types/skills/calculation rules/optimization models/templates). The two
// app-bound tabs choose their app themselves (`?app=`, `baustein-app.ts`).
const adminGlobalBuildingBlocksRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/admin-global/building-blocks',
  component: AdminBuildingBlocksPage,
});

// Workflows: list and editor in one (`WorkflowManagerBar` on the left). Workflows are instance-wide
// (`appId: null`); each step chooses its target app itself (`targetAppId`) — the editor reads no
// app from the address (spike V2).
const adminGlobalWorkflowsRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/admin-global/workflows',
  component: Outlet,
});

const adminGlobalWorkflowsIndexRoute = createRoute({
  getParentRoute: () => adminGlobalWorkflowsRoute,
  path: '/',
  // The list lives in the editor (WorkflowManagerBar); the index is the “new workflow” state.
  component: WorkflowBuilderPage,
});

const adminGlobalWorkflowBuilderRoute = createRoute({
  getParentRoute: () => adminGlobalWorkflowsRoute,
  path: '$workflowId',
  component: WorkflowBuilderPage,
});

/**
 * Overview pages (ADR 0433): first entry and entry target of each level. The instance overview
 * loads nothing app-related.
 */
function InstanzUebersichtPage() {
  return <VerwaltungUebersicht ebene="instanz" />;
}
function AppUebersichtPage() {
  return <VerwaltungUebersicht ebene="app" />;
}

const adminGlobalOverviewRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/admin-global/overview',
  component: InstanzUebersichtPage,
});

// Help center (app-independent, all roles) — catalog + search across all building-block help.
const helpCenterRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/help',
  component: HelpCenterPage,
});

// “Share” from the phone (ADR 0193) — the manifest points here, the page redirects to the target.
// Shared oversight (ADR 0424): what is waiting, what agents did in my name — all apps.
const aufsichtRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/aufsicht',
  component: AufsichtPage,
});

// Today (ADR 0548): what is due, what is waiting, what has changed — computed, across all apps.
const heuteRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/heute',
  component: HeutePage,
});

// Agent workspace (ADR 0510): build, test, observe — the server decides permissions.
const agentenRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/agenten',
  component: AgentenPage,
});

// Consent for a foreign agent (ADR 0426): the `authorization_endpoint` of the instance. Under the
// login, so that without a session the login comes first and then back here.
const oauthZustimmungRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/oauth/authorize',
  component: OAuthZustimmung,
});

// Callback of connecting an account to a connector (ADR 0442): the provider sends the browser
// to the address of **this** connector (`/$schluessel`), the page completes while logged in. Deliberately not
// under `authRoute`: `code` and `state` are taken from the address **before** any redirect (into the
// tab's `sessionStorage`), otherwise they would appear in `/login?redirect=…` — in the history and as referer.
const connectorOAuthCallbackRoute = createRoute({
  getParentRoute: () => rootRoute,
  path: '/oauth/connector-callback/$schluessel',
  beforeLoad: ({ params }) => {
    const sauber = merkeRueckruf(window.location.search, params.schluessel);
    if (!useAuthStore.getState().token) {
      ohneSitzung(`/oauth/connector-callback/${encodeURIComponent(params.schluessel)}`);
    }
    // With a session: the same page without `code`/`state` in the address (replaces the history entry).
    if (sauber !== null) {
      throw redirect({
        to: '/oauth/connector-callback/$schluessel',
        params: { schluessel: params.schluessel },
        replace: true,
      });
    }
  },
  component: ConnectorOAuthCallback,
});

const shareTargetRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/teilen',
  component: ShareTargetPage,
});

// Template gallery (app-independent) — what a template brings along before you create it.
const templatesRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/templates',
  component: TemplateGalleryPage,
});

// Setup (app-independent): must be reachable precisely when there is no app yet.
const setupRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/setup',
  component: SetupPage,
});

/**
 * A former slug (ADR 0269) redirects to the new one — bookmarks, fixed links of other systems
 * and old references stay valid. If an app carries the slug today, it applies (the server then does not
 * even name a former slug).
 */
function AppSlugGate() {
  const params = useParams({ strict: false }) as { appSlug?: string };
  const location = useLocation();
  const navigate = useNavigate();
  const { appsData, app } = useAppFromSlug(params.appSlug);
  const slug = params.appSlug;
  const moved =
    !app && slug ? appsData?.data.find((a) => a.formerSlugs?.includes(slug)) : undefined;
  useEffect(() => {
    if (!moved || !slug) return;
    // Only as long as the path still starts with the old slug — after the jump the route renders
    // once with the new path but the old parameter; cutting by length would then run in circles.
    const prefix = `/${slug}`;
    if (location.pathname !== prefix && !location.pathname.startsWith(`${prefix}/`)) return;
    const rest = location.pathname.slice(prefix.length);
    void navigate({
      href: `/${moved.slug}${rest}${location.searchStr}${location.hash ? `#${location.hash}` : ''}`,
      replace: true,
    });
  }, [moved, slug, location, navigate]);
  return moved ? null : <Outlet />;
}

const appSlugRoute = createRoute({
  getParentRoute: () => authRoute,
  path: '/$appSlug',
  component: AppSlugGate,
});

const appIndexRoute = createRoute({
  getParentRoute: () => appSlugRoute,
  path: '/',
  component: AppStart,
});

// ── Page-Builder (integrated editor + page management) inside AppShell ─────────

// /$appSlug/page-builder → redirect to first page, or show the builder directly (its
// PageManagerBar carries the “new page” button) when the app has no pages yet.
function PageBuilderIndex() {
  const { t } = useTranslation();
  const params = useParams({ strict: false }) as { appSlug?: string };
  const navigate = useNavigate();
  const { appsData, app } = useAppFromSlug(params.appSlug);

  const { data: pages } = useQuery({
    queryKey: ['admin-pages', app?.id],
    queryFn: () => api.get<{ data: AdminPageLite[] }>(`/api/admin/apps/${app!.id}/pages`),
    select: (r) => r.data,
    enabled: app !== undefined,
  });

  useEffect(() => {
    const first = pages?.[0];
    if (app && first) {
      void navigate({
        to: '/$appSlug/page-builder/$pageId',
        params: { appSlug: app.slug, pageId: String(first.id) },
        replace: true,
      });
    }
  }, [app, pages, navigate]);

  if (!appsData || (app && !pages))
    return <div className="text-sm text-gray-400 dark:text-gray-500">{t('common.loading')}</div>;
  if (!app)
    return <div className="text-sm text-red-500 dark:text-red-400">{t('shell.appNotFound')}</div>;
  if (app.systemKey) return <BestandteilHinweis name={appAnzeigeName(app, t)} appSlug={app.slug} />;
  if (pages && pages.length === 0) {
    return <EditorShell embedded appId={app.id} appSlug={app.slug} />;
  }
  return <div className="text-sm text-gray-400 dark:text-gray-500">{t('common.loading')}</div>;
}

// /$appSlug/page-builder/$pageId → the integrated editor
function PageBuilderPage() {
  const { t } = useTranslation();
  const params = useParams({ strict: false }) as { appSlug?: string; pageId?: string };
  const { appsData, app } = useAppFromSlug(params.appSlug);
  const pageId = params.pageId ? parseInt(params.pageId, 10) : null;

  if (!appsData)
    return <div className="text-sm text-gray-400 dark:text-gray-500">{t('common.loading')}</div>;
  if (!app || pageId === null)
    return <div className="text-sm text-red-500 dark:text-red-400">{t('shell.pageNotFound')}</div>;
  // Built-in part of Morfira (ADR 0450): a clear sentence instead of an editor that fails on save.
  if (app.systemKey) return <BestandteilHinweis name={appAnzeigeName(app, t)} appSlug={app.slug} />;

  return <EditorShell embedded appId={app.id} appSlug={app.slug} pageId={pageId} />;
}

const appPageBuilderRoute = createRoute({
  getParentRoute: () => appSlugRoute,
  path: 'page-builder',
  component: Outlet,
});

const appPageBuilderIndexRoute = createRoute({
  getParentRoute: () => appPageBuilderRoute,
  path: '/',
  component: PageBuilderIndex,
});

const appPageBuilderPageRoute = createRoute({
  getParentRoute: () => appPageBuilderRoute,
  path: '$pageId',
  component: PageBuilderPage,
});

// The same help center in app context, so that the AppNav stays visible (pattern as above):
// whoever opens the help from within an app does not lose their place.
const appHelpCenterRoute = createRoute({
  getParentRoute: () => appSlugRoute,
  path: 'help',
  component: HelpCenterPage,
});

const appTemplatesRoute = createRoute({
  getParentRoute: () => appSlugRoute,
  path: 'templates',
  component: TemplateGalleryPage,
});

// App-scoped admin: actions (Action-Engine, Phase 8) and connectors (Phase 9)

// /$appSlug/admin/actions/$actionId → graphical flow editor ('new' = create)
function ActionBuilderPage() {
  const { t } = useTranslation();
  const params = useParams({ strict: false }) as { appSlug?: string; actionId?: string };
  const { appsData, app } = useAppFromSlug(params.appSlug);
  const actionId =
    params.actionId && params.actionId !== 'new' ? parseInt(params.actionId, 10) : undefined;

  if (!appsData)
    return <div className="text-sm text-gray-400 dark:text-gray-500">{t('common.loading')}</div>;
  if (!app)
    return <div className="text-sm text-red-500 dark:text-red-400">{t('shell.appNotFound')}</div>;
  if (app.systemKey) return <BestandteilHinweis name={appAnzeigeName(app, t)} appSlug={app.slug} />;
  return (
    <Suspense
      fallback={
        <div className="p-6 text-sm text-gray-400 dark:text-gray-500">{t('common.loading')}</div>
      }
    >
      <ActionBuilderShell
        appId={app.id}
        appSlug={app.slug}
        {...(actionId !== undefined ? { actionId } : {})}
      />
    </Suspense>
  );
}

// /admin-global/workflows/$workflowId → graphical flow editor ('new' = create). Without an app: workflows
// are instance-wide (ADR 0434, spike V2).
function WorkflowBuilderPage() {
  const { t } = useTranslation();
  const params = useParams({ strict: false }) as { workflowId?: string };
  const workflowId =
    params.workflowId && params.workflowId !== 'new' ? parseInt(params.workflowId, 10) : undefined;
  return (
    <Suspense
      fallback={
        <div className="p-6 text-sm text-gray-400 dark:text-gray-500">{t('common.loading')}</div>
      }
    >
      <WorkflowBuilderShell {...(workflowId !== undefined ? { workflowId } : {})} />
    </Suspense>
  );
}

const appAdminActionsRoute = createRoute({
  getParentRoute: () => appSlugRoute,
  path: 'admin/actions',
  component: Outlet,
});

const appAdminActionsIndexRoute = createRoute({
  getParentRoute: () => appAdminActionsRoute,
  path: '/',
  // Merged: the list lives inside the editor (ActionManagerBar); index = "new action" state.
  component: ActionBuilderPage,
});

const appAdminActionBuilderRoute = createRoute({
  getParentRoute: () => appAdminActionsRoute,
  path: '$actionId',
  component: ActionBuilderPage,
});

// Overview of the “Diese App” level (ADR 0433). `admin/overview`, not `admin` alone: the second
// segment alone is a page slug (`$pageSlug`), administration starts only with the third.
const appAdminOverviewRoute = createRoute({
  getParentRoute: () => appSlugRoute,
  path: 'admin/overview',
  component: AppUebersichtPage,
});

// “Daten” (data) bundle (records/resources/variables) — tabs, one nav entry.
const appAdminDataRoute = createRoute({
  getParentRoute: () => appSlugRoute,
  path: 'admin/data',
  component: AdminDataPage,
});

// /$appSlug/admin/schema → data model editor. Until 2026-08-16 it was a builder of its own with a
// table column; the data model is now edited as a dialog **over** the data page, for
// exactly the table marked there. The address remains as a redirect — it stood in
// bookmarks, and a not-found page would be a worse answer than the right place.
const appAdminSchemaRoute = createRoute({
  getParentRoute: () => appSlugRoute,
  path: 'admin/schema',
  beforeLoad: ({ params }) => {
    throw redirect({
      to: '/$appSlug/admin/data',
      params: { appSlug: (params as { appSlug: string }).appSlug },
    });
  },
  component: () => null,
});

// “Verbindungen” (connections) bundle (data sources/LLM/secrets) — tabs, one nav entry.
const appAdminIntegrationsRoute = createRoute({
  getParentRoute: () => appSlugRoute,
  path: 'admin/integrations',
  component: AdminConnectionsPage,
});

// The same page on the cross-app level (migration 107): data sources and secrets that are available to all
// apps. The cross-app LLM connections have stood under “KI & Wissen › KI-Modelle” since ADR 0462.
function GlobalConnectionsPage() {
  return <AdminConnectionsPage global />;
}

// /$appSlug/admin/reports/$reportId → WYSIWYG report editor ('new' = create)
function ReportBuilderPage() {
  const { t } = useTranslation();
  const params = useParams({ strict: false }) as { appSlug?: string; reportId?: string };
  const { appsData, app } = useAppFromSlug(params.appSlug);
  const reportId =
    params.reportId && params.reportId !== 'new' ? parseInt(params.reportId, 10) : undefined;

  if (!appsData)
    return <div className="text-sm text-gray-400 dark:text-gray-500">{t('common.loading')}</div>;
  if (!app)
    return <div className="text-sm text-red-500 dark:text-red-400">{t('shell.appNotFound')}</div>;
  if (app.systemKey) return <BestandteilHinweis name={appAnzeigeName(app, t)} appSlug={app.slug} />;
  return (
    <Suspense
      fallback={
        <div className="p-6 text-sm text-gray-400 dark:text-gray-500">{t('common.loading')}</div>
      }
    >
      <ReportBuilderShell
        appId={app.id}
        appSlug={app.slug}
        {...(reportId !== undefined ? { reportId } : {})}
      />
    </Suspense>
  );
}

const appAdminReportsRoute = createRoute({
  getParentRoute: () => appSlugRoute,
  path: 'admin/reports',
  component: Outlet,
});

const appAdminReportsIndexRoute = createRoute({
  getParentRoute: () => appAdminReportsRoute,
  path: '/',
  // Merged: the list lives inside the editor (ReportManagerBar); index = "new report" state.
  component: ReportBuilderPage,
});

const appAdminReportBuilderRoute = createRoute({
  getParentRoute: () => appAdminReportsRoute,
  path: '$reportId',
  component: ReportBuilderPage,
});

// “Zugriff & Audit” (access & audit) bundle (roles/access requests/audit) — tabs, one nav entry.
const appAdminAccessRoute = createRoute({
  getParentRoute: () => appSlugRoute,
  path: 'admin/access',
  component: AdminAccessPage,
});

/**
 * Roles & page permissions for the **app manager** (ADR 0333, E8b): the same tab as in the bundle
 * “Zugriff & Audit”, but without the toolkit around it — a master craftsman who is not an instance admin
 * reaches it via the app's menu. Under `admin/` so that no page slug collides; the server checks
 * the permission at `/api/apps/:appId/rollen`.
 */
function AppRollenPage() {
  // Path and title come from the registry as with the bundles (ADR 0432) — one title, not two.
  return (
    <div className="flex flex-col">
      <VerwaltungRahmen bereich="rollen" />
      <AdminRoles />
    </div>
  );
}

const appRollenRoute = createRoute({
  getParentRoute: () => appSlugRoute,
  path: 'admin/rollen',
  component: AppRollenPage,
});

/** Recycle bin for the app manager (ADR 0612) — like the roles: the server checks the role. */
function AppPapierkorbPage() {
  return (
    <div className="flex flex-col">
      <VerwaltungRahmen bereich="papierkorb" />
      <AppPapierkorb />
    </div>
  );
}

const appPapierkorbRoute = createRoute({
  getParentRoute: () => appSlugRoute,
  path: 'admin/papierkorb',
  component: AppPapierkorbPage,
});

// Redirects of the dropped addresses (ADR 0098, ADR 0434) — the table `UMGEZOGEN` and its
// routes live in `weiterleitungen.ts`; each row points directly to today's address.
const movedAdminRoutes = weiterleitungsRouten(appSlugRoute);

function PageView() {
  const { t } = useTranslation();
  const params = useParams({ strict: false }) as { appSlug?: string; pageSlug?: string };
  // URL query → runtime `params` (deep linking, URL filters, edit flow). Reactive via useLocation.
  const location = useLocation();
  const searchParams = Object.fromEntries(
    new URLSearchParams((location as { searchStr?: string }).searchStr ?? window.location.search)
  );
  const { data: appsData } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
  });
  const app = appsData?.data.find((a) => a.slug === params.appSlug);
  if (!appsData)
    return <div className="text-sm text-gray-400 dark:text-gray-500">{t('common.loading')}</div>;
  if (!app) return <KeinZugang />;
  if (!params.pageSlug)
    return <div className="text-sm text-red-500 dark:text-red-400">{t('shell.pageNotFound')}</div>;
  return (
    <PageRenderer appId={app.id} pageSlug={params.pageSlug} params={searchParams} announceHelp />
  );
}

const pageSlugRoute = createRoute({
  getParentRoute: () => appSlugRoute,
  path: '/$pageSlug',
  component: PageView,
});

// Core administration in the Administration (ADR 0452): for each entry of the section “KI & Wissen” an
// app-less instance address; the former address `/core-console[/<seite>]` redirects there. Both
// before `/$appSlug` — fixed paths win anyway, the order tells the reader too.
const bestandteilRouten = bestandteilEintragRouten(authRoute);
const coreConsoleWeiterleitung = coreConsoleRouten(authRoute);
const entfalleneEintraege = entfallenerEintragRouten(authRoute);

// ── Route tree ────────────────────────────────────────────────────────────────
const routeTree = rootRoute.addChildren([
  loginRoute,
  geraetRoute,
  geraetEinrichtenRoute,
  publicAppRoute,
  publicAppPageRoute,
  connectorOAuthCallbackRoute,
  adminRoute.addChildren([
    adminIndexRoute,
    adminAppPagesRoute,
    adminEditorRoute,
    adminAushangRoute,
  ]),
  authRoute.addChildren([
    indexRoute,
    adminGlobalAppsRoute,
    adminGlobalOperationsRoute,
    adminGlobalSettingsRoute,
    adminGlobalConnectionsRoute,
    adminGlobalKiModelleRoute,
    adminGlobalBenachrichtigungenRoute,
    adminGlobalOverviewRoute,
    adminGlobalBuildingBlocksRoute,
    adminGlobalWorkflowsRoute.addChildren([
      adminGlobalWorkflowsIndexRoute,
      adminGlobalWorkflowBuilderRoute,
    ]),
    ...bestandteilRouten,
    ...coreConsoleWeiterleitung,
    ...entfalleneEintraege,
    helpCenterRoute,
    shareTargetRoute,
    oauthZustimmungRoute,
    aufsichtRoute,
    heuteRoute,
    agentenRoute,
    templatesRoute,
    setupRoute,
    appSlugRoute.addChildren([
      appIndexRoute,
      appHelpCenterRoute,
      appTemplatesRoute,
      appPageBuilderRoute.addChildren([appPageBuilderIndexRoute, appPageBuilderPageRoute]),
      appAdminActionsRoute.addChildren([appAdminActionsIndexRoute, appAdminActionBuilderRoute]),
      appAdminOverviewRoute,
      appAdminDataRoute,
      appAdminSchemaRoute,
      appAdminIntegrationsRoute,
      appAdminReportsRoute.addChildren([appAdminReportsIndexRoute, appAdminReportBuilderRoute]),
      appAdminAccessRoute,
      appRollenRoute,
      appPapierkorbRoute,
      ...movedAdminRoutes,
      pageSlugRoute,
    ]),
  ]),
]);

/** An address no route knows — TanStack's own default says “Not Found” in English (AP12). */
function RouteNotFound() {
  const { t } = useTranslation();
  return (
    <div className="p-4 text-sm text-red-500 dark:text-red-400">{t('shell.pageNotFound')}</div>
  );
}

export const router = createRouter({
  routeTree,
  defaultErrorComponent: RouteErrorFallback,
  defaultNotFoundComponent: RouteNotFound,
});

declare module '@tanstack/react-router' {
  interface Register {
    router: typeof router;
  }
}

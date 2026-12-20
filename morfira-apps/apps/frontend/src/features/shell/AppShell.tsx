import { Link, Outlet, useParams, useNavigate, useLocation } from '@tanstack/react-router';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  Menu,
  Bot,
  MessageCircleQuestion,
  MoreHorizontal,
  ScanSearch,
  Search,
  Sparkles,
  Users,
} from 'lucide-react';
import type { Application, AppNavResponse } from '@morfira/types';
import { useAuthStore } from '../../stores/auth-store.js';
import { useAnsichtStore, useIstAdmin } from '../../stores/ansicht-store.js';
import { useThemeStore } from '../../stores/theme-store.js';
import { useInspectStore } from '../../stores/inspect-store.js';
import { useBestandteilStore } from '../../stores/bestandteil-store.js';
import { belegteLaenge } from '../../stores/diagnose-schublade.js';
import { useAiAssistantStore } from '../../stores/ai-assistant-store.js';
import { api } from '../../lib/api-client.js';
import {
  SidebarSwitcher,
  WideSidebarSwitcher,
  DropdownSwitcher,
  TabsSwitcher,
  type AppSwitcherMode,
} from './AppSwitcherModes.js';
import { pickStartApp } from './start-app.js';
import { einstiegsOrt } from './fester-einstieg.js';
import FesterEinstieg from './FesterEinstieg.js';
import SystemMarke, { markenBild } from './SystemMarke.js';
import { AppNav } from './AppNav.js';
import { AnsichtAlsKnopf, AnsichtBanner } from './AnsichtAls.js';
import {
  einstiegsZeileClass,
  menueFussClass,
  kopfTitelClass,
  moreToolsClass,
  navColumnClass,
  TEXTUR_FLAECHE,
  nurUnterhalbClass,
  type MenueAb,
  switcherWrapClass,
  rahmenFlaecheClass,
} from './mobile-nav.js';
import { HilfeMenue } from './HilfeMenue.js';
import { KontoMenue } from './KontoMenue.js';
import { istApple } from './kopfzeile.js';
import UserInfoModal from './UserInfoModal.js';
import SessionInfoModal from '../session-info/SessionInfoModal.js';
import PageHelpDialog from '../help/PageHelpDialog.js';
import { usePageHelpStore } from '../../stores/page-help-store.js';
import { AiAssistantPanel } from './AiAssistantPanel.js';
import { UserAssistantPanel } from '../assistant/UserAssistantPanel.js';
import { useAssistantSources } from '../assistant/use-assistant-views.js';
import { useUserAssistantStore } from '../../stores/user-assistant-store.js';
import { useMeinAssistentStore } from '../../stores/mein-assistent-store.js';
import { assistentKnoepfe } from './assistent-knoepfe.js';
import { MeinAssistentPanel } from '../mein-assistent/MeinAssistentPanel.js';
import { assistentApi } from '../mein-assistent/api.js';
import CommandPalette from './CommandPalette.js';
import { useSitzungsLeerlauf } from './geraet-leerlauf.js';
import { NotificationBell } from '../notifications/NotificationBell.js';
import { AufsichtKnopf } from '../aufsicht/AufsichtKnopf.js';
import { HeuteKnopf } from '../heute/HeuteKnopf.js';
import { RunProgressToasts } from '../notifications/RunProgressToasts.js';
import { nachruecken } from '../notifications/toast-ton.js';
import { useNotificationsConnection } from '../notifications/use-notifications.js';
import { subscribeSseMessages } from '../notifications/notifications-store.js';
import { useDiagnosticsStore } from '../../stores/diagnostics-store.js';
import { getTraceSnapshot, noteTrace, wertKurz } from '../../stores/page-trace.js';
import { getPageInspect } from '../../stores/page-inspect.js';
import { hinweiseFuerSeite } from '../diagnose/hinweise.js';
import { attachTraceConsole } from '../page-viewer/inspect-logger.js';
import DiagnosePanel from '../diagnose/DiagnosePanel.js';
import {
  appearanceStyle,
  safeLogoUrl,
  safeLogoSrc,
  cascadeColorScheme,
  shellStyle,
  shellTexturVon,
} from './theme-vars.js';
import {
  OptikGenerationBereich,
  SEITENGRUND,
  optikGenerationAttribut,
  shellOptikGeneration,
} from './optik-generation.js';
import type { AppThemeInput } from './theme-vars.js';
import { stylesheetGeltungsbereich, useAppearanceStylesheet } from './use-appearance-stylesheet.js';
import {
  VerwaltungsModusKontext,
  VerwaltungsUmfeldKontext,
  type VerwaltungsUmfeld,
  verwaltungsEinstiege,
  verwaltungsModusAusPfad,
} from '../verwaltung/modus.js';
import type { VerwaltungsRechte } from '../verwaltung/register.js';
import { rueckwegApp, useGemerkteApp } from '../verwaltung/rueckweg.js';
import { anwenderApps, festeEinstiege, kundenApps } from '../shared/anwender-apps.js';
import { appAnzeigeName } from '../shared/app-name.js';
import { betriebZahl, useNavStatus } from '../verwaltung/use-nav-status.js';
import VerwaltungNav from '../verwaltung/VerwaltungNav.js';
import {
  InstanzEinstieg,
  VerwaltenKnopf,
  VerwaltungKopfTitel,
  VerwaltungSchliessenKnopf,
} from '../verwaltung/VerwaltungEinstiege.js';
import { applyLocalePreferences, type LocalePreferences } from '../../lib/locale-preferences.js';
import { useRegionalStore } from '../../lib/format-locale.js';

interface Branding {
  logoUrl: string | null;
  title: string | null;
  appSwitcher: AppSwitcherMode;
  /** Instance-wide appearance default (ADR 0091); `null` as long as nothing is set. */
  appearance: AppThemeInput | null;
  /** Identifier of the start app (ADR 0352); `null` = first app in the list. */
  startApp: number | null;
  /** Instance default language and the person's own choice (ADR 0589), region and currency (ADR 0590). */
  locale?: LocalePreferences & { region?: string; currency?: string };
}

/** An icon button of the header bar; when switched on (panel open, mode on) it is blue. */
function toolClass(aktiv: boolean): string {
  return [
    'inline-flex h-7 w-7 items-center justify-center rounded transition-colors',
    aktiv
      ? 'bg-blue-600 text-white'
      : 'text-kopf-symbol-leise hover:bg-kopf-hover hover:text-kopf-text',
  ].join(' ');
}

interface Features {
  ai: boolean;
  publicApps: boolean;
  fileUploads: boolean;
  skills: boolean;
}

export default function AppShell() {
  const { t, i18n } = useTranslation();
  useNotificationsConnection();
  const params = useParams({ strict: false }) as { appSlug?: string; pageSlug?: string };
  const { pathname, search } = useLocation();
  const user = useAuthStore((s) => s.user);
  // In the “Ansehen als Rolle” (view as role) preview (ADR 0334) the shell shows no admin tools.
  const istAdmin = useIstAdmin();
  const logout = useAuthStore((s) => s.logout);
  // A person on a shared device (ADR 0328): “Person wechseln” (switch person) instead of signing out,
  // and after ten minutes of silence back to the selection.
  const amGeraet = !!user?.dev;
  // … and everyone else after the limit of the instance (ADR 0616).
  useSitzungsLeerlauf();
  const navigate = useNavigate();
  const inspectEnabled = useInspectStore((s) => s.enabled);
  const toggleInspect = useInspectStore((s) => s.toggle);
  const diagnoseSichtbar = useInspectStore((s) => s.panelOpen);
  const diagnoseOffen = useInspectStore((s) => s.panelExpanded);
  const diagnoseHoehe = useInspectStore((s) => s.panelHeightVh);
  const [userModalOpen, setUserModalOpen] = useState(false);
  // Menu on narrow screens (ADR 0191); a page change closes it again.
  const [navOffen, setNavOffen] = useState(false);
  // Tools behind “Mehr” (More) on the phone (ADR 0194) — they also close on a page change.
  const [mehrOffen, setMehrOffen] = useState(false);
  useEffect(() => {
    setNavOffen(false);
    setMehrOffen(false);
  }, [pathname]);
  const [sessionModalOpen, setSessionModalOpen] = useState(false);
  // The end-user help of the displayed page — the PageRenderer reports it (ADR 0364).
  const pageHelp = usePageHelpStore((s) => s.help);
  const pageHelpOpen = usePageHelpStore((s) => s.open);
  const setPageHelpOpen = usePageHelpStore((s) => s.setOpen);
  // Panel state in the shared store: “Mit KI analysieren” (analyze with AI) entry points (test run,
  // problems panel, monitoring) open the panel from outside the shell (ADR 0084).
  const aiPanelOpen = useAiAssistantStore((s) => s.open);
  const setAiPanelOpen = useAiAssistantStore((s) => s.setOpen);
  const userAssistantOpen = useUserAssistantStore((s) => s.open);
  const setUserAssistantOpen = useUserAssistantStore((s) => s.setOpen);
  const meinAssistentOpen = useMeinAssistentStore((s) => s.open);
  const setMeinAssistentOpen = useMeinAssistentStore((s) => s.setOpen);
  const [paletteOpen, setPaletteOpen] = useState(false);
  const suchTaste = istApple(navigator.userAgent) ? '⌘K' : t('palette.shortcut');

  // Command palette (⌘K / Ctrl+K). Registered on the shell and not in the palette itself, so that
  // the shortcut also works while the palette is closed (it then renders nothing). `preventDefault`
  // keeps the browser default (search bar) away.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === 'k') {
        e.preventDefault();
        setPaletteOpen((o) => !o);
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /**
   * SSE messages into trace **and** ring buffer (ADR 0141; finding B3).
   *
   * Until now only the **name** went into the ring buffer — without payload, without `runId`, and
   * `source` was never set although the field existed. “Did something arrive?” was thereby
   * answerable, “what arrived?” was not.
   */
  useEffect(
    () =>
      subscribeSseMessages((msg) => {
        const at = new Date().toISOString();
        useDiagnosticsStore.getState().noteEvent({ at, name: msg.event, source: 'sse' });
        const daten = msg.data as { runId?: number; name?: string; title?: string } | undefined;
        const kurz = [daten?.name, daten?.title].filter(Boolean).join(' · ');
        noteTrace({
          kind: 'sse',
          ref: msg.event,
          at,
          detail: kurz || wertKurz(msg.data),
          ...(typeof daten?.runId === 'number' ? { runId: daten.runId } : {}),
        });
      }),
    []
  );

  /**
   * A **read-only** handle on trace and notices for the test bench (ADR 0146, building block 8c).
   *
   * The browser level of the test bench (ADR 0139) drives the user's path and so far saw only what
   * is on the screen. A test case whose cause stands **only in the trace** — an element hidden by
   * a rule, a reload without result, a click without effect — could not be formulated that way.
   *
   * Admins only and read-only: two functions that return the current state. They change nothing and
   * exist for nobody else.
   */
  useEffect(() => {
    if (!user?.isAdmin) return;
    const w = window as unknown as Record<string, unknown>;
    w['__morfiraTrace'] = () => [...getTraceSnapshot()];
    w['__morfiraHinweise'] = () => hinweiseFuerSeite(getPageInspect(), getTraceSnapshot());
    return () => {
      delete w['__morfiraTrace'];
      delete w['__morfiraHinweise'];
    };
  }, [user?.isAdmin]);

  // The console output of the trace runs only in inspection mode and only for admins (E5).
  const inspektionAktiv = istAdmin && inspectEnabled;
  useEffect(() => {
    if (!inspektionAktiv) return;
    return attachTraceConsole();
  }, [inspektionAktiv]);

  // The diagnostics drawer lies fixed above the bottom edge; the page area keeps as much free below
  // as it occupies (ADR 0188). Without that, the last third of the page was unreachable with the
  // window open, and a work surface (ADR 0187) reached behind the drawer.
  const diagnoseReserve = belegteLaenge({
    sichtbar: inspektionAktiv && diagnoseSichtbar,
    aufgeklappt: diagnoseOffen,
    hoeheVh: diagnoseHoehe,
  });
  // Likewise a standing message at the bottom right (warning/error of a run): it used to lie above
  // the buttons at the bottom page edge and swallowed clicks.
  const [meldungsReserve, setMeldungsReserve] = useState(0);
  const hauptbereich = useRef<HTMLElement>(null);
  const reserveVorher = useRef(0);
  // If the end of the page was in view, it moves up by the new space — otherwise the button at the
  // bottom edge would stay covered until one scrolls on one's own.
  useLayoutEffect(() => {
    const el = hauptbereich.current;
    const zuwachs = meldungsReserve - reserveVorher.current;
    reserveVorher.current = meldungsReserve;
    if (el) el.scrollTop += nachruecken(el, zuwachs);
  }, [meldungsReserve]);
  const unterReserve = [diagnoseReserve, meldungsReserve > 0 ? `${meldungsReserve}px` : '']
    .filter(Boolean)
    .join(' + ');

  /**
   * The page change in the trace. Without it, the timeline holds a chain of events whose first half
   * belongs to an entirely different page.
   */
  useEffect(() => {
    noteTrace({ kind: 'nav', ref: pathname, detail: `Navigation → ${pathname}` });
  }, [pathname]);

  const { data: appsData } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    staleTime: 60_000,
  });

  const apps = useMemo(() => appsData?.data ?? [], [appsData]);
  const currentApp = apps.find((a) => a.slug === params.appSlug);
  // Bar and switcher show the customer's apps (ADR 0452, 0453): the Core administration lives in
  // the Administration, Knowledge has a fixed entry set apart from it. Start app and return path
  // take what users reach (with Knowledge). The app of the address still resolves against the full
  // list — otherwise the app's administration (`/<app>/admin/…`) would not find its built-in part.
  const leistenApps = useMemo(() => kundenApps(apps), [apps]);
  const erreichbareApps = useMemo(() => anwenderApps(apps), [apps]);
  const einstiegsApps = useMemo(() => festeEinstiege(apps), [apps]);
  // Built-in parts of Morfira (ADR 0450) for the runtime building blocks that do not query themselves.
  const setzeBestandteile = useBestandteilStore((s) => s.setzeKuerzel);
  useEffect(() => {
    setzeBestandteile(apps.filter((a) => a.systemKey).map((a) => a.slug));
  }, [apps, setzeBestandteile]);

  // The most recently opened app of this tab — the return path from the instance level, which no
  // longer carries an app in the address (ADR 0434, `rueckweg.ts`). Only a resolved app is
  // remembered: an unknown short name in the address is no place one wants to return to.
  const gemerkteAppId = useGemerkteApp((s) => s.appId);
  const merkeApp = useGemerkteApp((s) => s.merke);
  useEffect(() => {
    if (currentApp) merkeApp(currentApp.id);
  }, [currentApp, merkeApp]);

  // The preview applies to one app (ADR 0334): whoever leaves it sees with their own eyes again.
  const ansicht = useAnsichtStore((s) => s.ansicht);
  const beendeAnsicht = useAnsichtStore((s) => s.beende);
  const queryClient = useQueryClient();
  useEffect(() => {
    if (ansicht && appsData && currentApp?.id !== ansicht.appId) {
      beendeAnsicht();
      void queryClient.resetQueries();
    }
  }, [ansicht, appsData, currentApp?.id, beendeAnsicht, queryClient]);

  // Cross-app branding (instance-wide) for the upper left header corner (see “App-übergreifend”).
  const { data: branding, isError: brandingFehlt } = useQuery({
    queryKey: ['branding'],
    queryFn: () => api.get<{ data: Branding }>('/api/branding'),
    select: (r) => r.data,
    staleTime: 60_000,
  });
  // Language (ADR 0589): the person's choice on the server wins over this browser; without one, the
  // instance default applies only if the browser speaks no supported language.
  const sprachDefault = branding?.locale?.default;
  const sprachWahl = branding?.locale?.user;
  useEffect(() => {
    if (sprachDefault !== undefined)
      applyLocalePreferences({ default: sprachDefault, user: sprachWahl });
  }, [sprachDefault, sprachWahl]);
  // Region and currency of the instance (ADR 0590): how dates, numbers and amounts look.
  const setRegional = useRegionalStore((s) => s.setRegional);
  const region = branding?.locale?.region;
  const waehrung = branding?.locale?.currency;
  useEffect(() => {
    if (region !== undefined || waehrung !== undefined) setRegional({ region, currency: waehrung });
  }, [region, waehrung, setRegional]);
  const systemLogo = safeLogoSrc(branding?.logoUrl);
  // Presentation of the app selection (instance-wide). While the branding loads, the previous mode
  // applies — a layout jump after the first fetch would be more unsettling than a tile bar that
  // stands a blink too long.
  const switcherMode: AppSwitcherMode = branding?.appSwitcher ?? 'sidebar';

  // Instance-wide feature/module switches — the shell hides UI when a module is switched off
  // (the actual enforcement is server-side). Default “on” as long as the value is not loaded.
  const { data: features } = useQuery({
    queryKey: ['features'],
    queryFn: () => api.get<{ data: Features }>('/api/features'),
    select: (r) => r.data,
    staleTime: 60_000,
  });
  const aiEnabled = features?.ai ?? true;

  // The user assistant exists only if it can do something: read released views (ADR 0099), search
  // in Knowledge (ADR 0159) — the Knowledge app has not a single view, its value is notes — or run
  // the pages' actions for this user (ADR 0253).
  const { data: assistantQuellen } = useAssistantSources(currentApp?.id, aiEnabled && !!user);
  const assistantAvailable =
    aiEnabled &&
    !!currentApp &&
    ((assistantQuellen?.views.length ?? 0) > 0 ||
      assistantQuellen?.knowledge === true ||
      (assistantQuellen?.actions ?? 0) > 0);

  // My assistant (ADR 0547) belongs to the person, not the app: the same button on every page. It is
  // visible if the operator allows it — and always for admins, because that is where they switch it on.
  const { data: assistentEinstellung } = useQuery({
    queryKey: ['mein-assistent', 'erlaubt'],
    queryFn: () => assistentApi.einstellungen(),
    enabled: aiEnabled && !!user,
    staleTime: 60_000,
  });
  // Which buttons, and whether the bar offers the scope “this app” (§ 8h, E44 a′, ADR 0605).
  const knoepfe = assistentKnoepfe({
    aiEnabled,
    angemeldet: !!user,
    istAdmin,
    erlaubt: assistentEinstellung?.erlaubt === true,
    appAssistentKann: assistantAvailable,
  });
  const meinAssistentSichtbar = knoepfe.meinAssistent;
  // “Heute” (Today) (ADR 0548) computes without a model but belongs to the assistant: where the
  // operator allows it — and always for admins. The server checks the same.
  const heuteSichtbar = !!user && (assistentEinstellung?.erlaubt === true || istAdmin);
  const appAssistentKnopf = knoepfe.appAssistent;

  // `/` opens the start app (ADR 0352) — only on exactly this path, so that app-independent pages
  // (the instance administration, `/setup`) are not redirected away, and not with `?auswahl`: that is
  // the app overview opened by “Alle Apps” (All apps). It waits for the branding, otherwise it would
  // go into the first app before the branding arrives; if that fails, the previous way applies.
  const appAuswahl = (search as { auswahl?: unknown }).auswahl === true;
  useEffect(() => {
    if (pathname !== '/' || params.appSlug || appAuswahl) return;
    if (branding === undefined && !brandingFehlt) return;
    // Without a customer app, whoever creates no apps lands in Knowledge (ADR 0453); an instance
    // admin then sees the start screen with the ways to the first own app.
    const start = pickStartApp(branding?.startApp, erreichbareApps, istAdmin ? [] : einstiegsApps);
    if (start) void navigate({ to: '/$appSlug', params: { appSlug: start.slug }, replace: true });
  }, [
    erreichbareApps,
    einstiegsApps,
    istAdmin,
    params.appSlug,
    pathname,
    appAuswahl,
    branding,
    brandingFehlt,
    navigate,
  ]);

  // Appearance (ADR 0007/0091): the cascade instance → app as validated CSS custom
  // properties on the scope wrapper — the documented exception to the Tailwind-only rule 19.
  // An app switch switches the look, and the active color scheme goes in too: the tokens are an
  // inline value and cannot carry a `.dark` variant, so they are recomputed on switching.
  const theme = useThemeStore((s) => s.theme);
  // The shell takes its color from the instance, not from the app (ADR 0538): a set of its own
  // next to the app's.
  const themeVars = {
    ...appearanceStyle(branding?.appearance, currentApp?.meta.theme, theme),
    ...shellStyle(branding?.appearance, theme),
  };
  const logoUrl = safeLogoUrl(currentApp?.meta.theme);
  // Per-app image, centered in the header (a field of its own next to the app logo on the left).
  const headerImage = safeLogoSrc(currentApp?.meta.theme?.headerImageUrl);

  // The color scheme from the cascade is a default suggestion — applyAppDefault ignores it as soon
  // as the user has switched dark mode themselves (the global switch always wins).
  const applyAppDefault = useThemeStore((s) => s.applyAppDefault);
  const appScheme = cascadeColorScheme(branding?.appearance, currentApp?.meta.theme);

  /**
   * Administration as a mode of its own of the sidebar (ADR 0432): it follows solely from the address
   * — the shell computes it once and passes it as context to the pages (level badge of the
   * `AdminPageShell`). The sidebar shows either the app's pages or the Administration.
   */
  const modus = useMemo(() => verwaltungsModusAusPfad(pathname), [pathname]);

  /**
   * The scope for the released stylesheet (ADR 0095) — **not** in administration mode. That is the
   * lockout protection and at the same time decision E4: a stylesheet can make the interface
   * unusable; the screen that switches it off again (Settings → Appearance, under `admin-global/`)
   * must therefore not lie in its box. Until ADR 0432 a text comparison on `/admin/` decided — it
   * left exactly this screen in the app's box. The appearance tokens still apply here — they are
   * checked values, not free CSS.
   */
  const scopeSlug = stylesheetGeltungsbereich(modus, currentApp?.slug);
  useAppearanceStylesheet(scopeSlug);
  // The appearance generation (ADR 0474): the app's; in administration mode 1 — the same boundary as above.
  const optikGen = shellOptikGeneration(modus !== null, currentApp?.meta.theme);
  // From generation 2 on, the menu collapses up to `lg` — on a tablet held upright the width
  // belongs to the page (GL9).
  const menueAb: MenueAb = optikGen >= 2 ? 'lg' : 'md';
  useEffect(() => {
    applyAppDefault(appScheme);
  }, [appScheme, applyAppDefault]);
  const ebeneInstanz = modus?.ebene === 'instanz';
  // `verwalten` from `/nav` (ADR 0333) — the same cache entry as the app's menu.
  const { data: appNavDaten } = useQuery({
    queryKey: ['app-nav', currentApp?.id, i18n.language],
    queryFn: () => api.get<AppNavResponse>(`/api/apps/${currentApp!.id}/nav`),
    staleTime: 30_000,
    enabled: currentApp !== undefined,
  });
  const rechte: VerwaltungsRechte = {
    istAdmin,
    darfAppVerwalten: istAdmin || appNavDaten?.verwalten === true,
    // Built-in part of Morfira (ADR 0450): menu and overview show only what remains to the operator.
    istBestandteil: !!currentApp?.systemKey,
  };
  // Without an app (instance level) without `appId`: the operations count is instance-wide and stays;
  // the access requests then count across all apps — on this level they belong to no entry.
  const navStatus = useNavStatus(currentApp?.id, istAdmin);
  // Where “Zurück” (Back) and “Diese App” (This app) lead: app of the address → remembered app →
  // start app → none.
  const rueckApp = useMemo(
    () =>
      rueckwegApp(
        { adresse: params.appSlug ?? null, gemerkt: gemerkteAppId, startApp: branding?.startApp },
        apps,
        erreichbareApps
      ),
    [params.appSlug, gemerkteAppId, branding?.startApp, apps, erreichbareApps]
  );
  const einstiege = verwaltungsEinstiege(
    modus,
    params.appSlug ?? null,
    rechte,
    rueckApp?.slug ?? null
  );
  // “Verwalten” (Manage) only once the app is resolved — before that the button would sit on an
  // earlier short name.
  const verwaltenZiel = currentApp ? einstiege.verwalten : null;
  const instanzZiel = einstiege.instanz;
  const zurAppZiel = einstiege.zurueck ?? '/';
  // On the instance level no app is marked (gap L2) — the pages belong to none.
  const markierteApp = ebeneInstanz ? undefined : params.appSlug;
  const appLeiste = switcherMode === 'sidebar' || switcherMode === 'sidebar-wide';
  const offeneBetriebspunkte = betriebZahl(navStatus);
  const menueSpalte = !!currentApp || switcherMode === 'dropdown' || modus !== null;
  // The fixed entry of Knowledge (ADR 0453): one place per mode, active in Knowledge (also in its
  // administration “Diese App” — like an app tile), never on the instance level. Since ADR 0472 it
  // stands at the bottom above “Instanz verwalten” (Manage instance); top left the bar carries the
  // instance mark.
  const einstiegOrt = einstiegsOrt(switcherMode);
  const festerEinstieg = (variante: 'kachel' | 'breit' | 'reiter' | 'zeile') =>
    einstiegsApps.length > 0
      ? einstiegsApps.map((app) => (
          <FesterEinstieg
            key={app.id}
            app={app}
            aktiv={app.slug === markierteApp}
            variante={variante}
          />
        ))
      : null;
  // The foot of the app bar (ADR 0472): Knowledge, below it the instance icon — `null` if neither
  // is there for this person (otherwise an empty line would sit at the foot).
  const leistenFuss = (variante: 'kachel' | 'breit') => {
    const wissen = einstiegOrt.leiste ? festerEinstieg(einstiegOrt.leiste) : null;
    if (!wissen && !instanzZiel) return null;
    return (
      <>
        {wissen}
        {instanzZiel && (
          <InstanzEinstieg
            ziel={instanzZiel}
            aktiv={ebeneInstanz}
            zahl={offeneBetriebspunkte}
            variante={variante}
          />
        )}
      </>
    );
  };
  // The foot of the menu column in the modes without an app bar: the same order as rows.
  const spaltenEinstieg =
    einstiegOrt.spalte && einstiegsApps.length > 0 ? einstiegOrt.spalte : null;
  const spaltenInstanz = !appLeiste && !!instanzZiel;
  const spaltenFuss = menueFussClass(spaltenEinstieg, spaltenInstanz);
  const instanzName = branding?.title ?? 'Morfira';
  // Permissions, return-path app and instance name for the administration pages (overview ADR 0433,
  // app-bound building blocks ADR 0434) — the same values the menu and entries are computed from,
  // so that tiles and menu never drift apart.
  // `istBestandteil` belongs here: without it, the overview “Diese App” (This app) of a built-in part
  // (Knowledge) showed tiles for page builder, actions and reports that the menu next to it rightly
  // left out (ADR 0450; found with ADR 0453).
  const darfAppVerwaltenWert = rechte.darfAppVerwalten;
  const istBestandteilWert = rechte.istBestandteil === true;
  const umfeld = useMemo<VerwaltungsUmfeld>(
    () => ({
      rechte: {
        istAdmin,
        darfAppVerwalten: darfAppVerwaltenWert,
        istBestandteil: istBestandteilWert,
      },
      rueckApp,
      instanzName,
    }),
    [istAdmin, darfAppVerwaltenWert, istBestandteilWert, rueckApp, instanzName]
  );

  return (
    <div
      // The ground is the frame (ADR 0538); the content surface within it carries the page ground.
      className="flex h-screen overflow-hidden bg-shell-rahmen bg-(image:--shell-verlauf) bg-fixed font-[var(--app-font,inherit)]"
      style={themeVars}
      // The anchor for everything that later has to be scoped to **this** app — first of all the
      // released stylesheet from phase 5. It costs nothing and is the place where a scoped selector
      // can take effect at all (spike V7).
      data-app-scope={scopeSlug}
      // From which width the frame applies — the same as from which the menu column is fixed (index.css).
      data-shell-rahmen={menueAb}
      // The texture of the menu column (ADR 0541); the pattern color comes with `shellStyle`.
      data-shell-textur={shellTexturVon(branding?.appearance)}
      // The appearance generation for tokens; behavior reads it via the context around the pages.
      {...optikGenerationAttribut(optikGen)}
    >
      {(switcherMode === 'sidebar' || switcherMode === 'sidebar-wide') && (
        <div className={switcherWrapClass(navOffen, menueAb)}>
          {switcherMode === 'sidebar' ? (
            <SidebarSwitcher
              apps={leistenApps}
              currentAppSlug={markierteApp}
              marke={<SystemMarke logo={systemLogo} variante="kachel" />}
              fuss={leistenFuss('kachel')}
            />
          ) : (
            <WideSidebarSwitcher
              apps={leistenApps}
              currentAppSlug={markierteApp}
              marke={<SystemMarke logo={systemLogo} variante="breit" />}
              fuss={leistenFuss('breit')}
            />
          )}
        </div>
      )}
      {navOffen && (
        <button
          type="button"
          aria-label={t('shell.closeMenu')}
          onClick={() => setNavOffen(false)}
          className={`fixed inset-0 z-30 bg-black/40 ${nurUnterhalbClass(menueAb)}`}
        />
      )}

      {/* Above the page menu stands the name of the installation; a click leads to the start screen.
          The system logo (without one of its own, the Morfira mark) stands at the far left — with an
          app bar at the top of it (ADR 0472), without a bar here before the name. In dropdown mode
          the same block additionally carries the app selection, so that both form one column. */}
      {menueSpalte && (
        <div className={navColumnClass(navOffen, menueAb)} data-verwaltung-ebene={modus?.ebene}>
          <div aria-hidden data-shell-textur-flaeche className={TEXTUR_FLAECHE} />
          <div className="flex h-12 items-center border-b border-shell-oben px-4">
            <Link to="/" className="flex min-w-0 items-center gap-2" title={t('shell.toStart')}>
              {!appLeiste && (
                <img
                  src={markenBild(systemLogo)}
                  alt=""
                  className="h-6 w-auto shrink-0"
                  data-testid="menue-spalte-marke"
                />
              )}
              <span className="truncate text-sm font-semibold text-shell-titel">
                {branding?.title ?? 'Morfira'}
              </span>
            </Link>
          </div>
          {switcherMode === 'dropdown' && (
            <DropdownSwitcher apps={leistenApps} currentAppSlug={markierteApp} />
          )}
          {modus ? (
            <VerwaltungNav
              modus={modus}
              rechte={rechte}
              rueckApp={rueckApp}
              navStatus={navStatus}
            />
          ) : (
            currentApp && (
              // `key` per app: collapse state and “already touched” belong to the app. Without it,
              // both traveled along on an app switch, and the second app started without its configuration.
              <AppNav
                key={currentApp.id}
                app={currentApp}
                currentPageSlug={params.pageSlug}
                embedded
                showAllAppsLink={switcherMode === 'none'}
              />
            )
          )}
          {/* Without an app bar (modes `dropdown`, `tabs`, `none`) Knowledge and the instance icon sit
              at the foot of the menu column (ADR 0432 spike V3, ADR 0472) — otherwise the instance level
              would be reachable only via “Verwalten” (Manage) and the switcher. In mode `tabs`, Knowledge
              stands from `md` as a tab in the header bar and here only in the phone overlay (ADR 0453). */}
          {spaltenFuss && (
            <div className={spaltenFuss}>
              {spaltenEinstieg && (
                <div
                  className={einstiegsZeileClass(spaltenEinstieg)}
                  data-testid="menue-spalte-einstieg"
                >
                  {festerEinstieg('zeile')}
                </div>
              )}
              {spaltenInstanz && instanzZiel && (
                <InstanzEinstieg
                  ziel={instanzZiel}
                  aktiv={ebeneInstanz}
                  zahl={offeneBetriebspunkte}
                  variante="zeile"
                />
              )}
            </div>
          )}
        </div>
      )}

      <div className="flex-1 flex flex-col overflow-hidden" data-verwaltung-ebene={modus?.ebene}>
        {/* `@container/kopf`: how much the tools on the right show depends on the width of the
            header bar, not of the window — app bar and menu column take 0 to 450 px depending on the
            mode. The title on the left has priority (ADR 0432): below 48rem the search stands only as
            an icon, below 64rem “Verwalten”/“Verwaltung schließen” stand without a label. */}
        <header
          data-shell-kopf
          className="@container/kopf relative bg-kopf-flaeche border-b border-kopf-grenze px-3 md:px-6 h-12 flex items-center justify-between gap-4 shrink-0"
        >
          {/* At the freed-up place now stands the header image of the app (before: absolutely
              centered, which looked off with wide tool bars). */}
          <span className="flex min-w-7 items-center gap-2 text-sm font-medium text-kopf-titel">
            {menueSpalte && (
              <button
                type="button"
                onClick={() => setNavOffen((o) => !o)}
                aria-expanded={navOffen}
                aria-label={t('shell.openMenu')}
                title={t('shell.openMenu')}
                className={`inline-flex h-7 w-7 shrink-0 items-center justify-center rounded text-kopf-symbol hover:bg-kopf-hover ${nurUnterhalbClass(menueAb)}`}
              >
                <Menu className="h-4 w-4" />
              </button>
            )}
            {/* In administration mode the header bar names mode and level (ADR 0432); the app's image
                belongs to its pages, its logo only to the app level. */}
            {!modus && headerImage && (
              <img src={headerImage} alt="" className="max-h-8 w-auto shrink-0" />
            )}
            {!ebeneInstanz && logoUrl && (
              <img src={logoUrl} alt="" className="h-6 w-auto shrink-0" />
            )}
            {modus ? (
              <VerwaltungKopfTitel
                modus={modus}
                appName={currentApp ? appAnzeigeName(currentApp, t) : undefined}
                instanzName={instanzName}
              />
            ) : (
              <span className={kopfTitelClass(switcherMode === 'tabs' && currentApp !== undefined)}>
                {currentApp ? appAnzeigeName(currentApp, t) : (branding?.title ?? 'Morfira')}
              </span>
            )}
          </span>

          {switcherMode === 'tabs' && (
            <TabsSwitcher
              apps={leistenApps}
              currentAppSlug={markierteApp}
              einstieg={einstiegOrt.kopf ? festerEinstieg('reiter') : null}
            />
          )}

          {/* Three zones (ADR 0338): search · build tools · help, bell, account. On the phone, search
              and build tools stand behind “Mehr” (More) (ADR 0194); from md the wrapper is `contents`. */}
          <div className="flex shrink-0 items-center gap-2 md:gap-3">
            <div className={moreToolsClass(mehrOffen)}>
              {user && (
                <button
                  onClick={() => setPaletteOpen(true)}
                  title={t('palette.open', { taste: suchTaste })}
                  aria-label={t('palette.open', { taste: suchTaste })}
                  data-testid="schnellsuche-feld"
                  className="inline-flex h-7 w-full items-center gap-2 rounded-lg border border-transparent bg-kopf-feld px-2 text-sm text-kopf-symbol-leise transition-colors hover:border-kopf-feld-kante hover:text-kopf-text md:w-7 md:justify-center md:px-0 @3xl/kopf:w-44 @3xl/kopf:justify-start @3xl/kopf:px-2 @6xl/kopf:w-60"
                >
                  <Search className="h-3.5 w-3.5 shrink-0" />
                  <span className="truncate md:hidden @3xl/kopf:inline">
                    {t('palette.placeholderShort')}
                  </span>
                  <kbd className="ml-auto hidden shrink-0 rounded bg-kopf-hover px-1 font-sans text-[10px] sm:inline md:hidden @3xl/kopf:inline">
                    {suchTaste}
                  </kbd>
                </button>
              )}
              {/* Build tools as one outlined block: this is a tool for building, not for
                  operating. An app manager without admin permission sees only “Ansehen als” (View as);
                  if the block stays empty, it disappears (`empty:hidden`). */}
              {(currentApp || istAdmin) && (
                <div
                  role="group"
                  aria-label={t('shell.buildTools')}
                  title={t('shell.buildTools')}
                  data-testid="bau-werkzeuge"
                  className="flex items-center gap-0.5 rounded-lg bg-kopf-feld p-0.5 empty:hidden"
                >
                  {/* The entry into the Administration and its exit (ADR 0432) — in the same place,
                      so that the way back lies where the way in lay. */}
                  {modus ? (
                    <VerwaltungSchliessenKnopf ziel={zurAppZiel} />
                  ) : (
                    verwaltenZiel && (
                      <VerwaltenKnopf
                        ziel={verwaltenZiel}
                        {...(istAdmin
                          ? {
                              zahl: navStatus?.openAccessRequests,
                              zahlLabel: t('nav.badgeAccessRequests', {
                                count: navStatus?.openAccessRequests ?? 0,
                              }),
                            }
                          : {})}
                      />
                    )
                  )}
                  {currentApp && !ebeneInstanz && <AnsichtAlsKnopf app={currentApp} />}
                  {istAdmin && aiEnabled && (
                    <button
                      onClick={() => setAiPanelOpen(!aiPanelOpen)}
                      aria-pressed={aiPanelOpen}
                      title={t('aiAssistant.open')}
                      aria-label={t('aiAssistant.open')}
                      className={toolClass(aiPanelOpen)}
                    >
                      <Sparkles className="h-4 w-4" />
                    </button>
                  )}
                  {istAdmin && (
                    <button
                      onClick={toggleInspect}
                      aria-pressed={inspectEnabled}
                      title={t('inspect.toggle')}
                      aria-label={t('inspect.toggle')}
                      className={toolClass(inspectEnabled)}
                    >
                      <ScanSearch className="h-4 w-4" />
                    </button>
                  )}
                </div>
              )}
            </div>
            {meinAssistentSichtbar && (
              <button
                onClick={() => setMeinAssistentOpen(!meinAssistentOpen)}
                aria-pressed={meinAssistentOpen}
                title={t('meinAssistent.oeffnen')}
                aria-label={t('meinAssistent.oeffnen')}
                data-testid="mein-assistent-knopf"
                className={toolClass(meinAssistentOpen)}
              >
                <Bot className="h-4 w-4" />
              </button>
            )}
            {appAssistentKnopf && (
              <button
                onClick={() => setUserAssistantOpen(!userAssistantOpen)}
                aria-pressed={userAssistantOpen}
                title={t('userAssistant.open')}
                aria-label={t('userAssistant.open')}
                className={toolClass(userAssistantOpen)}
              >
                <MessageCircleQuestion className="h-4 w-4" />
              </button>
            )}
            {user && (
              <HilfeMenue
                knopfClassName={toolClass(false)}
                onHilfe={() =>
                  void navigate(
                    params.appSlug
                      ? { to: '/$appSlug/help', params: { appSlug: params.appSlug } }
                      : { to: '/help' }
                  )
                }
                onSession={() => setSessionModalOpen(true)}
                onSeitenhilfe={pageHelp ? () => setPageHelpOpen(true) : undefined}
              />
            )}
            {amGeraet && (
              <button
                type="button"
                onClick={() => void logout()}
                title={t('geraet.switchPerson')}
                data-testid="geraet-person-wechseln"
                className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-2.5 py-1.5 text-sm font-medium text-white hover:bg-blue-700"
              >
                <Users className="h-4 w-4" />
                <span className="hidden sm:inline">{t('geraet.switchPerson')}</span>
              </button>
            )}
            {/* Oversight (ADR 0424): what is waiting — an approval is not a message of the bell. */}
            {heuteSichtbar && <HeuteKnopf />}
            {user && <AufsichtKnopf />}
            <NotificationBell />
            {user && (
              <KontoMenue
                user={user}
                onKonto={() => setUserModalOpen(true)}
                // Cleans up itself and reloads the sign-in page (ADR 0171) — pull in nothing here.
                onLogout={() => void logout()}
              />
            )}
            <button
              type="button"
              onClick={() => setMehrOffen((o) => !o)}
              aria-expanded={mehrOffen}
              aria-label={t('shell.moreTools')}
              title={t('shell.moreTools')}
              className="inline-flex h-7 w-7 items-center justify-center rounded text-kopf-symbol hover:bg-kopf-hover md:hidden"
            >
              <MoreHorizontal className="h-4 w-4" />
            </button>
          </div>
        </header>
        {/* The content surface (ADR 0538): carries the page ground — from appearance generation 2 a token
            of its own (ADR 0479) — and lies as a surface in the frame from `menueAb` on. */}
        <div
          data-shell-flaeche
          className={`flex min-h-0 flex-1 flex-col ${optikGen >= 2 ? SEITENGRUND : 'bg-surface-sunken'} ${rahmenFlaecheClass(menueAb)}`}
        >
          {currentApp && <AnsichtBanner app={currentApp} />}

          <main
            ref={hauptbereich}
            className="flex-1 overflow-auto p-6"
            // Runtime values from drawer and standing messages — not expressible as a class (rule 19).
            style={unterReserve ? { paddingBottom: `calc(1.5rem + ${unterReserve})` } : undefined}
          >
            {/* The mode as context for the pages (level badge of the `AdminPageShell`), plus the
              surroundings of the Administration (permissions, start app, instance name — overview,
              ADR 0433). */}
            <VerwaltungsModusKontext.Provider value={modus}>
              <VerwaltungsUmfeldKontext.Provider value={umfeld}>
                <OptikGenerationBereich generation={optikGen}>
                  <Outlet />
                </OptikGenerationBereich>
              </VerwaltungsUmfeldKontext.Provider>
            </VerwaltungsModusKontext.Provider>
          </main>
        </div>
      </div>

      <CommandPalette open={paletteOpen} onClose={() => setPaletteOpen(false)} />

      <RunProgressToasts onBelegt={setMeldungsReserve} />

      {istAdmin && aiEnabled && (
        <AiAssistantPanel
          open={aiPanelOpen}
          onClose={() => setAiPanelOpen(false)}
          {...(currentApp ? { appId: currentApp.id, appName: appAnzeigeName(currentApp, t) } : {})}
          {...(params.pageSlug ? { pageSlug: params.pageSlug } : {})}
        />
      )}

      {appAssistentKnopf && currentApp && (
        <UserAssistantPanel
          open={userAssistantOpen}
          onClose={() => setUserAssistantOpen(false)}
          appId={currentApp.id}
          appSlug={currentApp.slug}
          viewCount={assistantQuellen?.views.length ?? 0}
          actionCount={assistantQuellen?.actions ?? 0}
        />
      )}

      {meinAssistentSichtbar && (
        <MeinAssistentPanel
          open={meinAssistentOpen}
          onClose={() => setMeinAssistentOpen(false)}
          ort={{
            ...(params.appSlug ? { app: params.appSlug } : {}),
            ...(params.pageSlug ? { seite: params.pageSlug } : {}),
          }}
          isAdmin={istAdmin}
          appBezug={
            knoepfe.appBezug && currentApp
              ? { slug: currentApp.slug, name: appAnzeigeName(currentApp, t) }
              : null
          }
        />
      )}

      {userModalOpen && user && (
        <UserInfoModal
          user={user}
          onClose={() => setUserModalOpen(false)}
          onLogout={() => {
            setUserModalOpen(false);
            // Cleans up itself and reloads the sign-in page (ADR 0171) — pull in nothing here.
            void logout();
          }}
        />
      )}

      {/* The diagnostics window (ADR 0142) — only for admins (E7), only in inspection mode. */}
      {inspektionAktiv && <DiagnosePanel />}

      {pageHelpOpen && pageHelp && (
        <PageHelpDialog
          content={pageHelp.content}
          pageTitle={pageHelp.pageTitle}
          onClose={() => setPageHelpOpen(false)}
        />
      )}

      {sessionModalOpen && user && (
        <SessionInfoModal
          user={user}
          {...(currentApp ? { appName: appAnzeigeName(currentApp, t) } : {})}
          {...(params.pageSlug ? { pageName: params.pageSlug } : {})}
          onClose={() => setSessionModalOpen(false)}
        />
      )}
    </div>
  );
}

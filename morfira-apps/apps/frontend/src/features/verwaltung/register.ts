import {
  Activity,
  Bell,
  Blocks,
  Bot,
  Box,
  Cpu,
  Database,
  FileText,
  Gauge,
  GitBranch,
  LayoutGrid,
  Library,
  Link as LinkIcon,
  PanelsTopLeft,
  Puzzle,
  Settings2,
  Shield,
  SlidersHorizontal,
  Trash2,
  UserCog,
  Zap,
  type LucideIcon,
} from 'lucide-react';
import {
  BESTANDTEIL_EINTRAEGE,
  type BestandteilEintragKey,
  type BestandteilSchluessel,
} from '@morfira/zod-schemas';

/**
 * The registry of the administration pages (ADR 0432) — **the one place** that says which menu
 * items the Administration has.
 *
 * Until then the menu was a series of `<Link>`s in `AppNav.tsx`; title, level and address of an
 * entry lived only there, and whoever wanted to build a second representation (tiles of an overview
 * page, targets of the command palette) would have copied them. Now the menu of administration mode,
 * the frame of the target pages (breadcrumb and title), the derivation of the mode from the address
 * and the tiles of the overview pages (ADR 0433) all read the same list.
 *
 * **Deliberately without the tabs.** The tabs live in the eight bundle components and partly depend
 * on data there (ticks at “Betriebs-Check” (operations check) and “Inbetriebnahme” (setup), tabs
 * that exist only per app). A second, static tab list here would be a copy that drifts apart at the
 * next tab — finding on V5 in the ADR.
 *
 * **Exception, announced: the entries of the Core administration** (section “KI & Wissen”,
 * ADR 0452). Their tabs are pages of a bundle; which ones is stated in **one** list that server and
 * UI share (`BESTANDTEIL_EINTRAEGE` in `@morfira/zod-schemas`). The registry takes key, address and
 * tab from it instead of copying them; icon and title live here.
 */

/** The two levels of the Administration: the opened app or the whole instance. */
export type VerwaltungsEbene = 'app' | 'instanz';

/**
 * Who sees an entry. `admin` = instance admin; `appVerwalter` = whoever may manage roles and page
 * permissions of an app **without** being instance admin (ADR 0333) — an instance admin does not
 * see this entry, they have the same in the bundle “Zugriff & Audit” (access & audit).
 */
export type VerwaltungsSicht = 'admin' | 'appVerwalter';

/** Sections in the menu of a level (ADR 0452). */
export type VerwaltungsAbschnitt = 'ki';

/** The heading of a section (i18n). */
export const ABSCHNITT_TITEL: Record<VerwaltungsAbschnitt, string> = {
  ki: 'verwaltung.abschnitt.ki',
};

/** Where the counter on the entry comes from (`/api/admin/nav-status`, ADR 0098). */
export type VerwaltungsZaehler = 'zugriffsanfragen' | 'betrieb';

export interface VerwaltungsEintrag {
  /** Stable key — also the value that bundle pages pass to `AdminTabs` as `bereich`. */
  key: string;
  ebene: VerwaltungsEbene;
  /** i18n key of the menu title (unchanged, the previous text of the menu). */
  titelKey: string;
  /** i18n key of the sentence “what you do here” — for tiles (B2) and palette (B7). */
  introKey: string;
  /**
   * The address without leading slash — on the “Diese App” level **after** `/<app>/`, on the
   * “Instanz” level from the root (`admin-global/…`, ADR 0434: the instance level names no app).
   */
  pfad: string;
  icon: LucideIcon;
  sicht: VerwaltungsSicht;
  /** Full-screen editor (own form, rule 19a) — gets no page frame. */
  editor?: boolean;
  /**
   * The overview page of the level (ADR 0433): first entry, entry target, tiles of the other
   * entries. It is not a tile itself.
   */
  uebersicht?: boolean;
  zaehler?: VerwaltungsZaehler;
  /**
   * Section in the menu of the level — a heading above the entries that carry it (ADR 0452:
   * “KI & Wissen”). Without a section the entries stand at the top, without a heading.
   */
  abschnitt?: VerwaltungsAbschnitt;
  /**
   * The pages of a built-in part that this entry shows as tabs (ADR 0452) — from
   * `BESTANDTEIL_EINTRAEGE`. Rendered by the `PageRenderer` in the administration frame, not by a
   * bundle component.
   */
  bestandteilSeiten?: { schluessel: BestandteilSchluessel; seiten: readonly string[] };
  /**
   * Stays on a **built-in part of Morfira** (ADR 0450): what belongs to the operator there — access
   * and roles, secrets, variable values, files. If the flag is missing, an entry of the “Diese App”
   * level disappears for a built-in part (default blocked — the server blocks it anyway).
   */
  fuerBestandteil?: true;
}

/** Icons of the entries of the Core administration — complete, otherwise the type fails. */
const KI_ICONS: Record<BestandteilEintragKey, LucideIcon> = {
  'ai-operations': Gauge,
  'ai-agents': Bot,
  'ai-extensions': Puzzle,
  'ai-knowledge': Library,
  'ai-settings': Settings2,
};

/**
 * **“KI-Modelle”** (AI models; ADR 0462): a mixed entry with its own component (`AdminKiModellePage`) —
 * connections and prices of the apps next to models, assistants and playground of the Core. It stands
 * in the section “KI & Wissen” in place of the former pure entry “Modelle & Kosten” and takes over
 * its address; its pages of the bundle are named by the outline (`BESTANDTEIL_REITER_IN_EINTRAEGEN`),
 * not by this registry — so it carries no `bestandteilSeiten`.
 */
const KI_MODELLE: VerwaltungsEintrag = {
  key: 'ai-models',
  ebene: 'instanz',
  titelKey: 'verwaltung.ki.ai-models.titel',
  introKey: 'verwaltung.ki.ai-models.intro',
  pfad: 'admin-global/ai-models',
  icon: Cpu,
  sicht: 'admin',
  abschnitt: 'ki',
};

/** The section “KI & Wissen” in menu order: “KI-Modelle” right after “KI-Betrieb” (AI operations). */
function kiAbschnitt(): VerwaltungsEintrag[] {
  const rein = BESTANDTEIL_EINTRAEGE.map(
    (e): VerwaltungsEintrag => ({
      key: e.key,
      ebene: 'instanz',
      titelKey: `verwaltung.ki.${e.key}.titel`,
      introKey: `verwaltung.ki.${e.key}.intro`,
      pfad: `admin-global/${e.key}`,
      icon: KI_ICONS[e.key],
      sicht: 'admin',
      abschnitt: 'ki',
      bestandteilSeiten: { schluessel: e.bestandteil, seiten: e.seiten },
    })
  );
  return [...rein.slice(0, 1), KI_MODELLE, ...rein.slice(1)];
}

/**
 * Order = order in the menu, unchanged compared to the collapsible groups before ADR 0432 — in front
 * of them, per level, the overview (ADR 0433). It is only for instance admins: the app manager
 * without instance admin (ADR 0333) has exactly one entry, and an overview of a single page would be
 * a detour.
 *
 * The address reveals the level without exception: `/<app>/admin/…` and `/<app>/page-builder` are
 * “Diese App”, `/admin-global/…` is the instance — since ADR 0434 also the workflow editor, which
 * until then lay as an announced exception (ADR 0098) on `/<app>/admin/workflows`.
 */
export const VERWALTUNG_REGISTER: readonly VerwaltungsEintrag[] = [
  {
    key: 'overview',
    ebene: 'app',
    titelKey: 'verwaltung.uebersicht.titel',
    introKey: 'verwaltung.intro.uebersichtApp',
    pfad: 'admin/overview',
    icon: LayoutGrid,
    sicht: 'admin',
    uebersicht: true,
    fuerBestandteil: true,
  },
  {
    key: 'page-builder',
    ebene: 'app',
    titelKey: 'shell.pageBuilder',
    introKey: 'verwaltung.intro.pageBuilder',
    pfad: 'page-builder',
    icon: PanelsTopLeft,
    sicht: 'admin',
    editor: true,
  },
  {
    key: 'actions',
    ebene: 'app',
    titelKey: 'actions.title',
    introKey: 'verwaltung.intro.actions',
    pfad: 'admin/actions',
    icon: Zap,
    sicht: 'admin',
    editor: true,
  },
  {
    key: 'reports',
    ebene: 'app',
    titelKey: 'reports.title',
    introKey: 'verwaltung.intro.reports',
    pfad: 'admin/reports',
    icon: FileText,
    sicht: 'admin',
    editor: true,
  },
  {
    key: 'data',
    ebene: 'app',
    titelKey: 'nav.groupData',
    introKey: 'verwaltung.intro.data',
    pfad: 'admin/data',
    icon: Database,
    sicht: 'admin',
    fuerBestandteil: true,
  },
  {
    key: 'integrations',
    ebene: 'app',
    titelKey: 'nav.groupConnections',
    introKey: 'verwaltung.intro.integrations',
    pfad: 'admin/integrations',
    icon: LinkIcon,
    sicht: 'admin',
    fuerBestandteil: true,
  },
  {
    key: 'access',
    ebene: 'app',
    titelKey: 'nav.groupAccess',
    introKey: 'verwaltung.intro.access',
    pfad: 'admin/access',
    icon: Shield,
    sicht: 'admin',
    zaehler: 'zugriffsanfragen',
    fuerBestandteil: true,
  },
  {
    key: 'rollen',
    ebene: 'app',
    titelKey: 'nav.appRoles',
    introKey: 'verwaltung.intro.rollen',
    pfad: 'admin/rollen',
    icon: UserCog,
    sicht: 'appVerwalter',
    fuerBestandteil: true,
  },
  {
    // Recycle bin for the app manager (ADR 0612); the instance admin has it as a tab of “Daten”.
    key: 'papierkorb',
    ebene: 'app',
    titelKey: 'papierkorb.title',
    introKey: 'verwaltung.intro.papierkorb',
    pfad: 'admin/papierkorb',
    icon: Trash2,
    sicht: 'appVerwalter',
    fuerBestandteil: true,
  },
  {
    key: 'overview-global',
    ebene: 'instanz',
    titelKey: 'verwaltung.uebersicht.titel',
    introKey: 'verwaltung.intro.uebersichtInstanz',
    pfad: 'admin-global/overview',
    icon: LayoutGrid,
    sicht: 'admin',
    uebersicht: true,
  },
  {
    key: 'apps',
    ebene: 'instanz',
    titelKey: 'manageApps.title',
    introKey: 'verwaltung.intro.apps',
    pfad: 'admin-global/apps',
    icon: Box,
    sicht: 'admin',
  },
  {
    key: 'workflows',
    ebene: 'instanz',
    titelKey: 'workflows.title',
    introKey: 'verwaltung.intro.workflows',
    pfad: 'admin-global/workflows',
    icon: GitBranch,
    sicht: 'admin',
    editor: true,
  },
  {
    key: 'connections',
    ebene: 'instanz',
    titelKey: 'nav.groupConnections',
    introKey: 'verwaltung.intro.connections',
    pfad: 'admin-global/connections',
    icon: LinkIcon,
    sicht: 'admin',
  },
  {
    key: 'building-blocks',
    ebene: 'instanz',
    titelKey: 'nav.groupBuildingBlocks',
    introKey: 'verwaltung.intro.buildingBlocks',
    pfad: 'admin-global/building-blocks',
    icon: Blocks,
    sicht: 'admin',
  },
  {
    key: 'operations',
    ebene: 'instanz',
    titelKey: 'nav.groupOperations',
    introKey: 'verwaltung.intro.operations',
    pfad: 'admin-global/operations',
    icon: Activity,
    sicht: 'admin',
    zaehler: 'betrieb',
  },
  // “Benachrichtigungen” (notifications; ADR 0465): a mixed entry — recipient list and “Wer bekommt was?”
  // (who gets what?) of the apps next to channels and event rules of the Core (outline
  // `BESTANDTEIL_REITER_IN_EINTRAEGEN`). In “Ganze Instanz” (whole instance), because an operations
  // alarm concerns the whole instance; replaces the pure entry `ai-notifications` (redirect
  // `ENTFALLENE_EINTRAEGE`).
  {
    key: 'notifications',
    ebene: 'instanz',
    titelKey: 'verwaltung.benachrichtigungen.titel',
    introKey: 'verwaltung.benachrichtigungen.intro',
    pfad: 'admin-global/notifications',
    icon: Bell,
    sicht: 'admin',
  },
  {
    key: 'settings',
    ebene: 'instanz',
    titelKey: 'nav.groupSettings',
    introKey: 'verwaltung.intro.settings',
    pfad: 'admin-global/settings',
    icon: SlidersHorizontal,
    sicht: 'admin',
  },
  // Section “KI & Wissen”: the Core administration, organized by task (ADR 0452, E5 a). Only
  // instance admins (E4) — the server rejects everyone else on every runtime route of the app.
  ...kiAbschnitt(),
];

/** What a person may administer — from the session (`useIstAdmin`) and `/nav` (`verwalten`). */
export interface VerwaltungsRechte {
  istAdmin: boolean;
  /** Roles and page permissions of the opened app (ADR 0333) — true for admins anyway. */
  darfAppVerwalten: boolean;
  /**
   * The opened app is a built-in part of Morfira (ADR 0450): on the “Diese App” level only the
   * entries with `fuerBestandteil` remain.
   */
  istBestandteil?: boolean;
}

/** The entry for a key (for the frame of the target pages). */
export function verwaltungsEintrag(key: string): VerwaltungsEintrag | undefined {
  return VERWALTUNG_REGISTER.find((e) => e.key === key);
}

/** May this person see the entry? */
export function eintragSichtbar(eintrag: VerwaltungsEintrag, rechte: VerwaltungsRechte): boolean {
  // Page builder, actions, reports: no rebuilding on a built-in part (ADR 0450).
  if (rechte.istBestandteil && eintrag.ebene === 'app' && !eintrag.fuerBestandteil) return false;
  if (eintrag.sicht === 'admin') return rechte.istAdmin;
  // The app manager's entry is redundant for the admin (they have the whole bundle).
  return !rechte.istAdmin && rechte.darfAppVerwalten;
}

/** The entries of a level that this person sees — in menu order. */
export function sichtbareEintraege(
  ebene: VerwaltungsEbene,
  rechte: VerwaltungsRechte
): VerwaltungsEintrag[] {
  return VERWALTUNG_REGISTER.filter((e) => e.ebene === ebene && eintragSichtbar(e, rechte));
}

/**
 * The tiles of an overview page (ADR 0433): the visible entries of the level without the overview
 * itself. From the registry, not from a second list — whoever may not see an entry also gets no
 * tile.
 */
export function uebersichtsKacheln(
  ebene: VerwaltungsEbene,
  rechte: VerwaltungsRechte
): VerwaltungsEintrag[] {
  return sichtbareEintraege(ebene, rechte).filter((e) => !e.uebersicht);
}

/** May the person enter the Administration at all (button “Verwalten”)? */
export function darfVerwalten(rechte: VerwaltungsRechte): boolean {
  return rechte.istAdmin || rechte.darfAppVerwalten;
}

/** The instance level is accessible only to instance admins (switch and instance icon). */
export function darfInstanzVerwalten(rechte: VerwaltungsRechte): boolean {
  return rechte.istAdmin;
}

/**
 * The address of an entry. The instance level has **one** address per page, always without an app
 * (`/admin-global/…`, ADR 0434); the “Diese App” level needs the app — without it `null`.
 *
 * Until ADR 0434 this held the app-embedded form `/<app>/admin-global/…` (so that “Zurück zur App”
 * knew where to go) and, for building blocks and workflows, a detour via the start app. The return
 * path is now known by the remembered app (`rueckweg.ts`), not by the address.
 */
export function eintragsZiel(eintrag: VerwaltungsEintrag, appSlug: string | null): string | null {
  if (eintrag.ebene === 'instanz') return `/${eintrag.pfad}`;
  return appSlug ? `/${appSlug}/${eintrag.pfad}` : null;
}

/**
 * **The entry target of a level — set in exactly this place.** “Verwalten”, the instance icon and
 * the “Diese App | Instanz” switch lead here.
 *
 * The overview of the level if the person sees it (ADR 0433); otherwise the first entry they see —
 * for the app manager without instance admin (ADR 0333) that is their one page. `appSlug` counts only
 * for the “Diese App” level; the instance level has no app in the address (ADR 0434).
 *
 * `null` if there is no target: no permissions on the level, or the app level without an app.
 */
export function einstiegsZiel(
  ebene: VerwaltungsEbene,
  appSlug: string | null,
  rechte: VerwaltungsRechte
): string | null {
  if (ebene === 'app' && !appSlug) return null;
  const eintraege = sichtbareEintraege(ebene, rechte);
  const uebersicht = eintraege.find((e) => e.uebersicht);
  for (const eintrag of uebersicht ? [uebersicht, ...eintraege] : eintraege) {
    const ziel = eintragsZiel(eintrag, appSlug);
    if (ziel) return ziel;
  }
  return null;
}

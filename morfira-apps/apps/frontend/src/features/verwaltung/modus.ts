import { createContext, useContext } from 'react';

import type { RueckApp } from './rueckweg.js';
import {
  VERWALTUNG_REGISTER,
  darfInstanzVerwalten,
  darfVerwalten,
  einstiegsZiel,
  type VerwaltungsEbene,
  type VerwaltungsEintrag,
  type VerwaltungsRechte,
} from './register.js';

/**
 * The mode of the sidebar follows **from the address alone** (ADR 0432, spike V1) — no state of its
 * own, no `localStorage`, nothing that browser back, a bookmark or a link from the help would first
 * have to restore.
 *
 * - `/<app>/admin/…` and `/<app>/page-builder…` → Administration, level “Diese App” (this app)
 * - `/admin-global/…` → Administration, level “Instanz” (instance) — without an app in the address
 *   (ADR 0434)
 * - everything else → no administration mode (`null`): the pages of the app
 *
 * The prefix decides the level without exception; the registry names only the entry. Until ADR 0434
 * the workflow editor lay as an exception on `/<app>/admin/workflows`, and the registry had to be
 * asked before the prefix. The old addresses (`/<app>/admin-global/…`, `/<app>/admin/workflows…` and
 * those from `UMGEZOGEN`) redirect before anything renders (`weiterleitungen.ts`).
 *
 * The one state besides the address is the **last opened app** (`rueckweg.ts`) — it only determines
 * where “Zurück” (back) and “Diese App” lead, never the mode.
 *
 * The search part (`?tab=…`) plays no role: a deep link to a tab lands in the mode of the page that
 * carries the tab.
 */
export interface VerwaltungsModus {
  ebene: VerwaltungsEbene;
  /** The app from the address — `null` on the instance level (ADR 0434). */
  appSlug: string | null;
  /** The menu item the address belongs to — `null` if the registry does not know it. */
  eintrag: VerwaltungsEintrag | null;
}

/** First segments that are app-less routes and never an app slug (`router.tsx`). */
const APPLOSE_ROUTEN = new Set([
  'admin',
  'help',
  'setup',
  'templates',
  'aufsicht',
  'heute',
  'agenten',
  'teilen',
  'oauth',
  'login',
  'geraet',
  'public',
]);

/** The registry entry of the level whose path the address carries — the longest wins. */
function eintragFuer(ebene: VerwaltungsEbene, rest: string): VerwaltungsEintrag | null {
  let treffer: VerwaltungsEintrag | null = null;
  for (const e of VERWALTUNG_REGISTER) {
    if (e.ebene !== ebene) continue;
    if (rest !== e.pfad && !rest.startsWith(`${e.pfad}/`)) continue;
    if (!treffer || e.pfad.length > treffer.pfad.length) treffer = e;
  }
  return treffer;
}

/** A badly encoded segment must not knock over the shell — then it counts as it stands. */
function entschluesselt(segment: string): string {
  try {
    return decodeURIComponent(segment);
  } catch {
    return segment;
  }
}

export function verwaltungsModusAusPfad(pathname: string): VerwaltungsModus | null {
  const segmente = pathname.split('/').filter(Boolean);
  const [erstes, zweites] = segmente;
  if (!erstes) return null;

  // The instance level: `/admin-global/…`, the one address of every instance page (ADR 0434).
  if (erstes === 'admin-global') {
    return { ebene: 'instanz', appSlug: null, eintrag: eintragFuer('instanz', segmente.join('/')) };
  }
  if (APPLOSE_ROUTEN.has(erstes)) return null;
  // `/<app>/admin` alone is not an administration page but an app page with the slug “admin”
  // (`$pageSlug`) — administration starts only with the third segment. `page-builder` is a route.
  const verwaltung =
    zweites === 'page-builder' ||
    ((zweites === 'admin' || zweites === 'admin-global') && segmente.length >= 3);
  if (!verwaltung) return null;

  // `/<app>/admin-global/…` exists only as a redirect to the app-less address — it never renders,
  // but counts as instance so that an intermediate frame does not show the app level.
  const ebene: VerwaltungsEbene = zweites === 'admin-global' ? 'instanz' : 'app';
  const eintrag = eintragFuer(ebene, segmente.slice(1).join('/'));
  return { ebene, appSlug: entschluesselt(erstes), eintrag };
}

/** Where the shell's entry points lead — `null` means: do not show. */
export interface VerwaltungsEinstiege {
  /** “Verwalten” (administer) in the header: only in app mode, with an app, for those who may administer. */
  verwalten: string | null;
  /** The instance icon: only for instance admins, in every mode. */
  instanz: string | null;
  /** “Zurück zu ⟨App⟩” (back to ⟨app⟩) and “Verwaltung schließen” (close administration): only in administration mode. */
  zurueck: string | null;
}

/**
 * Which entry points the shell shows (ADR 0432, decision E2) — a pure function so that visibility
 * per role can be tested without rendering the whole shell.
 *
 * `appSlug` is the app from the address, `rueckApp` the app of the return path (`rueckweg.ts`:
 * address → remembered app → start app). The instance level no longer names an app (ADR 0434) —
 * “Zurück” (back) leads there into the app you came from; if there is none, to the start page.
 */
export function verwaltungsEinstiege(
  modus: VerwaltungsModus | null,
  appSlug: string | null,
  rechte: VerwaltungsRechte,
  rueckApp: string | null = null
): VerwaltungsEinstiege {
  const zurueckApp = modus?.appSlug ?? rueckApp;
  return {
    verwalten:
      !modus && appSlug && darfVerwalten(rechte) ? einstiegsZiel('app', appSlug, rechte) : null,
    instanz: darfInstanzVerwalten(rechte) ? einstiegsZiel('instanz', null, rechte) : null,
    zurueck: modus ? (zurueckApp ? `/${zurueckApp}` : '/') : null,
  };
}

/**
 * The mode as `AppShell` computed it from the address. As context instead of a second
 * `useLocation` call per page: the shell computes once, and a page outside the shell
 * (tests, previews) gets `null` — then it behaves as before the mode.
 */
export const VerwaltungsModusKontext = createContext<VerwaltungsModus | null>(null);

export function useVerwaltungsModus(): VerwaltungsModus | null {
  return useContext(VerwaltungsModusKontext);
}

/**
 * What the shell knows anyway about person and instance and an administration page needs (ADR 0433):
 * the permissions (session + `verwalten` from `/nav`), the app of the return path (ADR 0434 — default
 * of the app-bound building blocks) and the name of the instance. As context instead of a second
 * derivation per page — the overview should show the same tiles as the menu next to it, and that
 * works only with the same permissions.
 */
export interface VerwaltungsUmfeld {
  rechte: VerwaltungsRechte;
  rueckApp: RueckApp | null;
  instanzName: string;
}

/** `null` outside the shell — then: no permissions, the overview loads nothing. */
export const VerwaltungsUmfeldKontext = createContext<VerwaltungsUmfeld | null>(null);

export function useVerwaltungsUmfeld(): VerwaltungsUmfeld | null {
  return useContext(VerwaltungsUmfeldKontext);
}

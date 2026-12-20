import { createRoute, redirect, type AnyRoute } from '@tanstack/react-router';
import {
  BESTANDTEIL_EINTRAEGE,
  ENTFALLENE_EINTRAEGE,
  ENTFALLENE_SEITEN,
  bestandteilEintragPfad,
  bestandteilSeitenOrt,
  entfallenerEintragZiel,
} from '@morfira/zod-schemas';

/**
 * Redirects of old administration addresses (ADR 0098, ADR 0434) — **one** table from which
 * `router.tsx` builds the routes and against which the guard checks.
 *
 * Old paths stand in bookmarks, in links of old notifications, in the help, in the `href`s of the
 * setup steps and in the scripts of the explainer videos — a not-found page would be a worse answer
 * than the right place including the tab. Two generations:
 *
 * - **Bundling (ADR 0098):** single pages that were merged into the bundles “Betrieb” (operations),
 *   “Einstellungen” (settings) and “Bausteine” (building blocks) — the target names the tab.
 * - **Instance level without an app (ADR 0434):** `/<app>/admin-global/…` and the workflow editor
 *   under `/<app>/admin/workflows[/<id>]` — the instance page now has **one** address,
 *   `/admin-global/…`.
 *
 * Each row points **directly** to today's address, never to another old one (no double jump: a
 * bookmark costs exactly one redirect). The search part travels along entirely (`?tab=`, `?run=` …);
 * if the row names a tab, its own applies. For the building blocks the app of the old address travels
 * along as `?app=`: calculation rules and optimization models belong to an app, and an old bookmark
 * should mean the same as before. Browser back goes behind the old address, not onto it and thus not
 * into a loop: a redirect from `beforeLoad` replaces the entry in the history (TanStack Router;
 * pinned down in `verwaltung-weiterleitungen.test.tsx`, also for a bookmark as the first entry of a
 * tab).
 */
export interface Weiterleitung {
  /** The old address **after** `/<app>/`. */
  von: string;
  /** The target — app-less, from the root; `$workflowId` is taken over from the old address. */
  nach: string;
  /** The tab that the old address meant. */
  tab?: string;
  /** The app's slug travels along as `?app=` (app-bound building blocks, ADR 0434). */
  appMitnehmen?: true;
}

export const UMGEZOGEN: readonly Weiterleitung[] = [
  // Bundling (ADR 0098) — since ADR 0434 directly to the app-less address.
  { von: 'admin/monitoring', nach: '/admin-global/operations' },
  { von: 'admin/retention', nach: '/admin-global/operations', tab: 'retention' },
  { von: 'admin/db-console', nach: '/admin-global/operations', tab: 'diagnose' },
  { von: 'admin/instance-settings', nach: '/admin-global/settings' },
  { von: 'admin/appearance', nach: '/admin-global/settings', tab: 'appearance' },
  { von: 'admin/building-blocks', nach: '/admin-global/building-blocks', appMitnehmen: true },
  // Instance level without an app (ADR 0434).
  { von: 'admin-global/overview', nach: '/admin-global/overview' },
  { von: 'admin-global/apps', nach: '/admin-global/apps' },
  { von: 'admin-global/connections', nach: '/admin-global/connections' },
  { von: 'admin-global/operations', nach: '/admin-global/operations' },
  { von: 'admin-global/settings', nach: '/admin-global/settings' },
  {
    von: 'admin-global/building-blocks',
    nach: '/admin-global/building-blocks',
    appMitnehmen: true,
  },
  { von: 'admin/workflows', nach: '/admin-global/workflows' },
  { von: 'admin/workflows/$workflowId', nach: '/admin-global/workflows/$workflowId' },
];

/** The search part of the target: everything from before, plus the row's tab and, if any, the app. */
export function weiterleitungsSuche(
  w: Weiterleitung,
  appSlug: string,
  vorher: Record<string, unknown>
): Record<string, unknown> {
  return {
    ...vorher,
    ...(w.tab ? { tab: w.tab } : {}),
    ...(w.appMitnehmen && vorher['app'] === undefined ? { app: appSlug } : {}),
  };
}

/**
 * The routes of the table under the app route (`/$appSlug`). They redirect in `beforeLoad` —
 * before any rendering, so without an intermediate frame of the old page.
 */
export function weiterleitungsRouten<Eltern extends AnyRoute>(eltern: Eltern) {
  return UMGEZOGEN.map((w) =>
    createRoute({
      getParentRoute: () => eltern,
      path: w.von,
      beforeLoad: ({ params, location }) => {
        const p = params as { appSlug: string; workflowId?: string };
        throw redirect({
          to: w.nach,
          params: p.workflowId === undefined ? {} : { workflowId: p.workflowId },
          search: weiterleitungsSuche(w, p.appSlug, location.search as Record<string, unknown>),
        });
      },
      component: () => null,
    })
  );
}

// ── The former address of the Core administration (ADR 0452) ─────────────────────────────────────

/**
 * Where `/core-console[/<seite>]` leads today: to the place of the page from the outline (ADR 0461) —
 * entry and tab, also in a mixed entry —, `?tab=<reiter>` first, the rest of the search part
 * **raw** behind it (a `?edit_id=3&name=…` should open the same dialog as before; via `search` the
 * router serialized the values as JSON, ADR 0136). Without a page or with one that does not exist:
 * the first entry of the Core administration, without a tab.
 *
 * A redirect of its own, not `UMGEZOGEN`: that table applies **under every app**
 * (`/<app>/admin/…`); this address is an app — the former console. Its slug is reserved for the
 * operator's apps (`RESERVED_APP_SLUGS`), the fixed route wins in the router.
 */
export function coreConsoleZiel(seite: string | undefined, searchStr: string): string {
  // A dropped page too (ADR 0465: “Kontakte” (contacts)) leads to a place, not to the first entry.
  const ort = seite
    ? (bestandteilSeitenOrt('core-verwaltung', seite) ??
      ENTFALLENE_SEITEN[`core-verwaltung:${seite}`])
    : undefined;
  const erster = BESTANDTEIL_EINTRAEGE.find((e) => e.bestandteil === 'core-verwaltung');
  const ziel = bestandteilEintragPfad(ort?.eintrag ?? erster?.key ?? 'overview');
  const rest = new URLSearchParams(searchStr);
  rest.delete('tab');
  const teile = [...(ort ? [`tab=${encodeURIComponent(ort.reiter)}`] : []), rest.toString()];
  const query = teile.filter(Boolean).join('&');
  return query ? `${ziel}?${query}` : ziel;
}

/**
 * The two routes of the former address — `/core-console` and `/core-console/$seite` — under the
 * login. They redirect in `beforeLoad` (no intermediate frame, the history entry is replaced).
 * Deeper addresses (`/core-console/admin/…`, the administration of the app itself) do not match
 * them: there the operator maintains secrets and MCP access of the built-in part (ADR 0450).
 */
export function coreConsoleRouten<Eltern extends AnyRoute>(eltern: Eltern) {
  const weiter = ({ params, location }: { params: unknown; location: { searchStr: string } }) => {
    throw redirect({
      href: coreConsoleZiel((params as { seite?: string }).seite, location.searchStr),
      replace: true,
    });
  };
  return [
    createRoute({
      getParentRoute: () => eltern,
      path: '/core-console',
      beforeLoad: weiter,
      component: () => null,
    }),
    createRoute({
      getParentRoute: () => eltern,
      path: '/core-console/$seite',
      beforeLoad: weiter,
      component: () => null,
    }),
  ];
}

// ── Dropped Administration entries (ADR 0465) ────────────────────────────────────────────────────

/**
 * The address for a dropped entry including the rest of the search: `?tab=` follows the page to its
 * place (`entfallenerEintragZiel`), all other parameters travel along.
 */
export function entfallenerEintragAdresse(eintrag: string, searchStr: string): string {
  const rest = new URLSearchParams(searchStr);
  const tab = rest.get('tab');
  rest.delete('tab');
  const ziel = entfallenerEintragZiel(eintrag, tab) ?? '/admin-global/overview';
  const query = rest.toString();
  return query ? `${ziel}${ziel.includes('?') ? '&' : '?'}${query}` : ziel;
}

/**
 * One route per dropped entry that redirects with `replace` to the new place — until ADR 0465
 * `/admin-global/ai-notifications` (channels, event rules, contacts), now “Benachrichtigungen”.
 */
export function entfallenerEintragRouten<Eltern extends AnyRoute>(eltern: Eltern) {
  return Object.keys(ENTFALLENE_EINTRAEGE).map((eintrag) =>
    createRoute({
      getParentRoute: () => eltern,
      path: bestandteilEintragPfad(eintrag),
      beforeLoad: ({ location }) => {
        throw redirect({
          href: entfallenerEintragAdresse(eintrag, location.searchStr),
          replace: true,
        });
      },
      component: () => null,
    })
  );
}

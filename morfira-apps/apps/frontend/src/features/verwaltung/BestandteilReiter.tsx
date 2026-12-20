import { useMemo, type ComponentType } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, useLocation } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { BestandteilSeitenOrt } from '@morfira/zod-schemas';
import type { AppNavResponse, BestandteilStand } from '@morfira/types';

import { api, ApiClientError } from '../../lib/api-client.js';
import { pageText } from '../../lib/page-text.js';
import type { AdminTab } from '../admin/AdminTabs.js';
import { PageRenderer } from '../page-viewer/PageRenderer.js';
import GegenstueckVerweis from './GegenstueckVerweis.js';
import { gegenstueckeDerKiSeite } from './gegenstuecke.js';

/**
 * **A tab from a page of a built-in part** (ADR 0461) —
 * exported so that an Administration entry can mix tabs of the apps and pages of a bundle
 * (mixed entry). Until here this was module-private in `BestandteilEintragSeite` and presupposed
 * that **all** tabs of an entry are pages of the same bundle: the app came via a context of the
 * page, the notice “missing / switched off” stood in place of the whole page.
 *
 * Now **every tab** resolves its app itself (`GET /api/admin/bestandteile`, one query in the cache
 * for all tabs) and shows its notice itself — in a mixed entry it hits only this tab, the apps'
 * tabs next to it stay usable. The `PageRenderer` renders the page without a heading of its own
 * (`hideHeading`, the frame carries the title), with its help in the Help menu (`announceHelp`), in
 * full width (ADR 0452 § 4), above it the counterparts (ADR 0459).
 */

export interface BestandteilHinweis {
  text: string;
  ziel?: string;
  tab?: string;
  knopf?: string;
}

/**
 * The app of a built-in part and — if it is missing — the sentence for it (ADR 0452 § 5): never
 * “page not found”. 403 ⇒ instance admins only (without a jump to the operations check, which the
 * person may not open either); load error or missing app ⇒ reason from the reconciliation and a
 * jump to the operations check; switched off ⇒ jump to “Apps verwalten” (Manage apps).
 */
export function useBestandteilApp(bestandteil: string | null): {
  app: { id: number; name: string } | null;
  hinweis: BestandteilHinweis | null;
  laedt: boolean;
} {
  const { t } = useTranslation();
  const { data: staende, error } = useQuery({
    queryKey: ['admin-bestandteile'],
    queryFn: () => api.get<{ data: BestandteilStand[] }>('/api/admin/bestandteile'),
    select: (r) => r.data,
    staleTime: 60_000,
    // Without a built-in part (a mixed entry that currently shows no page of a bundle) no query.
    enabled: bestandteil !== null,
  });
  if (bestandteil === null) return { app: null, hinweis: null, laedt: false };
  const stand = staende?.find((s) => s.schluessel === bestandteil);
  const app = stand?.app?.isActive ? stand.app : null;

  let hinweis: BestandteilHinweis | null = null;
  if (error instanceof ApiClientError && error.status === 403) {
    hinweis = { text: t('verwaltung.ki.nurAdmins') };
  } else if (error) {
    hinweis = {
      text: t('verwaltung.ki.ladeFehler'),
      ziel: '/admin-global/operations',
      tab: 'check',
      knopf: t('verwaltung.ki.zumCheck'),
    };
  } else if (staende && !stand?.app) {
    hinweis = {
      text: stand?.abgleich?.letzterFehler
        ? t('verwaltung.ki.fehltMitGrund', { grund: stand.abgleich.letzterFehler })
        : t('verwaltung.ki.fehlt'),
      ziel: '/admin-global/operations',
      tab: 'check',
      knopf: t('verwaltung.ki.zumCheck'),
    };
  } else if (stand?.app && !stand.app.isActive) {
    hinweis = {
      text: t('verwaltung.ki.abgeschaltet', { name: stand.app.name }),
      ziel: '/admin-global/apps',
      knopf: t('verwaltung.ki.zuApps'),
    };
  }
  return { app, hinweis, laedt: !staende && !error };
}

/** The sentence when the app of a built-in part is missing — with a jump where there is one. */
export function BestandteilHinweisBox({
  hinweis,
  testid,
}: {
  hinweis: BestandteilHinweis;
  testid: string;
}) {
  return (
    <div
      role="status"
      data-testid={testid}
      className="max-w-2xl rounded-lg border border-amber-200 bg-amber-50 p-4 text-sm text-amber-800 dark:border-amber-900 dark:bg-amber-950/40 dark:text-amber-200"
    >
      <p>{hinweis.text}</p>
      {hinweis.ziel && (
        <Link
          to={hinweis.ziel}
          search={hinweis.tab ? { tab: hinweis.tab } : {}}
          className="mt-2 inline-block font-medium underline"
        >
          {hinweis.knopf}
        </Link>
      )}
    </div>
  );
}

/**
 * The names of the pages of a built-in part (`meta.title` from the bundle) — the same query as an
 * app's menu. `undefined` while it loads; `null` if it failed or the app does not exist
 * (then the tabs carry their short name).
 */
export function useBestandteilSeitenTitel(
  bestandteil: string | null
): ReadonlyMap<string, string> | null | undefined {
  const { app, hinweis } = useBestandteilApp(bestandteil);
  const { i18n } = useTranslation();
  const { data: nav, isError } = useQuery({
    queryKey: ['app-nav', app?.id, i18n.language],
    queryFn: () => api.get<AppNavResponse>(`/api/apps/${app!.id}/nav`),
    staleTime: 30_000,
    enabled: bestandteil !== null && app !== null,
  });
  return useMemo(() => {
    if (bestandteil === null || hinweis || isError) return null;
    if (!nav) return undefined;
    return new Map(nav.data.map((p) => [p.slug, pageText(p.meta.title, i18n.language)]));
  }, [bestandteil, hinweis, isError, nav, i18n.language]);
}

/** The address parameters for the page: the raw search part without `tab` (ADR 0452, ADR 0136). */
export function seitenParameter(searchStr: string): Record<string, string> {
  const query = new URLSearchParams(searchStr);
  query.delete('tab');
  return Object.fromEntries(query);
}

/** A page of a built-in part as tab content — app resolution and notice per tab. */
export function BestandteilReiter({ bestandteil, slug }: { bestandteil: string; slug: string }) {
  const { t } = useTranslation();
  const { app, hinweis, laedt } = useBestandteilApp(bestandteil);
  const location = useLocation();
  const searchStr = (location as { searchStr?: string }).searchStr ?? window.location.search;
  const params = useMemo(() => seitenParameter(searchStr), [searchStr]);

  if (hinweis)
    return <BestandteilHinweisBox hinweis={hinweis} testid="bestandteil-reiter-hinweis" />;
  if (laedt || !app) return <div className="text-sm text-content-faint">{t('common.loading')}</div>;

  const seite = (
    <PageRenderer appId={app.id} pageSlug={slug} params={params} announceHelp hideHeading />
  );
  // The counterpart in “Ganze Instanz” (Whole instance) (ADR 0459): a sentence above the page, from
  // the one list — the bundle stays without a fixed jump into the Administration (it is
  // configuration, ADR 0452 § 9).
  const paare = bestandteil === 'core-verwaltung' ? gegenstueckeDerKiSeite(slug) : [];
  if (paare.length === 0) return seite;
  return (
    <>
      <div className="mb-4 space-y-1" data-testid="gegenstuecke-der-seite">
        {paare.map((g) => (
          <GegenstueckVerweis key={g.key} paar={g} von="ki" />
        ))}
      </div>
      {seite}
    </>
  );
}

/**
 * **One** component per page, built once: `AdminTabs` renders the tab without props, and a
 * component of its own per page rebuilds on tab switching (context, dialogs, reloading).
 */
const SEITEN = new Map<string, ComponentType>();
function seitenKomponente(bestandteil: string, slug: string): ComponentType {
  const schluessel = `${bestandteil}:${slug}`;
  let komponente = SEITEN.get(schluessel);
  if (!komponente) {
    komponente = function Reiter() {
      return <BestandteilReiter bestandteil={bestandteil} slug={slug} />;
    };
    SEITEN.set(schluessel, komponente);
  }
  return komponente;
}

/**
 * A place of the outline (`BESTANDTEIL_SEITEN_ORTE`) as a tab for `AdminTabs` — with the tab rule
 * of the bundle pages: **no** foreign parameters (`?vid=5`, `?app=…`) migrate into it; a page's own
 * parameters (`?edit_id=3`) it sets itself.
 */
export function bestandteilReiterTab(ort: BestandteilSeitenOrt, label: string): AdminTab {
  return {
    key: ort.reiter,
    label,
    Component: seitenKomponente(ort.bestandteil, ort.seite),
    parameter: 'keine',
  };
}

export default BestandteilReiter;

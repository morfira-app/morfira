import { useTranslation } from 'react-i18next';

import { useAppRoles } from '../admin/roles/use-app-roles.js';
import VerwaltungRahmen from './VerwaltungRahmen.js';
import type { VerwaltungsUmfeld } from './modus.js';
import { eintragsZiel, uebersichtsKacheln, verwaltungsEintrag } from './register.js';
import {
  useAppListe,
  useAppSeiten,
  useAppTabellen,
  useAssistentAnsichten,
  useDemoDaten,
  useFeatures,
} from './uebersicht-quellen.js';
import {
  Abschnitt,
  HinweisListe,
  Kacheln,
  Wert,
  stand,
  useZahl,
  type Hinweis,
  type Stand,
} from './UebersichtTeile.js';
import { useNavStatus } from './use-nav-status.js';

/**
 * Overview of the level “Diese App” (This app) (ADR 0433): key figures of the app, notices with a
 * jump to the place, a tile per menu item. Only for instance admins — the check is done by `VerwaltungUebersicht`,
 * before this component (and thus any of its queries) comes into being at all.
 */
export default function UebersichtApp({
  appSlug,
  umfeld,
}: {
  appSlug: string;
  umfeld: VerwaltungsUmfeld;
}) {
  const { t } = useTranslation();
  const zahl = useZahl();
  const apps = useAppListe();
  const app = apps.data?.find((a) => a.slug === appSlug);
  const appId = app?.id;

  const seiten = stand(useAppSeiten(appId));
  const tabellen = stand(useAppTabellen(appId));
  const rollen = stand(useAppRoles(appId));
  const demo = stand(useDemoDaten(appId));
  const features = useFeatures();
  // Without the AI module there is no user assistant — then “keine Ansicht freigegeben” (no view
  // released) is no cause for concern. While the switch loads, it counts as on, as in the shell.
  const kiAn = features.data?.ai ?? true;
  // A built-in part of Morfira (ADR 0450) has no views that the operator would release for the
  // user assistant — the notice would be no cause there, but a riddle.
  const ansichtenFrage = kiAn && umfeld.rechte.istBestandteil !== true;
  const ansichten = stand(useAssistentAnsichten(appId, ansichtenFrage));
  // The same cache entry as shell and menu (`['admin-nav-status', appId]`).
  const navStatus = useNavStatus(appId, true);

  if (apps.isError) {
    return (
      <p className="text-sm text-red-600 dark:text-red-400">
        {t('verwaltung.uebersicht.appFehler')}
      </p>
    );
  }
  if (apps.data && !app) {
    return <p className="text-sm text-content-muted">{t('verwaltung.uebersicht.appUnbekannt')}</p>;
  }

  const aktiveSeiten = (s: Array<{ is_active: boolean }>) => s.filter((p) => p.is_active).length;
  const seitenText = (n: number) =>
    t('verwaltung.uebersicht.seiten', { count: n, anzahl: zahl(n) });
  const tabellenText = (n: number) =>
    t('verwaltung.uebersicht.tabellen', { count: n, anzahl: zahl(n) });

  // ── Notices: each only when warranted ────────────────────────────────────────────────────
  const daten = verwaltungsEintrag('data');
  const zugriff = verwaltungsEintrag('access');
  const zielDaten = daten ? eintragsZiel(daten, appSlug) : null;
  const zielZugriff = zugriff ? eintragsZiel(zugriff, appSlug) : null;
  const hinweise: Hinweis[] = [];
  if (zielDaten && demo.daten !== undefined && demo.daten > 0) {
    hinweise.push({
      key: 'demo',
      text: t('verwaltung.uebersicht.hinweis.demo', {
        count: demo.daten,
        anzahl: zahl(demo.daten),
      }),
      ziel: zielDaten,
      tab: 'database',
      zielLabel: t('verwaltung.uebersicht.hinweis.demoZiel'),
    });
  }
  const offeneAnfragen = navStatus?.openAccessRequests ?? 0;
  if (zielZugriff && offeneAnfragen > 0) {
    hinweise.push({
      key: 'anfragen',
      text: t('verwaltung.uebersicht.hinweis.anfragen', {
        count: offeneAnfragen,
        anzahl: zahl(offeneAnfragen),
      }),
      ziel: zielZugriff,
      tab: 'access-requests',
      zielLabel: t('verwaltung.uebersicht.hinweis.anfragenZiel'),
    });
  }
  const rechteWarnungen = (rollen.daten?.hinweise ?? []).filter(
    (h) => h.severity === 'warning'
  ).length;
  if (zielZugriff && rechteWarnungen > 0) {
    hinweise.push({
      key: 'rechte',
      text: t('verwaltung.uebersicht.hinweis.rechte', {
        count: rechteWarnungen,
        anzahl: zahl(rechteWarnungen),
      }),
      ziel: zielZugriff,
      tab: 'roles',
      zielLabel: t('verwaltung.uebersicht.hinweis.rechteZiel'),
    });
  }
  // Only if there are sources at all that one could release — otherwise there is nothing to do.
  const ansichtenListe = ansichten.daten ?? [];
  if (
    zielZugriff &&
    ansichtenFrage &&
    ansichtenListe.length > 0 &&
    !ansichtenListe.some((v) => v.released)
  ) {
    hinweise.push({
      key: 'ansichten',
      text: t('verwaltung.uebersicht.hinweis.ansichten'),
      ziel: zielZugriff,
      tab: 'assistant-views',
      zielLabel: t('verwaltung.uebersicht.hinweis.ansichtenZiel'),
    });
  }
  const hinweisQuellen: Stand<unknown>[] = [demo, rollen, ...(ansichtenFrage ? [ansichten] : [])];

  // ── Tiles ────────────────────────────────────────────────────────────────────────────────
  const personenFakt = (
    <Wert stand={rollen}>
      {(r) =>
        [
          t('verwaltung.uebersicht.personenKurz', {
            count: r.personen.length,
            anzahl: zahl(r.personen.length),
          }),
          t('verwaltung.uebersicht.fachrollen', {
            count: r.rollen.length,
            anzahl: zahl(r.rollen.length),
          }),
        ].join(' · ')
      }
    </Wert>
  );

  return (
    <div className="flex max-w-5xl flex-col gap-6" data-testid="verwaltung-uebersicht-app">
      <VerwaltungRahmen
        bereich="overview"
        unterzeile={
          <span className="flex flex-wrap items-center gap-x-1.5 gap-y-1">
            <span className="font-mono">/{appSlug}</span>
            <span aria-hidden="true">·</span>
            <Wert stand={seiten}>{(s) => seitenText(aktiveSeiten(s))}</Wert>
            <span aria-hidden="true">·</span>
            <Wert stand={tabellen}>{(s) => tabellenText(s.length)}</Wert>
            <span aria-hidden="true">·</span>
            <Wert stand={rollen}>
              {(r) =>
                t('verwaltung.uebersicht.personen', {
                  count: r.personen.length,
                  anzahl: zahl(r.personen.length),
                })
              }
            </Wert>
          </span>
        }
      />

      <Abschnitt titel={t('verwaltung.uebersicht.hinweise')}>
        <HinweisListe
          hinweise={hinweise}
          laedt={hinweisQuellen.some((q) => q.laedt)}
          fehler={hinweisQuellen.some((q) => q.fehler)}
        />
      </Abschnitt>

      <Abschnitt titel={t('verwaltung.uebersicht.bereiche')}>
        <Kacheln
          eintraege={uebersichtsKacheln('app', umfeld.rechte)}
          appSlug={appSlug}
          fakten={{
            'page-builder': <Wert stand={seiten}>{(s) => seitenText(aktiveSeiten(s))}</Wert>,
            data: <Wert stand={tabellen}>{(s) => tabellenText(s.length)}</Wert>,
            access: personenFakt,
          }}
          zaehler={{
            access: {
              wert: navStatus?.openAccessRequests,
              label: t('nav.badgeAccessRequests', { count: navStatus?.openAccessRequests ?? 0 }),
            },
          }}
        />
      </Abschnitt>
    </div>
  );
}

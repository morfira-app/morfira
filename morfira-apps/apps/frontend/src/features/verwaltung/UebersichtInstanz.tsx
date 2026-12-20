import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';

import { formatRelativeTime } from '../elements/table/formatters.js';
import {
  AMPEL_TONES,
  useBetriebsCheck,
  type BetriebsCheckStand,
} from '../admin/AdminBetriebsCheck.js';
import { useSetupStatus } from '../admin/AdminSetup.js';
import VerwaltungRahmen from './VerwaltungRahmen.js';
import { kundenApps } from '../shared/anwender-apps.js';
import type { VerwaltungsUmfeld } from './modus.js';
import {
  ABSCHNITT_TITEL,
  eintragsZiel,
  uebersichtsKacheln,
  verwaltungsEintrag,
} from './register.js';
import {
  useAlleApps,
  useBetriebsStatus,
  useDbZustand,
  useKiVerbindungenGlobal,
  type BetriebsStatus,
} from './uebersicht-quellen.js';
import { Abschnitt, Kacheln, Wert, stand, useZahl, type Stand } from './UebersichtTeile.js';
import { betriebZahl, useNavStatus } from './use-nav-status.js';

/** The same thresholds as self-monitoring and backups: fresh up to 26 h, warning up to 50 h. */
const GRUEN = 'text-green-600 dark:text-green-400';
const GELB = 'text-amber-600 dark:text-amber-400';
const ROT = 'text-red-600 dark:text-red-400';

/**
 * Overview of the level “Instanz” (Instance) (ADR 0433): the result of the operations check as a
 * band with a jump, three operating values, a tile per menu item.
 *
 * **Without an app:** every query is instance-wide, every tile leads to an app-less address
 * (ADR 0434). The menu counter comes from the same cache entry as in the shell, which on the
 * instance level likewise knows no app (`['admin-nav-status', null]`).
 */
export default function UebersichtInstanz({ umfeld }: { umfeld: VerwaltungsUmfeld }) {
  const { t } = useTranslation();
  const zahl = useZahl();
  const check = stand(useBetriebsCheck());
  const betrieb = stand(useBetriebsStatus());
  const db = stand(useDbZustand());
  const alleApps = stand(useAlleApps());
  const kiVerbindungen = stand(useKiVerbindungenGlobal());
  const navStatus = useNavStatus(undefined, true);

  // “Apps aktiv” (Apps active) counts the customer's apps — the Core administration stands as a
  // section of its own below it (ADR 0452), Knowledge comes with the software and has its fixed
  // entry (ADR 0453).
  const aktiveApps = (liste: Array<{ isActive: boolean; systemKey?: string }>) =>
    kundenApps(liste).filter((a) => a.isActive).length;
  const kacheln = uebersichtsKacheln('instanz', umfeld.rechte);
  const kiKacheln = kacheln.filter((e) => e.abschnitt === 'ki');
  const betriebEintrag = verwaltungsEintrag('operations');
  const zielBetrieb = betriebEintrag ? eintragsZiel(betriebEintrag, null) : null;

  return (
    <div className="flex max-w-5xl flex-col gap-6" data-testid="verwaltung-uebersicht-instanz">
      <VerwaltungRahmen
        bereich="overview-global"
        unterzeile={
          <Wert stand={alleApps}>
            {(liste) =>
              t('verwaltung.uebersicht.appsAktiv', {
                count: aktiveApps(liste),
                anzahl: zahl(aktiveApps(liste)),
              })
            }
          </Wert>
        }
      />

      <BetriebsBand check={check} ziel={zielBetrieb} />

      <WissenHinweis />

      <div className="grid grid-cols-[repeat(auto-fit,minmax(12rem,1fr))] gap-3">
        <WertKarte titel={t('verwaltung.uebersicht.wert.sicherung')} testid="sicherung">
          <Wert stand={betrieb}>{(s) => <Sicherung status={s} />}</Wert>
        </WertKarte>
        <WertKarte titel={t('verwaltung.uebersicht.wert.ablage')} testid="ablage">
          <Wert stand={betrieb}>{(s) => <Ablage status={s} />}</Wert>
        </WertKarte>
        <WertKarte titel={t('verwaltung.uebersicht.wert.verbindungen')} testid="verbindungen">
          <Wert stand={db}>
            {(d) =>
              d.available ? (
                <strong className="text-xl font-semibold text-content">
                  {t('verwaltung.uebersicht.wert.verbindungenWert', {
                    anzahl: zahl(d.connections.reduce((s, c) => s + c.anzahl, 0)),
                    max: zahl(d.maxConnections),
                  })}
                </strong>
              ) : (
                <span className="text-sm text-content-muted">
                  {t('verwaltung.uebersicht.wert.nichtVerfuegbar')}
                </span>
              )
            }
          </Wert>
        </WertKarte>
      </div>

      <Abschnitt titel={t('verwaltung.uebersicht.bereiche')}>
        <Kacheln
          eintraege={kacheln.filter((e) => !e.abschnitt)}
          appSlug={null}
          fakten={{
            apps: (
              <Wert stand={alleApps}>
                {(liste) =>
                  t('verwaltung.uebersicht.appsAktivKurz', { anzahl: zahl(aktiveApps(liste)) })
                }
              </Wert>
            ),
            operations: (
              <Wert stand={check}>
                {(c) =>
                  c.offenMuss > 0
                    ? t('verwaltung.uebersicht.betriebMuss', {
                        count: c.offenMuss,
                        anzahl: zahl(c.offenMuss),
                      })
                    : c.offen > 0
                      ? t('verwaltung.uebersicht.betriebOffen', {
                          count: c.offen,
                          anzahl: zahl(c.offen),
                        })
                      : t('verwaltung.uebersicht.betriebOk')
                }
              </Wert>
            ),
          }}
          zaehler={{
            operations: {
              wert: betriebZahl(navStatus),
              label: t('nav.badgeBetrieb', { count: betriebZahl(navStatus) ?? 0 }),
            },
          }}
        />
      </Abschnitt>

      {/* “KI & Wissen” (AI & Knowledge) (ADR 0452): the Core administration as a tile group of its
          own — seven tiles between the previous six would have torn the overview apart. */}
      {kiKacheln.length > 0 && (
        <Abschnitt titel={t(ABSCHNITT_TITEL.ki)}>
          <Kacheln
            eintraege={kiKacheln}
            appSlug={null}
            fakten={{
              // The cross-cutting AI connections have stood under “KI-Modelle” (AI models) since
              // ADR 0462.
              'ai-models': (
                <Wert stand={kiVerbindungen}>
                  {(n) => t('verwaltung.uebersicht.kiVerbindungen', { count: n, anzahl: zahl(n) })}
                </Wert>
              ),
            }}
            zaehler={{}}
          />
        </Abschnitt>
      )}
    </div>
  );
}

/**
 * “Wissen ist noch niemandem freigegeben” (Knowledge is not yet released to anyone) (ADR 0453):
 * Knowledge comes with the version, and the reconciliation assigns no role — apart from the instance
 * admins nobody sees it then. The operator looks here anyway; the sentence stands only as long as
 * the setup step `wissen` warns, and jumps to the roles of Knowledge. A notice, not a must: who
 * sees Knowledge is decided by the operator (E3) — there is no release for everybody.
 */
function WissenHinweis() {
  const { t } = useTranslation();
  const { data } = useSetupStatus();
  const schritt = data?.steps.find((s) => s.key === 'wissen');
  if (schritt?.status !== 'warn' || !schritt.href) return null;
  // `href` carries the tab as the search part (`/wissen/admin/access?tab=roles`).
  const ziel = new URL(schritt.href, 'http://morfira.invalid');
  const tab = ziel.searchParams.get('tab');
  return (
    <div
      data-testid="uebersicht-wissen-hinweis"
      className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-amber-200 bg-amber-50 px-4 py-3 text-sm text-amber-900 dark:border-amber-900/60 dark:bg-amber-950/30 dark:text-amber-200"
    >
      <span className="min-w-0 flex-1">{t('verwaltung.uebersicht.wissenHinweis')}</span>
      <Link
        to={ziel.pathname}
        {...(tab ? { search: { tab } } : {})}
        className="shrink-0 rounded-md border border-current px-3 py-1.5 text-sm font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/10"
      >
        {t('verwaltung.uebersicht.wissenHinweisLink')}
      </Link>
    </div>
  );
}

/** The first open item — the important ones first, in the order of the server. */
function ersterOffenerPunkt(c: BetriebsCheckStand) {
  const offen = c.ergebnisse.filter((e) => e.status !== 'ok');
  return offen.find((e) => e.schwere === 'muss') ?? offen[0];
}

/** The result of the operations check as a band — same traffic light and sentences as the tab. */
function BetriebsBand({ check, ziel }: { check: Stand<BetriebsCheckStand>; ziel: string | null }) {
  const { t } = useTranslation();
  const zahl = useZahl();
  if (check.fehler) {
    return (
      <div
        data-testid="uebersicht-betriebsband"
        data-zustand="fehler"
        className="rounded-lg border border-edge bg-surface p-4 text-sm text-content-muted"
      >
        {t('betriebsCheck.loadError')}
      </div>
    );
  }
  const c = check.daten;
  if (!c) {
    return (
      <div
        data-testid="uebersicht-betriebsband"
        data-zustand="laedt"
        role="status"
        aria-label={t('common.loading')}
        className="h-[4.5rem] animate-pulse rounded-lg bg-surface-muted"
      />
    );
  }
  const erster = ersterOffenerPunkt(c);
  return (
    <div
      data-testid="uebersicht-betriebsband"
      data-ampel={c.ampel}
      className={`flex flex-wrap items-center justify-between gap-3 rounded-lg border p-4 ${AMPEL_TONES[c.ampel]}`}
    >
      <div className="min-w-0 flex-1">
        <p className="text-[15px] font-semibold">{t(`betriebsCheck.ampel.${c.ampel}`)}</p>
        <p className="mt-0.5 text-sm opacity-90">
          {c.offen === 0
            ? t('betriebsCheck.allesOk')
            : t('verwaltung.uebersicht.bandText', {
                offen: t('betriebsCheck.offenHinweis', { count: c.offen, muss: zahl(c.offenMuss) }),
                titel: erster ? t(`betriebsCheck.check.${erster.key}.title`) : '',
              })}
        </p>
      </div>
      {ziel && (
        <Link
          to={ziel}
          search={{ tab: 'check' }}
          className="shrink-0 rounded-md border border-current px-3 py-1.5 text-sm font-semibold transition-colors hover:bg-black/5 dark:hover:bg-white/10"
        >
          {t('betriebsCheck.bannerOpen')}
        </Link>
      )}
    </div>
  );
}

function WertKarte({
  titel,
  testid,
  children,
}: {
  titel: string;
  testid: string;
  children: ReactNode;
}) {
  return (
    <div
      data-testid={`uebersicht-wert-${testid}`}
      className="flex min-w-0 flex-col gap-1 rounded-lg border border-edge bg-surface px-4 py-3"
    >
      <span className="text-xs text-content-muted">{titel}</span>
      {children}
    </div>
  );
}

/** “vor 10 Stunden” (10 hours ago) in the language of the interface; the exact time as a tooltip. */
function Sicherung({ status }: { status: BetriebsStatus }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const b = status.backup;
  if (!b.configured) {
    return (
      <strong className={`text-xl font-semibold ${GELB}`}>{t('ops.backupNotConfigured')}</strong>
    );
  }
  if (!b.lastSuccessAt) {
    return <strong className={`text-xl font-semibold ${ROT}`}>{t('ops.backupNever')}</strong>;
  }
  const stunden = (Date.now() - new Date(b.lastSuccessAt).getTime()) / 3_600_000;
  const ton = stunden < 26 ? GRUEN : stunden < 50 ? GELB : ROT;
  return (
    <strong
      className={`text-xl font-semibold ${ton}`}
      title={new Date(b.lastSuccessAt).toLocaleString(locale)}
    >
      {formatRelativeTime(b.lastSuccessAt, locale)}
    </strong>
  );
}

/** Byte figures with the unit of the language (“45 GB”, “124,6 GB”) — base 1024 like the tabs. */
function useGroesse(): (bytes: number) => string {
  const { locale } = useFormatLocale();
  const einheiten = ['byte', 'kilobyte', 'megabyte', 'gigabyte', 'terabyte'] as const;
  return (bytes) => {
    const stufe = bytes > 0 ? Math.min(Math.floor(Math.log2(bytes) / 10), einheiten.length - 1) : 0;
    return new Intl.NumberFormat(locale, {
      style: 'unit',
      unit: einheiten[stufe],
      maximumFractionDigits: stufe === 0 ? 0 : 1,
    }).format(bytes / 2 ** (10 * stufe));
  };
}

/** Occupancy of the backup storage — the same disk that self-monitoring shows. */
function Ablage({ status }: { status: BetriebsStatus }) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const groesse = useGroesse();
  const platte = status.disks.find((d) => d.key === 'backups');
  if (!platte) {
    return (
      <span className="text-sm text-content-muted">
        {t('verwaltung.uebersicht.wert.keineAblage')}
      </span>
    );
  }
  const ton = platte.usedPercent >= 85 ? ROT : platte.usedPercent >= 70 ? GELB : 'text-content';
  return (
    <>
      <strong className={`text-xl font-semibold ${ton}`}>
        {new Intl.NumberFormat(locale, {
          style: 'percent',
          maximumFractionDigits: 1,
        }).format(platte.usedPercent / 100)}
      </strong>
      <span className="text-xs text-content-muted">
        {t('ops.diskFree', { free: groesse(platte.freeBytes), total: groesse(platte.totalBytes) })}
      </span>
    </>
  );
}

import { Fragment } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ArrowLeft } from 'lucide-react';

import NavCount from '../shell/NavCount.js';
import { AKTIV_EINTRAG, AKTIV_STRICH_EINTRAG } from '../shell/mobile-nav.js';
import { appAnzeigeName } from '../shared/app-name.js';
import { verwaltungsEinstiege, type VerwaltungsModus } from './modus.js';
import {
  ABSCHNITT_TITEL,
  darfInstanzVerwalten,
  einstiegsZiel,
  eintragsZiel,
  sichtbareEintraege,
  type VerwaltungsEbene,
  type VerwaltungsEintrag,
  type VerwaltungsRechte,
} from './register.js';
import type { RueckApp } from './rueckweg.js';
import { betriebZahl, type NavStatus } from './use-nav-status.js';

interface Props {
  modus: VerwaltungsModus;
  rechte: VerwaltungsRechte;
  /**
   * The app of the return path (`rueckweg.ts`): on the “Diese App” level the one in the address, on
   * the instance level the one opened last, otherwise the start app; `null` without any app (ADR 0434).
   */
  rueckApp: RueckApp | null;
  navStatus: NavStatus | undefined;
}

/** Active entry or active level: tinted in the color of the instance or of its level (ADR 0538). */
const AKTIV = AKTIV_EINTRAG;
const RUHIG = 'text-shell-text hover:bg-shell-hover hover:text-shell-text-stark';

/**
 * The sidebar in administration mode (ADR 0432): “Zurück zur App” (back to the app), the switch
 * “Diese App | Instanz” (this app | instance) and below it the entries of **one** level with icons —
 * never the app's pages at the same time. What appears here comes from the registry (`register.ts`);
 * which entry is active comes from the address (`modus.ts`).
 */
export default function VerwaltungNav({ modus, rechte, rueckApp, navStatus }: Props) {
  const { t } = useTranslation();
  const { ebene, appSlug } = modus;
  const eintraege = sichtbareEintraege(ebene, rechte);
  const zurueck =
    verwaltungsEinstiege(modus, appSlug, rechte, rueckApp?.slug ?? null).zurueck ?? '/';
  // “Diese App” (this app): the app of the address, on the instance level that of the return path (ADR 0434).
  const dieseApp = appSlug ?? rueckApp?.slug ?? null;

  const zaehler = (e: VerwaltungsEintrag): { wert: number | undefined; label: string } | null => {
    if (e.zaehler === 'zugriffsanfragen') {
      const wert = navStatus?.openAccessRequests;
      return { wert, label: t('nav.badgeAccessRequests', { count: wert ?? 0 }) };
    }
    if (e.zaehler === 'betrieb') {
      const wert = betriebZahl(navStatus);
      return { wert, label: t('nav.badgeBetrieb', { count: wert ?? 0 }) };
    }
    return null;
  };

  return (
    <div className="flex min-h-0 flex-1 flex-col" data-testid="verwaltung-nav">
      <div className="flex flex-col gap-2.5 px-2 pt-3 pb-1">
        {/* The instance level names no app in the address (ADR 0434) — so the button names it:
            the app you came from, otherwise the start app; without any app it goes to the start page. */}
        <Link
          to={zurueck}
          data-testid="verwaltung-zurueck"
          className="flex min-h-9 items-center gap-2 rounded-md border border-shell-kante px-2.5 text-sm text-shell-zurueck transition-colors hover:bg-shell-hover"
        >
          <ArrowLeft className="h-4 w-4 shrink-0" aria-hidden="true" />
          <span className="truncate">
            {rueckApp
              ? t('verwaltung.zurueckZu', { app: appAnzeigeName(rueckApp, t) })
              : t('verwaltung.zurueckStart')}
          </span>
        </Link>

        {/* The app manager without instance admin (ADR 0333) has no second level — no switch. */}
        {darfInstanzVerwalten(rechte) && (
          <div
            role="group"
            aria-label={t('verwaltung.ebenenWahl')}
            className="flex gap-1 rounded-lg bg-shell-mulde p-1"
          >
            <EbenenKnopf
              ebene="app"
              aktiv={ebene === 'app'}
              ziel={einstiegsZiel('app', dieseApp, rechte)}
              label={t('verwaltung.ebeneApp')}
              ohneZiel={t('verwaltung.keineApp')}
            />
            <EbenenKnopf
              ebene="instanz"
              aktiv={ebene === 'instanz'}
              ziel={einstiegsZiel('instanz', null, rechte)}
              label={t('verwaltung.ebeneInstanz')}
              ohneZiel={t('verwaltung.keineApp')}
            />
          </div>
        )}

        <div className="truncate px-2 pt-0.5 text-[11px] font-semibold uppercase tracking-wider text-shell-leise">
          {ebene === 'instanz'
            ? t('verwaltung.ganzeInstanz')
            : rueckApp
              ? appAnzeigeName(rueckApp, t)
              : appSlug}
        </div>
      </div>

      <nav aria-label={t('verwaltung.navLabel')} className="flex-1 overflow-y-auto py-1">
        {eintraege.map((e, i) => {
          // A section (ADR 0452: “KI & Wissen”) starts with a heading above its first entry —
          // the entries without a section come above it.
          const abschnitt =
            e.abschnitt && e.abschnitt !== eintraege[i - 1]?.abschnitt ? e.abschnitt : null;
          const ziel = eintragsZiel(e, appSlug);
          const aktiv = modus.eintrag?.key === e.key;
          const z = zaehler(e);
          const Icon = e.icon;
          const inhalt = (
            <>
              <Icon className="h-4 w-4 shrink-0" aria-hidden="true" />
              <span className="min-w-0 flex-1 truncate">{t(e.titelKey)}</span>
              {z && <NavCount value={z.wert} label={z.label} />}
            </>
          );
          const klasse =
            'mx-2 my-px flex min-h-8 items-center gap-2.5 rounded-md px-2.5 text-[13.5px] transition-colors';
          const ueberschrift = abschnitt && (
            <div
              role="presentation"
              data-testid={`verwaltung-abschnitt-${abschnitt}`}
              className="mx-2 mt-4 mb-1 border-t border-shell-linie px-2.5 pt-3 text-[11px] font-semibold uppercase tracking-wider text-shell-leise"
            >
              {t(ABSCHNITT_TITEL[abschnitt])}
            </div>
          );
          if (!ziel) {
            return (
              <Fragment key={e.key}>
                {ueberschrift}
                <span
                  aria-disabled="true"
                  title={t('verwaltung.keineApp')}
                  data-testid={`verwaltung-eintrag-${e.key}`}
                  className={`${klasse} cursor-not-allowed text-shell-gesperrt`}
                >
                  {inhalt}
                </span>
              </Fragment>
            );
          }
          return (
            <Fragment key={e.key}>
              {ueberschrift}
              <Link
                to={ziel}
                aria-current={aktiv ? 'page' : undefined}
                data-testid={`verwaltung-eintrag-${e.key}`}
                className={`${klasse} ${aktiv ? `${AKTIV} ${AKTIV_STRICH_EINTRAG}` : RUHIG}`}
              >
                {inhalt}
              </Link>
            </Fragment>
          );
        })}
      </nav>
    </div>
  );
}

/** One half of the “Diese App | Instanz” switch. Not selectable without a target (no app). */
function EbenenKnopf({
  ebene,
  aktiv,
  ziel,
  label,
  ohneZiel,
}: {
  ebene: VerwaltungsEbene;
  aktiv: boolean;
  ziel: string | null;
  label: string;
  ohneZiel: string;
}) {
  const klasse =
    'flex min-h-8 flex-1 items-center justify-center rounded-md px-2 text-[13px] font-semibold transition-colors';
  if (!ziel) {
    return (
      <span
        aria-disabled="true"
        title={ohneZiel}
        data-testid={`verwaltung-ebene-${ebene}`}
        className={`${klasse} cursor-not-allowed text-shell-gesperrt`}
      >
        {label}
      </span>
    );
  }
  return (
    <Link
      to={ziel}
      aria-current={aktiv ? 'true' : undefined}
      data-testid={`verwaltung-ebene-${ebene}`}
      className={`${klasse} ${aktiv ? AKTIV : RUHIG}`}
    >
      {label}
    </Link>
  );
}

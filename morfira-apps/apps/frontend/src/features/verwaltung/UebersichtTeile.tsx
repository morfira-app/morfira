import type { ReactNode } from 'react';
import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../lib/format-locale.js';
import type { UseQueryResult } from '@tanstack/react-query';
import { ArrowRight } from 'lucide-react';

import NavCount from '../shell/NavCount.js';
import { eintragsZiel, type VerwaltungsEintrag } from './register.js';

/**
 * Building blocks of the overview pages (ADR 0433): state of a query, value with loading and
 * error state, list of hints and tiles. Each block hangs on **its own** query — if it fails,
 * only this block drops out, not the page.
 */

/** The state of a query, reduced to what a block has to show. */
export interface Stand<T> {
  laedt: boolean;
  fehler: boolean;
  daten: T | undefined;
}

/**
 * A disabled query (app not yet resolved) counts as loading, not as empty — otherwise “0 Seiten”
 * (0 pages) would show for a moment.
 */
export function stand<T>(q: Pick<UseQueryResult<T>, 'data' | 'isError'>): Stand<T> {
  return { laedt: !q.isError && q.data === undefined, fehler: q.isError, daten: q.data };
}

/** A value in flow: placeholder while loading, “not loaded” on error, otherwise the content. */
export function Wert<T>({
  stand: s,
  children,
}: {
  stand: Stand<T>;
  children: (daten: T) => ReactNode;
}) {
  const { t } = useTranslation();
  if (s.fehler) {
    return (
      <span className="text-content-faint" data-testid="uebersicht-wert-fehler">
        {t('verwaltung.uebersicht.nichtGeladen')}
      </span>
    );
  }
  if (s.laedt || s.daten === undefined) {
    return (
      <span
        className="inline-block h-3 w-16 animate-pulse rounded bg-surface-muted align-middle"
        role="status"
        aria-label={t('common.loading')}
      />
    );
  }
  return <>{children(s.daten)}</>;
}

/** Number in the language of the interface (“1.234” instead of “1234”). */
export function useZahl(): (n: number) => string {
  const { locale } = useFormatLocale();
  const format = new Intl.NumberFormat(locale);
  return (n) => format.format(n);
}

/** Heading of a section of the overview. */
export function Abschnitt({ titel, children }: { titel: string; children: ReactNode }) {
  return (
    <section className="flex flex-col gap-2">
      <h2 className="text-xs font-semibold uppercase tracking-wide text-content-muted">{titel}</h2>
      {children}
    </section>
  );
}

export interface Hinweis {
  key: string;
  text: string;
  /** The address of the place (`eintragsZiel`) and the tab there. */
  ziel: string;
  tab: string;
  zielLabel: string;
}

/**
 * Hints with a jump to the place. A hint appears only when its cause exists. “Nothing to do” only
 * once **all** sources have answered; if one fails, a line says that not everything has been
 * checked — a silent gap would look like “all done”.
 */
export function HinweisListe({
  hinweise,
  laedt,
  fehler,
}: {
  hinweise: Hinweis[];
  laedt: boolean;
  fehler: boolean;
}) {
  const { t } = useTranslation();
  const leer = hinweise.length === 0 && !laedt && !fehler;
  return (
    <div
      data-testid="uebersicht-hinweise"
      className="flex flex-col divide-y divide-edge rounded-lg border border-edge bg-surface"
    >
      {hinweise.map((h) => (
        <div
          key={h.key}
          data-testid={`uebersicht-hinweis-${h.key}`}
          className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 text-sm"
        >
          <span className="min-w-0 text-content">{h.text}</span>
          <Link
            to={h.ziel}
            search={{ tab: h.tab }}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-md border border-edge-strong px-3 py-1.5 text-sm font-medium text-content-strong transition-colors hover:bg-surface-muted"
          >
            {h.zielLabel}
            <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
          </Link>
        </div>
      ))}
      {laedt && (
        <div className="px-4 py-3" role="status" aria-label={t('common.loading')}>
          <span className="block h-3 w-2/3 animate-pulse rounded bg-surface-muted" />
        </div>
      )}
      {fehler && (
        <p
          data-testid="uebersicht-hinweise-fehler"
          className="px-4 py-3 text-sm text-content-muted"
        >
          {t('verwaltung.uebersicht.hinweiseTeilweise')}
        </p>
      )}
      {leer && (
        <p data-testid="uebersicht-nichts-zu-tun" className="px-4 py-3 text-sm text-content-muted">
          {t('verwaltung.uebersicht.nichtsZuTun')}
        </p>
      )}
    </div>
  );
}

/** What stands at the bottom of a tile — a key figure, if the page has a source for it. */
export type KachelFakten = Partial<Record<string, ReactNode>>;

/** The counter of a tile — the same as on the menu entry. */
export type KachelZaehler = Partial<Record<string, { wert: number | undefined; label: string }>>;

/**
 * One tile per menu item of the level, **from the registry** (`uebersichtsKacheln`): icon, title,
 * intro sentence, below it the key figure and at the title the counter. Target as in the menu
 * (`eintragsZiel`); without a target (app entry without an app) visible but not clickable.
 */
export function Kacheln({
  eintraege,
  appSlug,
  fakten,
  zaehler,
}: {
  eintraege: VerwaltungsEintrag[];
  /** The app of the address — only the “Diese App” level needs it (ADR 0434). */
  appSlug: string | null;
  fakten: KachelFakten;
  zaehler: KachelZaehler;
}) {
  const { t } = useTranslation();
  return (
    // Columns by the width of the content column, not of the window (menu column and app bar
    // take different amounts depending on the mode): one, from 28rem two, from 48rem three — six
    // tiles then stand 3 + 3 as in the draft.
    <div className="@container">
      <div className="grid grid-cols-1 gap-3 @md:grid-cols-2 @3xl:grid-cols-3">
        {eintraege.map((e) => {
          const ziel = eintragsZiel(e, appSlug);
          const Icon = e.icon;
          const z = zaehler[e.key];
          const fakt = fakten[e.key];
          const inhalt = (
            <>
              <span className="flex min-w-0 items-center gap-2.5">
                <span
                  aria-hidden="true"
                  className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[var(--app-accent,#4b5563)] text-[var(--accent-contrast,#fff)]"
                >
                  <Icon className="h-4 w-4" />
                </span>
                <span className="min-w-0 flex-1 truncate text-[15px] font-semibold text-content">
                  {t(e.titelKey)}
                </span>
                {z && <NavCount value={z.wert} label={z.label} />}
              </span>
              <span className="text-sm text-content-muted">{t(e.introKey)}</span>
              {fakt !== undefined && (
                <span className="mt-auto pt-1 text-xs font-semibold text-content-strong">
                  {fakt}
                </span>
              )}
            </>
          );
          const klasse =
            'flex min-h-28 min-w-0 flex-col items-start gap-1.5 rounded-lg border border-edge bg-surface p-4 text-left';
          if (!ziel) {
            return (
              <div
                key={e.key}
                aria-disabled="true"
                title={t('verwaltung.keineApp')}
                data-testid={`uebersicht-kachel-${e.key}`}
                className={`${klasse} cursor-not-allowed opacity-60`}
              >
                {inhalt}
              </div>
            );
          }
          return (
            <Link
              key={e.key}
              to={ziel}
              data-testid={`uebersicht-kachel-${e.key}`}
              className={`${klasse} transition-colors hover:border-edge-strong hover:bg-surface-sunken`}
            >
              {inhalt}
            </Link>
          );
        })}
      </div>
    </div>
  );
}

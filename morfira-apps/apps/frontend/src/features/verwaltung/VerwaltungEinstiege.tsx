import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { Building2, SlidersVertical, X } from 'lucide-react';

import NavCount from '../shell/NavCount.js';
import type { VerwaltungsModus } from './modus.js';

/**
 * The entry points into administration mode and the header bar inside it (ADR 0432, decision E2):
 * “Verwalten” (administer) in the build tools of the header (app level), the instance icon at the
 * bottom of the app bar (instance level), in the mode “Verwaltung schließen” (close administration)
 * and the title “Verwaltung · …”.
 *
 * The caller computes the targets via `einstiegsZiel` (`register.ts`) — for instance admins the
 * overview of the level (ADR 0433), for the app manager his one page.
 */

const KOPF_KNOPF =
  'inline-flex h-7 items-center gap-1.5 rounded px-2 text-sm font-medium text-kopf-text transition-colors hover:bg-kopf-hover hover:text-kopf-text-stark';

/**
 * The label of the two header buttons appears only where the header is wide enough
 * (`@container/kopf` on the `<header>`, from 64rem) — and in the phone's “Mehr” (more) panel. Below
 * that the icon remains with `aria-label` and tooltip: the header title takes precedence (ADR 0432,
 * section 6).
 */
const KOPF_BESCHRIFTUNG = 'hidden max-md:inline @5xl/kopf:inline';

/** “Verwalten” (administer) — only in app mode and only for those who may administer (the caller decides). */
export function VerwaltenKnopf({
  ziel,
  zahl,
  zahlLabel,
}: {
  ziel: string;
  zahl?: number | undefined;
  zahlLabel?: string;
}) {
  const { t } = useTranslation();
  return (
    <Link
      to={ziel}
      data-testid="verwaltung-oeffnen"
      aria-label={t('verwaltung.verwalten')}
      title={t('verwaltung.verwalten')}
      className={KOPF_KNOPF}
    >
      <SlidersVertical className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className={KOPF_BESCHRIFTUNG}>{t('verwaltung.verwalten')}</span>
      {zahlLabel && <NavCount value={zahl} label={zahlLabel} />}
    </Link>
  );
}

/** “Verwaltung schließen” (close administration) — leads where “Zurück zur App” (back to the app) leads. */
export function VerwaltungSchliessenKnopf({ ziel }: { ziel: string }) {
  const { t } = useTranslation();
  return (
    <Link
      to={ziel}
      data-testid="verwaltung-schliessen"
      aria-label={t('verwaltung.schliessen')}
      title={t('verwaltung.schliessen')}
      className={KOPF_KNOPF}
    >
      <X className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className={KOPF_BESCHRIFTUNG}>{t('verwaltung.schliessen')}</span>
    </Link>
  );
}

/**
 * The instance icon. `kachel` = at the bottom of the narrow app bar, `breit` = in the app bar with
 * name, `zeile` = at the bottom of the menu column when there is no app bar (modes `dropdown`, `tabs`,
 * `none` — spike V3). When active (instance level open) it carries the instance color; the counter is
 * the open important items of operations — otherwise nobody would see them behind the entry point.
 */
export function InstanzEinstieg({
  ziel,
  aktiv,
  zahl,
  variante,
}: {
  ziel: string;
  aktiv: boolean;
  zahl: number | undefined;
  variante: 'kachel' | 'breit' | 'zeile';
}) {
  const { t } = useTranslation();
  const label = t('verwaltung.instanzVerwalten');
  const zahlLabel = t('nav.badgeBetrieb', { count: zahl ?? 0 });
  const farbe = aktiv
    ? 'bg-instance-accent text-instance-accent-contrast'
    : 'text-shell-symbol hover:bg-shell-ueber hover:text-shell-text-stark';

  if (variante === 'kachel') {
    return (
      <Link
        to={ziel}
        title={label}
        aria-label={label}
        aria-current={aktiv ? 'true' : undefined}
        data-testid="verwaltung-instanz"
        className={`relative flex h-11 w-11 items-center justify-center rounded-lg transition-colors ${farbe}`}
      >
        <Building2 className="h-5 w-5" aria-hidden="true" />
        <NavCount value={zahl} label={zahlLabel} className="absolute -top-1 -right-1" />
      </Link>
    );
  }
  return (
    <Link
      to={ziel}
      title={label}
      aria-current={aktiv ? 'true' : undefined}
      data-testid="verwaltung-instanz"
      className={[
        'flex items-center gap-2 rounded-lg px-2 py-1.5 text-sm transition-colors',
        variante === 'breit' ? 'mx-2' : 'mx-2 mb-2',
        farbe,
      ].join(' ')}
    >
      <Building2 className="h-4 w-4 shrink-0" aria-hidden="true" />
      <span className="min-w-0 flex-1 truncate">{label}</span>
      <NavCount value={zahl} label={zahlLabel} />
    </Link>
  );
}

/**
 * The title of the header in administration mode: mode and level (“Verwaltung · Elektro Schmidt” or
 * “Verwaltung · Instanz Morfira”), next to it what the settings apply to. On the instance level there
 * is deliberately **no** app name — the pages there have nothing to do with the app.
 *
 * **The title takes precedence, the pill appears only where it fits completely.** It is a
 * repetition — title, breadcrumb and color already name the level. Hence a wrapping flex container
 * with the fixed height of one line and `overflow-hidden`: if the pill no longer fits next to the
 * title, it wraps into the second line and is gone; if the title itself does not fit, it truncates
 * within its line. Before, the pill sat `shrink-0` next to a truncatable title — at 820 px nothing
 * was left of the title, and the pill protruded under the search field. The row gap (`gap-y-8`)
 * pushes the second line entirely out of the visible area.
 */
export function VerwaltungKopfTitel({
  modus,
  appName,
  instanzName,
}: {
  modus: VerwaltungsModus;
  appName: string | undefined;
  instanzName: string;
}) {
  const { t } = useTranslation();
  const titel =
    modus.ebene === 'instanz'
      ? t('verwaltung.kopfInstanz', { instanz: instanzName })
      : t('verwaltung.kopfApp', { app: appName ?? modus.appSlug ?? '' });
  return (
    <span
      className="flex h-6 min-w-0 flex-wrap content-start items-center gap-x-2 gap-y-8 overflow-hidden"
      data-testid="verwaltung-kopf"
    >
      <span className="min-w-0 max-w-full truncate leading-6">{titel}</span>
      <span
        data-testid="verwaltung-kopf-pille"
        className="shrink-0 rounded-full border border-[var(--accent-linie,var(--app-accent,#4b5563))] px-2 text-xs leading-5 font-medium text-kopf-text"
      >
        {modus.ebene === 'instanz' ? t('verwaltung.giltInstanz') : t('verwaltung.giltApp')}
      </span>
    </span>
  );
}

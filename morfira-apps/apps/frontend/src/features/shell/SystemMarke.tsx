import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

/**
 * The mark of Morfira — the same file as the favicon (`public/favicon.svg`). It stands where the
 * operator has stored no system logo of their own (ADR 0472).
 */
export const MORFIRA_ZEICHEN = '/favicon.svg';

/** The image of the instance: the operator's system logo, otherwise the mark of Morfira. */
export function markenBild(systemLogo: string | null | undefined): string {
  return systemLogo || MORFIRA_ZEICHEN;
}

/**
 * The instance's mark at the top left of the app bar (ADR 0472) — the system logo from “Instanz ›
 * Erscheinungsbild” (Instance › Appearance) (`/api/branding`, already checked by `safeLogoSrc`),
 * without a logo of its own the mark of Morfira. A click leads to the start screen, like the name of
 * the installation above the menu.
 *
 * `kachel` (tile) = centered in the narrow bar (a wide company logo is fitted, not squashed),
 * `breit` (wide) = left-aligned in the bar with names.
 */
export default function SystemMarke({
  logo,
  variante,
}: {
  logo: string | null | undefined;
  variante: 'kachel' | 'breit';
}) {
  const { t } = useTranslation();
  return (
    <Link
      to="/"
      title={t('shell.toStart')}
      aria-label={t('shell.toStart')}
      data-testid="system-marke"
      data-eigenes-logo={logo ? 'ja' : 'nein'}
      className={[
        'flex items-center rounded-md',
        variante === 'kachel' ? 'h-10 w-10 justify-center' : 'h-10 min-w-0 px-1',
      ].join(' ')}
    >
      <img
        src={markenBild(logo)}
        alt=""
        className={
          variante === 'kachel'
            ? 'max-h-8 max-w-10 object-contain'
            : 'max-h-8 max-w-full object-contain'
        }
      />
    </Link>
  );
}

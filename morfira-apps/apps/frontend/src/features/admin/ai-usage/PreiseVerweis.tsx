import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from 'lucide-react';

import { eintragsZiel, verwaltungsEintrag } from '../../verwaltung/register.js';
import { KI_MODELLE_REITER_TITEL } from '../ki-modelle-gliederung.js';

/**
 * A sentence with a jump from “KI-Verbrauch” to the prices (ADR 0462): the price list and rates have lived since
 * phase 2 of “KI-Verwaltung vereinen” under “KI & Wissen › KI-Modelle › Preise” — the usage
 * continues to calculate with them. Target and path from the register and the list next to the bundle, not
 * copied.
 */
export default function PreiseVerweis() {
  const { t } = useTranslation();
  const eintrag = verwaltungsEintrag('ai-models');
  const ziel = eintrag ? eintragsZiel(eintrag, null) : null;
  const weg = [
    t('verwaltung.abschnitt.ki'),
    ...(eintrag ? [t(eintrag.titelKey)] : []),
    t(KI_MODELLE_REITER_TITEL.prices),
  ].join(' › ');
  return (
    <p data-testid="preise-verweis" className="max-w-3xl text-sm text-content-muted">
      {t('kiModelle.preiseVerweis')}{' '}
      {ziel ? (
        <Link
          to={ziel}
          search={{ tab: 'prices' }}
          className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline dark:text-blue-400"
        >
          {weg}
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      ) : (
        <span className="font-medium text-content">{weg}</span>
      )}
    </p>
  );
}

import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from '@tanstack/react-router';
import Vorlagen from '../elements/task-list/Vorlagen.js';

/**
 * The proposal of an answer, decided right below it
 * (ADR 0604). In the one bar every change is a proposal; the person sees the card with action,
 * values and preview here instead of having to go to Oversight. The card is the one of Oversight
 * (`Vorlagen`), narrowed to this proposal — one approval path, one fingerprint check (E22).
 * Once decided or expired, the card is gone; the bar says so and points to Oversight.
 */
export default function VorlageImGespraech({ appId, ids }: { appId: number; ids: number[] }) {
  const { t } = useTranslation();
  const [anzahl, setAnzahl] = useState<number | null>(null);
  return (
    <div className="mt-2 space-y-1" data-testid="mein-assistent-vorlage">
      <Vorlagen appId={appId} refreshKey={0} onAnzahl={setAnzahl} nurIds={ids} />
      {anzahl === 0 && (
        <p className="text-xs text-content-muted" data-testid="mein-assistent-vorlage-entschieden">
          {t('meinAssistent.vorlage.entschieden')}{' '}
          <Link to="/aufsicht" className="underline">
            {t('meinAssistent.vorlage.aufsicht')}
          </Link>
        </p>
      )}
    </div>
  );
}

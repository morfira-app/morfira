import { Navigate, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import UebersichtApp from './UebersichtApp.js';
import UebersichtInstanz from './UebersichtInstanz.js';
import { useVerwaltungsUmfeld } from './modus.js';
import {
  VERWALTUNG_REGISTER,
  einstiegsZiel,
  eintragSichtbar,
  type VerwaltungsEbene,
  type VerwaltungsRechte,
} from './register.js';

const KEINE_RECHTE: VerwaltungsRechte = { istAdmin: false, darfAppVerwalten: false };

/**
 * The overview page of a level (ADR 0433) — first menu entry and entry target of the level.
 *
 * **Permission first, then the queries.** Whoever does not see the entry “Übersicht” (overview; the
 * app manager without instance admin, ADR 0333) lands on their entry target; without one only a
 * sentence appears. The contents are separate components so that none of their queries arises before
 * this is settled — the endpoints behind are admin-only, and a 403 is not content.
 */
export default function VerwaltungUebersicht({ ebene }: { ebene: VerwaltungsEbene }) {
  const { t } = useTranslation();
  const umfeld = useVerwaltungsUmfeld();
  const params = useParams({ strict: false }) as { appSlug?: string };
  const appSlug = params.appSlug ?? null;
  const rechte = umfeld?.rechte ?? KEINE_RECHTE;
  const eintrag = VERWALTUNG_REGISTER.find((e) => e.uebersicht && e.ebene === ebene);

  if (!umfeld || !eintrag || !eintragSichtbar(eintrag, rechte)) {
    const ziel = einstiegsZiel(ebene, appSlug, rechte);
    if (ziel) return <Navigate to={ziel} replace />;
    return (
      <p className="text-sm text-content-muted" data-testid="verwaltung-uebersicht-gesperrt">
        {t('verwaltung.uebersicht.keinZugriff')}
      </p>
    );
  }
  if (ebene === 'app') {
    return appSlug ? <UebersichtApp appSlug={appSlug} umfeld={umfeld} /> : null;
  }
  return <UebersichtInstanz umfeld={umfeld} />;
}

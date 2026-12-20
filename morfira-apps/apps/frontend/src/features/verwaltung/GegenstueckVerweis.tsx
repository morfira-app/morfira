import { Link } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { ArrowRight } from 'lucide-react';
import { bestandteilSeitenOrt } from '@morfira/zod-schemas';

import {
  gegenstueck,
  instanzZiel,
  kiZiel,
  type Gegenstueck,
  type GegenstueckKey,
  type GegenstueckZiel,
} from './gegenstuecke.js';
import { useVerwaltungsUmfeld } from './modus.js';
import { verwaltungsEintrag } from './register.js';

/**
 * A sentence with a jump to the counterpart (ADR 0459): “What stands here — and where the related
 * thing stands.” The pairs and their targets are in `gegenstuecke.ts`; here only the presentation.
 */
function VerweisZeile({
  satz,
  ziel,
  label,
  testid,
  className,
}: {
  satz: string;
  ziel: GegenstueckZiel | null;
  label: string;
  testid: string;
  className?: string | undefined;
}) {
  return (
    <p
      data-testid="gegenstueck"
      data-paar={testid}
      className={className ?? 'max-w-3xl text-sm text-content-muted'}
    >
      {satz}{' '}
      {ziel ? (
        <Link
          to={ziel.to}
          search={{ tab: ziel.tab }}
          data-testid="gegenstueck-link"
          className="inline-flex items-center gap-1 font-medium text-blue-600 hover:underline dark:text-blue-400"
        >
          {label}
          <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
        </Link>
      ) : (
        // Without a target (the entry needs an app, and there is none) the path stays as text.
        <span className="font-medium text-content">{label}</span>
      )}
    </p>
  );
}

/**
 * “KI & Wissen › KI-Modelle › Modelle im Core” (AI & Knowledge › AI models › Models in Core) — the
 * path to a page of the AI administration, at its place from the outline (ADR 0461): if it stands
 * in a mixed entry of the instance outside “KI & Wissen”, the path begins with “Ganze Instanz”
 * (Whole instance) (“Ganze Instanz › Betrieb › Budgets im Core”).
 */
export function useKiWeg(): (seite: string) => string {
  const { t } = useTranslation();
  return (seite) => {
    const ort = bestandteilSeitenOrt('core-verwaltung', seite);
    const eintrag = ort ? verwaltungsEintrag(ort.eintrag) : undefined;
    const abschnitt =
      eintrag && !eintrag.abschnitt ? 'verwaltung.ganzeInstanz' : 'verwaltung.abschnitt.ki';
    return [
      t(abschnitt),
      ...(eintrag ? [t(eintrag.titelKey)] : []),
      t(`verwaltung.gegenstueck.seite.${seite}`),
    ].join(' › ');
  };
}

/**
 * The reference of a pair, from one of its two sides. `von="instanz"` stands on the instance's
 * side and jumps into the AI administration; `von="ki"` the other way round (rendered in the frame
 * of the AI administration, `BestandteilEintragSeite`).
 */
export default function GegenstueckVerweis({
  paar,
  von,
  className,
}: {
  paar: GegenstueckKey | Gegenstueck;
  von: 'instanz' | 'ki';
  className?: string;
}) {
  const { t } = useTranslation();
  const umfeld = useVerwaltungsUmfeld();
  const kiWeg = useKiWeg();
  const g = typeof paar === 'string' ? gegenstueck(paar) : paar;
  const satz = t(`verwaltung.gegenstueck.${g.key}.${von}`);
  if (von === 'instanz') {
    return (
      <VerweisZeile
        satz={satz}
        ziel={kiZiel(g.ki)}
        label={kiWeg(g.ki)}
        testid={g.key}
        className={className}
      />
    );
  }
  const eintrag = verwaltungsEintrag(g.instanz.eintrag);
  const ebene = eintrag?.ebene === 'app' ? 'verwaltung.ebeneApp' : 'verwaltung.ganzeInstanz';
  const label = [t(ebene), ...(eintrag ? [t(eintrag.titelKey)] : []), t(g.instanz.titelKey)].join(
    ' › '
  );
  return (
    <VerweisZeile
      satz={satz}
      ziel={instanzZiel(g.instanz, umfeld?.rueckApp?.slug ?? null)}
      label={label}
      testid={g.key}
      className={className}
    />
  );
}

/**
 * A jump to a page of the AI administration without a pair — at a secret that Core
 * manages there (`GEHEIMNIS_GEGENSTUECKE`).
 */
export function KiSeitenVerweis({
  seite,
  satz,
  className,
}: {
  seite: string;
  satz: string;
  className?: string;
}) {
  const kiWeg = useKiWeg();
  return (
    <VerweisZeile
      satz={satz}
      ziel={kiZiel(seite)}
      label={kiWeg(seite)}
      testid={`seite:${seite}`}
      className={className}
    />
  );
}

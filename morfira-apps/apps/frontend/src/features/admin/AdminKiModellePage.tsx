import { useMemo, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { bestandteilOrteDesEintrags } from '@morfira/zod-schemas';

import AdminTabs, { type AdminTab, type ReiterParameter } from './AdminTabs.js';
import AdminLlm from './AdminLlm.js';
import AdminLlmFreigaben from './AdminLlmFreigaben.js';
import AdminKiPreise from './AdminKiPreise.js';
import KiModelleKopf from './KiModelleKopf.js';
import {
  KI_MODELLE_REITER,
  KI_MODELLE_REITER_TITEL,
  istKiModelleReiter,
  type KiModelleReiter,
} from './ki-modelle-gliederung.js';
import {
  BestandteilReiter,
  bestandteilReiterTab,
  useBestandteilSeitenTitel,
} from '../verwaltung/BestandteilReiter.js';

/**
 * The component per app tab — complete, otherwise the type fails. “Verbindungen” (connections) is the
 * tab that was called “Verbindungen › KI-Modelle” of the instance until ADR 0462: `AdminLlm` without
 * `ConnectionScopeProvider` applies to the instance (the context is global without a provider).
 */
const KOMPONENTEN: Readonly<Record<KiModelleReiter, ComponentType>> = {
  connections: AdminLlm,
  grants: AdminLlmFreigaben,
  prices: AdminKiPreise,
};

/** Tab rule per app tab (ADR 0461): none reads a parameter of the address. */
const PARAMETER: Readonly<Record<KiModelleReiter, ReiterParameter>> = {
  connections: [],
  grants: [],
  prices: [],
};

/**
 * One sentence above a page of the bundle — what it is in this entry. Translated and set by the
 * frame, not in the bundle (it is German and stays without knowledge of the Administration, ADR 0459 § 2).
 * **One** component per page, built once: `AdminTabs` renders the tab without props, and a new
 * component on every render would rebuild the page on tab change.
 */
function seiteMitSatz(seite: string): ComponentType {
  return function SeiteMitSatz() {
    const { t } = useTranslation();
    return (
      <>
        <p data-testid="ki-modelle-satz" className="mb-4 max-w-3xl text-sm text-content-muted">
          {t(`kiModelle.satz.${seite}`)}
        </p>
        <BestandteilReiter bestandteil="core-verwaltung" slug={seite} />
      </>
    );
  };
}
const SEITEN: Readonly<Record<string, ComponentType>> = {
  models: seiteMitSatz('models'),
  setups: seiteMitSatz('setups'),
  playground: seiteMitSatz('playground'),
};

/**
 * **AI & Knowledge › AI models** (ADR 0462) — a mixed
 * entry (ADR 0461): the connections and prices of the apps next to the models in Core, the
 * assistants and the Core playground. Outline `ki-modelle-gliederung.ts`, locations of the
 * bundle pages from `BESTANDTEIL_SEITEN_ORTE`.
 *
 * **Both places of maintenance stay equal in rank** (E1/E5 c): nothing is derived from the other; the
 * entry puts both side by side and says in the header what exists in both worlds.
 *
 * It takes over the address of the former pure entry “Modelle & Kosten” (`/admin-global/ai-models`);
 * its tabs `models` and `playground` keep the same names here, `budgets` leads via the alias of the
 * outline to “Betrieb › Budgets im Core”. If the Core administration is missing, its notice affects
 * only its three tabs (`BestandteilReiter`) — connections and prices stay usable.
 */
export default function AdminKiModellePage() {
  const { t } = useTranslation();
  const orte = useMemo(() => bestandteilOrteDesEintrags('ai-models'), []);
  const titel = useBestandteilSeitenTitel(orte[0]?.bestandteil ?? null);

  const tabs: AdminTab[] = KI_MODELLE_REITER.flatMap((key): AdminTab[] => {
    if (istKiModelleReiter(key)) {
      return [
        {
          key,
          label: t(KI_MODELLE_REITER_TITEL[key]),
          Component: KOMPONENTEN[key],
          parameter: PARAMETER[key],
        },
      ];
    }
    const ort = orte.find((o) => o.reiter === key);
    if (!ort) return [];
    const reiter = bestandteilReiterTab(ort, titel?.get(ort.seite) ?? ort.seite);
    const mitSatz = SEITEN[ort.seite];
    return [mitSatz ? { ...reiter, Component: mitSatz } : reiter];
  });
  return <AdminTabs tabs={tabs} bereich="ai-models" unterzeile={<KiModelleKopf />} />;
}

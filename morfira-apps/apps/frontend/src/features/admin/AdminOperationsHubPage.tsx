import { useMemo, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { bestandteilOrteDesEintrags } from '@morfira/zod-schemas';

import AdminTabs, { type AdminTab, type ReiterParameter } from './AdminTabs.js';
import AdminSetup, { useSetupStatus } from './AdminSetup.js';
import AdminBetriebsCheck, { useBetriebsCheck } from './AdminBetriebsCheck.js';
import AdminStatusbericht from './AdminStatusbericht.js';
import AdminLeitstand from './AdminLeitstand.js';
import { AdminMonitoring } from './AdminMonitoring.js';
import AdminAiUsage from './AdminAiUsage.js';
import { AdminOperations } from './AdminOperations.js';
import { AdminBackups } from './AdminBackups.js';
import AdminRetention from './AdminRetention.js';
import AdminDbConsole from './db-console/AdminDbConsole.js';
import DbHealthPanel from './db-console/DbHealthPanel.js';
import {
  BETRIEB_GRUPPEN,
  BETRIEB_REITER_TITEL,
  istBetriebsReiter,
  type BetriebsReiter,
} from './betrieb-gliederung.js';
import {
  BestandteilReiter,
  bestandteilReiterTab,
  useBestandteilSeitenTitel,
} from '../verwaltung/BestandteilReiter.js';

/** The component per app tab — complete, otherwise the type fails. */
const KOMPONENTEN: Readonly<Record<BetriebsReiter, ComponentType>> = {
  check: AdminBetriebsCheck,
  betreuung: AdminStatusbericht,
  leitstand: AdminLeitstand,
  setup: AdminSetup,
  ops: AdminOperations,
  monitoring: AdminMonitoring,
  'db-health': DbHealthPanel,
  backups: AdminBackups,
  retention: AdminRetention,
  'ai-usage': AdminAiUsage,
  diagnose: AdminDbConsole,
};

/**
 * Tab rule per tab (ADR 0461): only “Läufe” (runs) reads its own parameters (`?run=`, the opened
 * run; `?rid=`, the identifier from Core, ADR 0466) — they move in, nothing else into another
 * tab.
 */
export const BETRIEB_REITER_PARAMETER: Readonly<Record<BetriebsReiter, ReiterParameter>> = {
  check: [],
  betreuung: [],
  leitstand: [],
  setup: [],
  ops: [],
  monitoring: ['run', 'rid'],
  'db-health': [],
  backups: [],
  retention: [],
  'ai-usage': [],
  diagnose: [],
};

/**
 * One sentence above a page of the bundle in “Betrieb” — what it limits here (ADR 0463, like the
 * sentences in “KI-Modelle”, ADR 0462): the budgets in Core limit only what runs in Core — its own
 * runs and every call through its gateway —, not Morfira. **One** component per page, built once
 * (`AdminTabs` renders the tab without props).
 */
function seiteMitSatz(seite: string): ComponentType {
  return function SeiteMitSatz() {
    const { t } = useTranslation();
    return (
      <>
        <p data-testid="ki-kosten-satz" className="mb-4 max-w-3xl text-sm text-content-muted">
          {t(`kiKosten.satz.${seite}`)}
        </p>
        <BestandteilReiter bestandteil="core-verwaltung" slug={seite} />
      </>
    );
  };
}
const SEITEN_MIT_SATZ: Readonly<Record<string, ComponentType>> = {
  budgets: seiteMitSatz('budgets'),
};

/**
 * “Betrieb” (operations) bundle (level “Instanz”, ADR 0098/0432): everything that concerns the running
 * operation of the instance — since ADR 0461 in four groups with a vertical secondary navigation
 * (`betrieb-gliederung.ts`): health, backup & retention, AI costs, tools.
 *
 * “Betriebs-Check” (operations check) comes **first** (ADR 0376): the one answer to “Is everything
 * OK, and what do I have to do?” — it is the page on which an operator without IT knowledge should
 * land, and from there it leads to the other tabs. The **setup** comes after it, as long as it is open;
 * once done, it becomes a row in the operations check and its tab goes
 * away — only once the state is loaded, so that a bookmark on `?tab=setup` does not redirect prematurely.
 *
 * **A mixed entry when the outline says so** (ADR 0461): a tab of the groups that is not a
 * component of the apps is the page of a built-in part (`BestandteilReiter`).
 */
export default function AdminOperationsHubPage() {
  const { t } = useTranslation();
  // Only for the checkmarks and the setup — the same queries then serve the tabs from the cache.
  const { data: setup } = useSetupStatus();
  const { data: check } = useBetriebsCheck();
  const orte = useMemo(() => bestandteilOrteDesEintrags('operations'), []);
  // Since ADR 0462 “Budgets im Core” is under “KI-Kosten”; without a page of a built-in part the checkmark would query nothing.
  const titel = useBestandteilSeitenTitel(orte[0]?.bestandteil ?? null);

  const tabs: AdminTab[] = BETRIEB_GRUPPEN.flatMap((g) =>
    g.reiter.flatMap((key): AdminTab[] => {
      if (istBetriebsReiter(key)) {
        if (key === 'setup' && setup?.complete === true) return [];
        const done = key === 'check' && check?.ampel === 'gruen';
        return [
          {
            key,
            label: t(BETRIEB_REITER_TITEL[key]),
            Component: KOMPONENTEN[key],
            parameter: BETRIEB_REITER_PARAMETER[key],
            gruppe: g.key,
            ...(done ? { done: true } : {}),
          },
        ];
      }
      const ort = orte.find((o) => o.reiter === key);
      if (!ort) return [];
      const reiter = bestandteilReiterTab(ort, titel?.get(ort.seite) ?? ort.seite);
      const mitSatz = SEITEN_MIT_SATZ[ort.seite];
      return [{ ...reiter, ...(mitSatz ? { Component: mitSatz } : {}), gruppe: g.key }];
    })
  );
  const gruppen = BETRIEB_GRUPPEN.map((g) => ({ key: g.key, label: t(g.titelKey) }));
  return <AdminTabs tabs={tabs} bereich="operations" gruppen={gruppen} />;
}

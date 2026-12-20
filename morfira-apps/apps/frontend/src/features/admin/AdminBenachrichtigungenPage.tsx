import { useMemo, type ComponentType } from 'react';
import { useTranslation } from 'react-i18next';
import { bestandteilOrteDesEintrags } from '@morfira/zod-schemas';

import AdminTabs, { type AdminTab, type ReiterParameter } from './AdminTabs.js';
import AdminAlarmEmpfaenger from './AdminAlarmEmpfaenger.js';
import AdminWerBekommtWas from './AdminWerBekommtWas.js';
import {
  BENACHRICHTIGUNGS_REITER,
  BENACHRICHTIGUNGS_REITER_TITEL,
  istBenachrichtigungsReiter,
  type BenachrichtigungsReiter,
} from './benachrichtigungen-gliederung.js';
import {
  BestandteilReiter,
  bestandteilReiterTab,
  useBestandteilSeitenTitel,
} from '../verwaltung/BestandteilReiter.js';

/** The component per tab of the apps — complete, otherwise the type fails. */
const KOMPONENTEN: Readonly<Record<BenachrichtigungsReiter, ComponentType>> = {
  empfaenger: AdminAlarmEmpfaenger,
  'wer-bekommt-was': AdminWerBekommtWas,
};

/** Tab rule per tab of the apps (ADR 0461): None reads a parameter of the address. */
const PARAMETER: Readonly<Record<BenachrichtigungsReiter, ReiterParameter>> = {
  empfaenger: [],
  'wer-bekommt-was': [],
};

/**
 * A sentence above a page of the bundle — what it is in this entry (as in “KI-Modelle”, ADR 0462
 * § 1): The channels are deprecated for mail because Morfira delivers the core's events itself; the
 * rules only create tasks in the core. **One** component per page, built once.
 */
function seiteMitSatz(seite: string): ComponentType {
  return function SeiteMitSatz() {
    const { t } = useTranslation();
    return (
      <>
        <p
          data-testid="benachrichtigungen-satz"
          className="mb-4 max-w-3xl text-sm text-content-muted"
        >
          {t(`benachrichtigungen.satz.${seite}`)}
        </p>
        <BestandteilReiter bestandteil="core-verwaltung" slug={seite} />
      </>
    );
  };
}
const SEITEN: Readonly<Record<string, ComponentType>> = {
  channels: seiteMitSatz('channels'),
  'event-rules': seiteMitSatz('event-rules'),
};

/**
 * **Whole instance › Benachrichtigungen** (notifications) (ADR 0465) — who is
 * notified of which event, from **one** hand: Morfira delivers (recipient list, mail with
 * login/TLS/OAuth2, messages in the bell), the core reports its events to Morfira.
 *
 * A mixed entry (ADR 0461) in “Ganze Instanz” (whole instance), not under “KI & Wissen”: An operations alarm
 * concerns the whole instance — disk, backup, core —, the core is one of several sources. If
 * the core administration is missing, its notice only affects its two tabs (`BestandteilReiter`).
 */
export default function AdminBenachrichtigungenPage() {
  const { t } = useTranslation();
  const orte = useMemo(() => bestandteilOrteDesEintrags('notifications'), []);
  const titel = useBestandteilSeitenTitel(orte[0]?.bestandteil ?? null);

  const tabs: AdminTab[] = BENACHRICHTIGUNGS_REITER.flatMap((key): AdminTab[] => {
    if (istBenachrichtigungsReiter(key)) {
      return [
        {
          key,
          label: t(BENACHRICHTIGUNGS_REITER_TITEL[key]),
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
  return <AdminTabs tabs={tabs} bereich="notifications" />;
}

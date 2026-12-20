import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { apiErrorLine } from '../../lib/api-error-text.js';
import { api } from '../../lib/api-client.js';
import AufrufTabelle, { type AufrufZeile } from './AufrufTabelle.js';

interface Antwort {
  zeilen: AufrufZeile[];
  connectoren: string[];
  operationen: string[];
}

const WIRKUNGEN = ['read', 'write', 'delete'] as const;
const AUSLOESER = ['agent', 'mensch', 'workflow', 'system'] as const;

/**
 * **Connector calls in Oversight** (ADR 0446 § 4): calls of connector operations by agents,
 * which the person vouches for — an admin additionally sees every writing and deleting call with “alle der Instanz”
 * (all of the instance). Filterable by connector, operation, effect and trigger. Period and “alle”
 * come from the page, so that both halves show the same.
 */
export default function ConnectorAufrufe({ tage, alle }: { tage: number; alle: boolean }) {
  const { t } = useTranslation();
  const [connector, setConnector] = useState('');
  const [operation, setOperation] = useState('');
  const [wirkung, setWirkung] = useState('');
  const [ausloeser, setAusloeser] = useState('');

  const suche = new URLSearchParams({ tage: String(tage) });
  if (alle) suche.set('alle', '1');
  if (connector) suche.set('connector', connector);
  if (operation) suche.set('operation', operation);
  if (wirkung) suche.set('wirkung', wirkung);
  if (ausloeser) suche.set('ausloeser', ausloeser);
  const { data, isLoading, error } = useQuery({
    queryKey: ['aufsicht', 'connector-aufrufe', suche.toString()],
    queryFn: () =>
      api.get<{ data: Antwort }>(`/api/apps/aufsicht/connector-aufrufe?${suche.toString()}`),
    select: (r) => r.data,
  });

  const feld = 'rounded border border-edge bg-surface px-2 py-1 text-sm text-content max-w-full';
  const auswahl = (
    label: string,
    wert: string,
    setzen: (v: string) => void,
    optionen: Array<{ wert: string; text: string }>,
    testId: string
  ) => (
    <label className="flex min-w-0 flex-col gap-0.5 text-xs text-content-muted">
      {label}
      <select
        value={wert}
        onChange={(e) => setzen(e.target.value)}
        className={feld}
        data-testid={testId}
      >
        <option value="">{t('connectorAufrufe.filter.alle')}</option>
        {optionen.map((o) => (
          <option key={o.wert} value={o.wert}>
            {o.text}
          </option>
        ))}
      </select>
    </label>
  );

  return (
    <section className="space-y-3" data-testid="aufsicht-connector-aufrufe">
      <div>
        <h2 className="text-base font-semibold text-content">{t('connectorAufrufe.titel')}</h2>
        <p className="text-sm text-content-muted">
          {alle ? t('connectorAufrufe.introAlle') : t('connectorAufrufe.intro')}
        </p>
      </div>
      <div className="grid grid-cols-2 gap-2 sm:flex sm:flex-wrap sm:items-end sm:gap-3">
        {auswahl(
          t('connectorAufrufe.filter.connector'),
          connector,
          (v) => {
            setConnector(v);
            setOperation('');
          },
          (data?.connectoren ?? []).map((c) => ({ wert: c, text: c })),
          'aufrufe-connector'
        )}
        {auswahl(
          t('connectorAufrufe.filter.operation'),
          operation,
          setOperation,
          (data?.operationen ?? []).map((o) => ({ wert: o, text: o })),
          'aufrufe-operation'
        )}
        {auswahl(
          t('connectorAufrufe.filter.wirkung'),
          wirkung,
          setWirkung,
          WIRKUNGEN.map((w) => ({ wert: w, text: t(`connectorAufrufe.wirkung.${w}`) })),
          'aufrufe-wirkung'
        )}
        {auswahl(
          t('connectorAufrufe.filter.ausloeser'),
          ausloeser,
          setAusloeser,
          AUSLOESER.map((a) => ({ wert: a, text: t(`connectorAufrufe.ausloeser.${a}`) })),
          'aufrufe-ausloeser'
        )}
      </div>
      {isLoading && <p className="text-sm text-content-muted">{t('connectorAufrufe.laedt')}</p>}
      {error && (
        <p role="alert" className="text-sm text-red-600 dark:text-red-400">
          {apiErrorLine(error, t)}
        </p>
      )}
      {data && data.zeilen.length === 0 && (
        <p className="text-sm text-content-muted">{t('connectorAufrufe.leer')}</p>
      )}
      {data && data.zeilen.length > 0 && (
        <AufrufTabelle zeilen={data.zeilen} testId="aufsicht-aufrufe" />
      )}
    </section>
  );
}

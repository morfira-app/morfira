import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import AufrufTabelle, { type AufrufZeile } from '../aufsicht/AufrufTabelle.js';

interface Uebersicht {
  tage: number;
  aufrufe: number;
  fehler: number;
  durchAgenten: number;
  letzte: AufrufZeile[];
}

/**
 * **Concise overview of the calls on the connector** (ADR 0446 § 4): calls, error rate and, of those, calls by
 * agents in the last seven days, on request the last ten — with polling in a cycle. Plus the
 * hint when agents can read the connector with a free path (no operations, switched on).
 */
export default function ConnectorAufrufUebersicht({
  connectorId,
  freierPfad,
}: {
  connectorId: number;
  /** No operations and switched on: agents read any path (ADR 0446 § 2). */
  freierPfad: boolean;
}) {
  const { t } = useTranslation();
  const [offen, setOffen] = useState(false);
  const { data } = useQuery({
    queryKey: ['connector-aufrufe', connectorId],
    queryFn: () =>
      api.get<{ data: Uebersicht }>(`/api/admin/http-connectors/${connectorId}/aufrufe?tage=7`),
    // A response without the expected shape shows nothing, instead of dragging the connector list down with it —
    // the overview is an extra under each row.
    select: (r): Uebersicht | null =>
      r?.data && typeof r.data.aufrufe === 'number' && Array.isArray(r.data.letzte) ? r.data : null,
    staleTime: 30_000,
  });

  return (
    // Sticks to the left and stays as wide as the screen: the connector list scrolls narrowly
    // sideways, and a row across the whole table width would be only half readable there.
    <div
      className="sticky left-0 max-w-[min(48rem,calc(100vw-2rem))] space-y-1.5 px-4 pb-2 text-xs"
      data-testid={`connector-aufrufe-${connectorId}`}
    >
      {freierPfad && (
        <p
          className="rounded border border-amber-300 bg-amber-50 px-2 py-1 text-amber-800 dark:border-amber-700 dark:bg-amber-950/40 dark:text-amber-300"
          data-testid="connector-freier-pfad"
        >
          {t('connectorAufrufe.freierPfad')}
        </p>
      )}
      {data && (
        <div className="flex flex-wrap items-center gap-x-3 gap-y-1 text-content-muted">
          <span className="font-medium text-content">
            {t('connectorAufrufe.uebersicht.titel', { tage: data.tage })}
          </span>
          <span data-testid="connector-aufrufe-zahlen">
            {data.aufrufe === 0
              ? t('connectorAufrufe.uebersicht.keine', { tage: data.tage })
              : t('connectorAufrufe.uebersicht.zahlen', {
                  count: data.aufrufe,
                  fehler: data.fehler,
                  quote: Math.round((data.fehler / data.aufrufe) * 100),
                  agenten: data.durchAgenten,
                })}
          </span>
          {data.letzte.length > 0 && (
            <button
              type="button"
              onClick={() => setOffen((o) => !o)}
              className="text-blue-600 hover:underline dark:text-blue-400"
              aria-expanded={offen}
            >
              {offen
                ? t('connectorAufrufe.uebersicht.verbergen')
                : t('connectorAufrufe.uebersicht.zeigen')}
            </button>
          )}
        </div>
      )}
      {data && offen && <AufrufTabelle zeilen={data.letzte} mitConnector={false} kompakt />}
    </div>
  );
}

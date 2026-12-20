import { schrittFehlerSatz, type SchrittFehlerTeile } from '../../shared/schritt-fehler-satz.js';
import { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { api } from '../../../lib/api-client.js';
import { workflowStatusClass } from './workflow-status-style.js';
import { schrittName, tabellenName, zustandName } from './beschriftung.js';
import { useErrorLine } from '../../../lib/use-error-line.js';

/** The log of a run for users, as `GET …/workflow-runs/:runId/protocol` returns it. */
export interface RunProtocolData {
  runId: number;
  workflowName: string;
  status: string;
  startedBy: string | null;
  startedAt: string | null;
  finishedAt: string | null;
  subject?: { collection: string; collectionLabel?: string | null; recordKey: string } | null;
  dueAt?: string | null;
  steps: Array<{
    index: number;
    label: string;
    /** Own name, otherwise `null` — displayed via `schrittName`. */
    name?: string | null;
    type: string;
    status: string;
    startedAt: string | null;
    finishedAt: string | null;
    anzeige: string | null;
    decision: string | null;
    decidedBy: string | null;
    comment: string | null;
    error: string | null;
    errorInfo?: SchrittFehlerTeile;
  }>;
  changedRecords: Array<{
    collection: string;
    collectionLabel?: string | null;
    recordKey: string;
    action: string;
    changedAt: string;
  }>;
}

/**
 * The log of a workflow run for users (ADR 0416):
 * per step name, state, log line and decision with reason; below that the records the run has
 * changed. Raw outputs and variables stay with the admin. Used by "Meine Aufgaben" (My tasks) and
 * the status matrix.
 */
export default function RunProtocol({ appId, runId }: { appId: number; runId: number }) {
  const { t } = useTranslation();
  const fehlerZeile = useErrorLine();
  const { locale } = useFormatLocale();
  const [data, setData] = useState<RunProtocolData | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let aktiv = true;
    setData(null);
    setError(null);
    api
      .get<{ data: RunProtocolData }>(`/api/apps/${appId}/workflow-runs/${runId}/protocol`)
      .then((res) => aktiv && setData(res.data))
      .catch((err: unknown) => {
        if (aktiv) setError(fehlerZeile(err));
      });
    return () => {
      aktiv = false;
    };
  }, [appId, runId, fehlerZeile]);

  if (error) {
    return <p className="text-xs text-red-600 dark:text-red-400">{error}</p>;
  }
  if (!data) {
    return (
      <p className="text-xs text-gray-400 dark:text-gray-500">{t('element.runProtocol.loading')}</p>
    );
  }
  return (
    <div className="flex flex-col gap-2 text-xs" data-testid="run-protocol">
      {data.subject && (
        <p className="text-gray-500 dark:text-gray-400">
          {t('element.runProtocol.subject', {
            collection: tabellenName(data.subject),
            key: data.subject.recordKey,
          })}
        </p>
      )}
      {data.dueAt && data.status === 'waiting' && (
        <p className="text-gray-500 dark:text-gray-400">
          {t('element.runProtocol.due', { date: new Date(data.dueAt).toLocaleString(locale) })}
        </p>
      )}
      <ol className="flex flex-col gap-1">
        {data.steps.map((s) => (
          <li
            key={s.index}
            className="flex flex-col gap-0.5 border-l-2 border-gray-200 dark:border-gray-700 pl-2"
          >
            <div className="flex items-center gap-2">
              <span className="font-medium text-gray-700 dark:text-gray-200">
                {schrittName(s, t)}
              </span>
              <span
                className={`inline-block px-1.5 rounded-full text-[10px] font-medium ${workflowStatusClass(s.status)}`}
              >
                {zustandName(s.status, t)}
              </span>
              {s.finishedAt && (
                <span className="text-gray-400 dark:text-gray-500">
                  {new Date(s.finishedAt).toLocaleString(locale)}
                </span>
              )}
            </div>
            {s.anzeige && <p className="text-gray-600 dark:text-gray-300">{s.anzeige}</p>}
            {s.decision && (
              <p className="text-gray-600 dark:text-gray-300">
                {t('element.runProtocol.decision', {
                  decision: t(`element.runProtocol.decisions.${s.decision}`, s.decision),
                  by: s.decidedBy ?? '—',
                })}
                {s.comment && (
                  <span className="italic">
                    {' '}
                    {t('element.runProtocol.comment', { comment: s.comment })}
                  </span>
                )}
              </p>
            )}
            {s.error && (
              <p className="text-red-600 dark:text-red-400">
                {schrittFehlerSatz(s.error, s.errorInfo, t)}
              </p>
            )}
          </li>
        ))}
      </ol>
      {data.changedRecords.length > 0 && (
        <div>
          <p className="font-medium text-gray-600 dark:text-gray-300">
            {t('element.runProtocol.changedRecords')}
          </p>
          <ul className="flex flex-col gap-0.5 text-gray-500 dark:text-gray-400">
            {data.changedRecords.map((r, i) => (
              <li key={i}>
                {tabellenName(r)} · <span className="font-mono">{r.recordKey}</span> ·{' '}
                {t(`element.runProtocol.actions.${r.action}`, r.action)}
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

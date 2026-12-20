import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { Sparkles } from 'lucide-react';

import { api } from '../../../lib/api-client.js';
import { useAiAssistantStore } from '../../../stores/ai-assistant-store.js';
import type { ChangedRecord, RunDetail, VarsDiff } from './types.js';
import { formatDuration, statusTone } from './format.js';
import { LaufKennung, LaufKiAufrufe } from './LaufFaden.js';
import { schrittFehlerSatz } from '../../shared/schritt-fehler-satz.js';
import { useDataRollback } from '../../shared/use-data-rollback.js';

/** Drill-down for a single failed run: header facts + per-step results with output/error. */
export default function RunDetailModal({
  kind,
  id,
  onClose,
}: {
  kind: 'action' | 'workflow';
  id: number;
  onClose: () => void;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const { data, isLoading } = useQuery({
    queryKey: ['monitoring-run', kind, id],
    queryFn: () => api.get<{ data: RunDetail }>(`/api/admin/monitoring/runs/${kind}/${id}`),
    select: (r) => r.data,
  });

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/40 p-4"
      onClick={onClose}
    >
      <div
        className="max-h-[85vh] w-full max-w-3xl overflow-auto rounded-xl bg-surface p-6 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-start justify-between">
          <div>
            <h3 className="text-base font-semibold text-content">
              {t('monitoring.runTitle', { kind, id })}
            </h3>
            {data && (
              <p className="text-sm text-content-subtle">
                {data.objectName ?? '—'}
                {data.appName ? ` · ${data.appName}` : ''}
              </p>
            )}
          </div>
          <div className="flex items-center gap-2">
            {/* Analysis entry (ADR 0084): open the panel with a prepared diagnostic message;
                the modal closes so that the assistant is visible. It is only sent on click. */}
            {data && data.status !== 'success' && (
              <button
                data-testid="run-analyze-ai"
                onClick={() => {
                  useAiAssistantStore.getState().openWithPrompt(
                    t('ai.analyzeRun', {
                      kind,
                      runId: id,
                      error: data.error ?? data.status,
                    })
                  );
                  onClose();
                }}
                className="flex items-center gap-1 rounded-lg px-3 py-1 text-sm text-blue-600 dark:text-blue-400 hover:bg-surface-muted"
              >
                <Sparkles size={14} />
                {t('ai.analyzeButton')}
              </button>
            )}
            <button
              onClick={onClose}
              className="rounded-lg px-3 py-1 text-sm text-content-muted hover:bg-surface-muted"
            >
              {t('common.close')}
            </button>
          </div>
        </div>

        {isLoading || !data ? (
          <p className="text-sm text-content-faint">{t('common.loading')}</p>
        ) : (
          <>
            <div className="mb-4 grid grid-cols-2 gap-3 text-sm sm:grid-cols-4">
              <Fact label={t('monitoring.colStatus')}>
                <span className={statusTone(data.status)}>{data.status}</span>
              </Fact>
              <Fact label={t('monitoring.colDuration')}>{formatDuration(data.durationMs)}</Fact>
              <Fact label={t('monitoring.startedBy')}>{data.startedBy ?? '—'}</Fact>
              <Fact label={t('monitoring.colStarted')}>
                {data.startedAt ? new Date(data.startedAt).toLocaleString(locale) : '—'}
              </Fact>
            </div>

            {/* The thread (ADR 0466): copyable identifier, AI costs, jump into Core. */}
            <div className="mb-4 text-sm">
              <p className="text-xs text-content-subtle">{t('monitoring.faden.kennung')}</p>
              <LaufKennung requestId={data.requestId ?? null} />
            </div>
            <LaufKiAufrufe requestId={data.requestId ?? null} ki={data.ki} />

            {data.error && (
              <pre className="mb-4 overflow-auto rounded-lg bg-red-50 dark:bg-red-950/40 p-3 text-xs text-red-700 dark:text-red-300">
                {schrittFehlerSatz(data.error, data.errorInfo, t)}
              </pre>
            )}

            <h4 className="mb-2 text-sm font-semibold text-content-muted">
              {t('monitoring.steps')}
            </h4>
            {data.steps.length === 0 ? (
              <p className="text-sm text-content-faint">{t('monitoring.noSteps')}</p>
            ) : (
              <ol className="space-y-2">
                {data.steps.map((s) => (
                  <li key={s.stepIndex} className="rounded-lg border border-edge p-3">
                    <div className="flex items-center justify-between text-sm">
                      <span className="font-mono text-content-strong">
                        #{s.stepIndex + 1} · {s.stepType}
                      </span>
                      <span className="flex items-center gap-3">
                        <span className="text-xs text-content-faint">
                          {formatDuration(s.durationMs)}
                        </span>
                        <span className={statusTone(s.status)}>{s.status}</span>
                      </span>
                    </div>
                    {s.error && (
                      <pre className="mt-2 overflow-auto rounded bg-red-50 dark:bg-red-950/40 p-2 text-xs text-red-700 dark:text-red-300">
                        {schrittFehlerSatz(s.error, s.errorInfo, t)}
                      </pre>
                    )}
                    {s.output != null && (
                      <pre className="mt-2 max-h-40 overflow-auto rounded bg-surface-sunken p-2 text-xs text-content-muted">
                        {JSON.stringify(s.output, null, 2)}
                      </pre>
                    )}
                    {s.varsDiff && <VarsDiffView diff={s.varsDiff} />}
                  </li>
                ))}
              </ol>
            )}

            {data.kind === 'workflow' && data.vars && (
              <details className="mt-4" data-testid="run-end-vars">
                <summary className="cursor-pointer text-sm font-semibold text-content-muted">
                  {data.status === 'waiting'
                    ? t('monitoring.endVarsWaiting')
                    : t('monitoring.endVars')}
                </summary>
                <pre className="mt-2 max-h-60 overflow-auto rounded bg-surface-sunken p-2 text-xs text-content-muted">
                  {JSON.stringify(data.vars, null, 2)}
                </pre>
              </details>
            )}

            {data.kind === 'workflow' && data.changedRecords && (
              <ChangedRecordsView
                records={data.changedRecords}
                runId={id}
                finished={data.status !== 'running' && data.status !== 'waiting'}
              />
            )}
          </>
        )}
      </div>
    </div>
  );
}

function Fact({ label, children }: { label: string; children: React.ReactNode }) {
  return (
    <div>
      <p className="text-xs text-content-subtle">{label}</p>
      <p className="text-content">{children}</p>
    </div>
  );
}

/** What a workflow step changed in the variables (ADR 0414), expandable per step. */
function VarsDiffView({ diff }: { diff: VarsDiff }) {
  const { t } = useTranslation();
  const neu = Object.keys(diff.neu ?? {});
  const geaendert = Object.keys(diff.geaendert ?? {});
  const entfernt = diff.entfernt ?? [];
  return (
    <details className="mt-2" data-testid="run-step-vars-diff">
      <summary className="cursor-pointer text-xs text-content-subtle">
        {t('monitoring.varsDiff')}:{' '}
        {[
          ...neu.map((k) => `+ ${k}`),
          ...geaendert.map((k) => `~ ${k}`),
          ...entfernt.map((k) => `− ${k}`),
        ].join(', ')}
      </summary>
      <pre className="mt-1 max-h-60 overflow-auto rounded bg-surface-sunken p-2 text-xs text-content-muted">
        {JSON.stringify(
          {
            ...(neu.length ? { [t('monitoring.varsNew')]: diff.neu } : {}),
            ...(geaendert.length ? { [t('monitoring.varsChanged')]: diff.geaendert } : {}),
            ...(entfernt.length ? { [t('monitoring.varsRemoved')]: entfernt } : {}),
          },
          null,
          2
        )}
      </pre>
    </details>
  );
}

/**
 * The records that a workflow run changed — from the history (ADR 0414) — and, once the run has
 * finished, the undo of exactly these changes (ADR 0615): the same preview, question and result as
 * for an AI run (`useDataRollback`).
 */
function ChangedRecordsView({
  records,
  runId,
  finished,
}: {
  records: ChangedRecord[];
  runId: number;
  finished: boolean;
}) {
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const [fehler, setFehler] = useState('');
  const ruecknahme = useDataRollback(
    (id) => `/api/admin/workflow-runs/${id}/data-rollback`,
    setFehler
  );
  const erledigt = ruecknahme.rolledBack.get(runId);
  return (
    <div className="mt-4" data-testid="run-changed-records">
      <h4 className="mb-1 text-sm font-semibold text-content-muted">
        {t('monitoring.changedRecords')}
      </h4>
      <p className="mb-2 text-xs text-content-faint">{t('monitoring.changedRecordsHint')}</p>
      {records.length > 0 && finished && (
        <div className="mb-2">
          {erledigt ? (
            <p className="text-xs text-content-muted" data-testid="run-data-rolled-back">
              {erledigt}
            </p>
          ) : (
            <button
              type="button"
              data-testid="run-data-rollback"
              disabled={ruecknahme.rollingBack !== null}
              onClick={() => void ruecknahme.rollback(runId)}
              className="rounded-lg border border-edge px-3 py-1 text-xs text-content hover:bg-surface-muted disabled:opacity-50"
            >
              {ruecknahme.rollingBack === runId
                ? t('ai.build.dataRollingBack')
                : t('ai.build.dataRollback')}
            </button>
          )}
          {fehler && (
            <p role="alert" className="mt-1 text-xs text-red-600 dark:text-red-400">
              {fehler}
            </p>
          )}
        </div>
      )}
      {records.length === 0 ? (
        <p className="text-sm text-content-faint">{t('monitoring.noChangedRecords')}</p>
      ) : (
        <ul className="space-y-1">
          {records.map((r, i) => (
            <li key={i} className="rounded border border-edge p-2 text-xs">
              <details>
                <summary className="cursor-pointer text-content">
                  <span className="font-mono">
                    {r.collection} · {r.recordKey}
                  </span>{' '}
                  <span className="text-content-subtle">
                    {r.action}
                    {r.changedAt ? ` · ${new Date(r.changedAt).toLocaleString(locale)}` : ''}
                  </span>
                </summary>
                <pre className="mt-1 max-h-40 overflow-auto rounded bg-surface-sunken p-2 text-content-muted">
                  {JSON.stringify({ before: r.before, after: r.after }, null, 2)}
                </pre>
              </details>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}

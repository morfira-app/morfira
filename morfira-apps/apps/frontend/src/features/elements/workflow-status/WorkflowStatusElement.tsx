import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useParams } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import { api } from '../../../lib/api-client.js';
import DataTable, { type DataTableColumn } from '../table/DataTable.js';
import { decisionClass, workflowStatusClass } from '../workflow/workflow-status-style.js';
import RunProtocol from '../workflow/RunProtocol.js';
import { schrittName, zustandName } from '../workflow/beschriftung.js';
import { resolveTokens } from '@morfira/token-resolver';
import { usePageContext } from '../../page-context/use-page-context.js';
import { usePageValuesVersion } from '../../page-context/use-element-value.js';
import { startBezug } from '../workflow-trigger/start-bezug.js';
import {
  visibleSteps,
  cellState,
  runOutcome,
  type WfStatusData,
  type WfStatusRun,
} from './workflow-matrix.js';
import type { ElementProps } from '../registry.js';
import { useEigeneKarte } from '../abschnitt.js';
import ElementGearSlot from '../ElementGearSlot.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { schrittFehlerSatz } from '../../shared/schritt-fehler-satz.js';

interface WorkflowSource {
  workflowId?: number;
  steps?: string[];
  interactionPageSlug?: string;
}

interface WorkflowStatusConfig {
  title?: string;
  /** Log expandable per run (ADR 0416, default on). */
  showProtocol?: boolean;
  /** Only runs for a record (ADR 0417): table and key (token template). */
  subjectCollection?: string;
  subjectKey?: string;
  maxEntries?: number;
  autoRefresh?: boolean;
  workflowSource?: WorkflowSource;
  /** Legacy (migration 017): workflowId was top-level; still supported as a fallback. */
  workflowId?: number;
}

/**
 * Run×step matrix of a workflow: rows = runs, column 1 = run key data, further columns = the
 * (chosen) workflow steps with colored status (`GET /api/apps/:appId/workflow-status`, RBAC viewer).
 * If a run waits at a step assigned to the current user, the cell becomes a jump to the configured
 * interaction page (`?runId=`). Table via the shared `DataTable` building block.
 */
export default function WorkflowStatusElement({ element, appId }: ElementProps) {
  // The card of its own — from look generation 2 from the tokens of the section card (ADR 0479).
  const karte = useEigeneKarte(element);
  const { t } = useTranslation();
  const { locale } = useFormatLocale();
  const navigate = useNavigate();
  const params = useParams({ strict: false }) as { appSlug?: string };
  const config = element.config as unknown as WorkflowStatusConfig;

  const source = config.workflowSource ?? {};
  const workflowId = source.workflowId ?? config.workflowId;
  const maxEntries = config.maxEntries ?? 10;
  // Record filter (ADR 0417): the key follows the values of the page (`${params.id}` …).
  const ctx = usePageContext();
  usePageValuesVersion();
  const bezug = startBezug(config.subjectCollection, config.subjectKey, (v) =>
    resolveTokens(v, ctx.getTree())
  ).subject;
  const bezugKey = bezug ? `${bezug.collection}\u0000${bezug.recordKey}` : '';
  // A filter is configured but its key is still empty: load nothing instead of showing all runs.
  const wartetAufBezug = !!config.subjectCollection && !bezug;

  const [data, setData] = useState<WfStatusData | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const fetchData = useCallback(async () => {
    if (!workflowId || wartetAufBezug) return;
    setLoading(true);
    setError(null);
    try {
      const qs = new URLSearchParams({ workflowId: String(workflowId), limit: String(maxEntries) });
      if (bezug) {
        qs.set('subjectCollection', bezug.collection);
        qs.set('subjectKey', bezug.recordKey);
      }
      const res = await api.get<{ data: WfStatusData }>(
        `/api/apps/${appId}/workflow-status?${qs.toString()}`
      );
      setData(res.data);
    } catch (err) {
      setError(apiErrorLine(err, t));
    } finally {
      setLoading(false);
    }
    // `bezugKey` combines table and key; the object itself is new on every render.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [appId, workflowId, maxEntries, bezugKey, wartetAufBezug]);

  useEffect(() => {
    void fetchData();
  }, [fetchData]);

  // Optional auto-refresh, so that waiting/running runs stay current.
  useEffect(() => {
    if (!config.autoRefresh) return;
    const id = setInterval(() => void fetchData(), 15_000);
    return () => clearInterval(id);
  }, [config.autoRefresh, fetchData]);

  const jumpToInteraction = useCallback(
    (run: WfStatusRun) => {
      // The page sits at the step (ADR 0416); that of the element is the fallback.
      const slug = run.waiting?.pageSlug || source.interactionPageSlug;
      if (!slug || !params.appSlug) return;
      void navigate({ to: `/${params.appSlug}/${slug}?runId=${run.id}` });
    },
    [navigate, params.appSlug, source.interactionPageSlug]
  );
  const [protokollLauf, setProtokollLauf] = useState<number | null>(null);

  const steps = visibleSteps(data?.steps ?? [], source.steps);
  // Labels: unknown values appear raw instead of not at all.
  const stateLabel = (status: string) => zustandName(status, t);
  const decisionLabel = (key: string) => t(`element.workflowStatus.decisions.${key}`, key);

  const columns: DataTableColumn<WfStatusRun>[] = [
    {
      id: 'workflow',
      header: t('element.workflowStatus.workflow'),
      accessor: (row) => row.startedAt,
      sortable: true,
      cell: (row) => {
        const outcome = runOutcome(row, data?.steps ?? []);
        return (
          <div className="flex flex-col gap-0.5 min-w-[10rem]">
            <span
              className={`inline-block w-fit px-2 py-0.5 rounded-full text-xs font-medium ${
                outcome.kind === 'decision'
                  ? decisionClass(outcome.key)
                  : workflowStatusClass(row.status)
              }`}
              title={stateLabel(row.status)}
            >
              {outcome.kind === 'decision' ? decisionLabel(outcome.key) : stateLabel(row.status)}
            </span>
            <span className="text-xs text-gray-500 dark:text-gray-400">
              {new Date(row.startedAt).toLocaleString(locale)}
              {row.startedBy ? ` · ${t('element.workflowStatus.by')} ${row.startedBy}` : ''}
            </span>
            {row.error && (
              <span
                className="text-xs text-red-600 dark:text-red-400 truncate"
                title={schrittFehlerSatz(row.error, row.errorInfo, t)}
              >
                {schrittFehlerSatz(row.error, row.errorInfo, t)}
              </span>
            )}
            {config.showProtocol !== false && (
              <button
                type="button"
                onClick={() => setProtokollLauf(protokollLauf === row.id ? null : row.id)}
                className="w-fit text-[11px] text-blue-600 dark:text-blue-400 hover:underline"
              >
                {protokollLauf === row.id
                  ? t('element.workflowStatus.hideProtocol')
                  : t('element.workflowStatus.showProtocol')}
              </button>
            )}
          </div>
        );
      },
    },
    ...steps.map(
      (step): DataTableColumn<WfStatusRun> => ({
        id: `step-${step.nodeId}`,
        header: (
          <span className="truncate" title={`${schrittName(step, t)} (${step.type})`}>
            {schrittName(step, t)}
          </span>
        ),
        align: 'center',
        cell: (row) => {
          const state = cellState(row, step);
          if (!state.status) {
            return <span className="text-gray-300 dark:text-gray-600">·</span>;
          }
          const label = state.decision ? decisionLabel(state.decision) : stateLabel(state.status);
          const title = state.interactive
            ? state.message || t('element.workflowStatus.actNow')
            : (state.error && schrittFehlerSatz(state.error, state.errorInfo, t)) ||
              `${schrittName(step, t)}: ${label}`;
          const chip = `inline-flex items-center justify-center rounded-full px-2 py-0.5 text-xs font-medium ${
            state.decision ? decisionClass(state.decision) : workflowStatusClass(state.status)
          }`;
          if (state.interactive) {
            return (
              <button
                type="button"
                onClick={() => jumpToInteraction(row)}
                title={title}
                className={`${chip} ring-2 ring-amber-400 hover:ring-amber-500 cursor-pointer transition-shadow`}
              >
                {label} →
              </button>
            );
          }
          return (
            <span className={chip} title={title}>
              {label}
            </span>
          );
        },
      })
    ),
  ];

  return (
    <div className={`flex flex-col gap-2 h-full ${karte.flaeche} p-4`} {...karte.attribut}>
      <div className="flex items-center justify-between">
        <h3 className={karte.titel('text-sm font-semibold text-gray-700 dark:text-gray-200')}>
          {config.title || data?.workflow.name || t('element.workflowStatus.defaultTitle')}
        </h3>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => void fetchData()}
            disabled={loading || !workflowId}
            className="px-2 py-1 text-xs bg-gray-100 dark:bg-gray-700 text-gray-600 dark:text-gray-300 rounded hover:bg-gray-200 dark:hover:bg-gray-700 disabled:opacity-50 transition-colors"
          >
            {loading ? t('element.workflowStatus.loading') : t('element.workflowStatus.refresh')}
          </button>
          <ElementGearSlot />
        </div>
      </div>

      {!workflowId ? (
        <div className="text-xs text-gray-400 dark:text-gray-500 bg-gray-50 dark:bg-gray-900 border border-gray-100 dark:border-gray-700 rounded-lg p-3">
          {t('element.workflowStatus.noWorkflow')}
        </div>
      ) : error ? (
        <div className="text-xs text-red-600 dark:text-red-400 bg-red-50 dark:bg-red-950/40 border border-red-100 rounded-lg p-3">
          {error}
        </div>
      ) : (
        <div className="overflow-x-auto">
          <DataTable
            data={data?.runs ?? []}
            columns={columns}
            getRowId={(row) => String(row.id)}
            compact
            emptyText={t('element.workflowStatus.empty')}
          />
          {protokollLauf !== null && (
            <div className="mt-2 pt-2 border-t border-gray-100 dark:border-gray-700">
              <p className="mb-1 text-xs font-medium text-gray-600 dark:text-gray-300">
                {t('element.workflowStatus.protocolOf', { runId: protokollLauf })}
              </p>
              <RunProtocol appId={appId} runId={protokollLauf} />
            </div>
          )}
        </div>
      )}
    </div>
  );
}

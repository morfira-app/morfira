import { useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import type { Application } from '@morfira/types';

import { workflowConfigSchema, workflowNodeSchema } from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import BuilderShellLayout, {
  BuilderBody,
  BuilderFullBleedPanel,
  BuilderManagerColumn,
  BuilderToolbarDivider,
  BuilderToolbarToggle,
} from '../builder-shell/BuilderShellLayout.js';
import { firstConfigIssue } from './flow-builder/validate-graph.js';
import FlowEditor from './flow-builder/FlowEditor.js';
import { configToFlow, flowToConfig, type FlowValue } from './flow-builder/node-adapter.js';
import {
  allWrittenVars,
  collectConnectorCallProblems,
  collectHttpRequestOverrideProblems,
  collectPollTriggerProblems,
  collectFlowProblems,
  collectWorkflowVarProblems,
  serializationProblem,
  type BuilderProblem,
  type FlowProblemConfig,
} from '@morfira/builder-shared';
import TestRunControl from './flow-builder/TestRunControl.js';
import { buildRunOverlay, type RunOverlay } from './flow-builder/run-overlay.js';
import { withReadableLayout } from './flow-builder/auto-layout.js';
import { stepCategory } from './flow-builder/step-categories.js';
import { ConfigVersionsPanel } from './ConfigVersionsPanel.js';
import { WorkflowStepFields } from './WorkflowStepFields.js';
import { WorkflowManagerBar } from './WorkflowManagerBar.js';
import { useConnectorCallLookup, useHttpConnectors } from './use-http-connectors.js';
import AbfrageAusloeser from './workflow-abfrage/AbfrageAusloeser.js';
import AbfrageZustand from './workflow-abfrage/AbfrageZustand.js';
import {
  abfrageFormularAus,
  abfrageKonfigAus,
  abfrageSchemaFehler,
  leeresAbfrageFormular,
  type AbfrageFormular,
} from './workflow-abfrage/abfrage-form.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { affectedWaitingRuns, confirmAbortWaitingRuns } from './waiting-runs.js';
import {
  abfrageFehlertext,
  bestaetigeStandZuruecksetzen,
  standZuruecksetzenNoetig,
} from './workflow-abfrage/stand-rueckfrage.js';
import {
  WF_STEP_TYPES,
  emptyWfStep,
  editableFromWfStep,
  wfStepToPayload,
  type EditableWorkflowStep,
} from './workflow-steps.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

type TriggerType = 'manual' | 'event' | 'cron' | 'poll';

interface Subscription {
  id: number;
  event_pattern: string;
  filter_config: Record<string, unknown>;
  is_active: boolean;
}

interface FullWorkflow {
  id: number;
  name: string;
  description: string | null;
  trigger_type: TriggerType;
  trigger_config: { intervalSeconds?: number; cronExpression?: string } & Record<string, unknown>;
  config: unknown;
  is_active: boolean;
  subscriptions: Subscription[];
}

/**
 * The workflow editor knows no app (ADR 0434, spike V2): workflows are instance-wide
 * (`appId: null`), each step chooses its target app itself (`targetAppId` from the app list), and
 * test run, versions and subscriptions hang only on the workflow identifier. It lives under
 * `/admin-global/workflows[/$workflowId]`.
 */
interface Props {
  /** Undefined → create mode. */
  workflowId?: number;
}

const fieldCls =
  'w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

/**
 * One editor per workflow: name, content, unsaved marker and messages belong to exactly one
 * record. The list and “Neu” (new) only change the address — the route does not rebuild the editor in the process.
 * Without the key, what belonged to the previously opened workflow stayed under “anlegen” (create),
 * and saving silently created a copy.
 */
export default function WorkflowBuilderShell(props: Props) {
  return <WorkflowEditor key={props.workflowId ?? 'neu'} {...props} />;
}

function WorkflowEditor({ workflowId }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const isEdit = workflowId !== undefined;

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [triggerType, setTriggerType] = useState<TriggerType>('manual');
  const [intervalSeconds, setIntervalSeconds] = useState('');
  const [cronExpression, setCronExpression] = useState('');
  // Polling trigger (ADR 0445): its own form; switched on via its own switch.
  const [abfrage, setAbfrage] = useState<AbfrageFormular>(leeresAbfrageFormular);
  const [isActive, setIsActive] = useState(true);
  // “Enabled” is sent only if the switch was moved (K3) — otherwise a stale tab brings
  // a deleted workflow back on save, and every save would check a switch-on.
  const [activeBewegt, setActiveBewegt] = useState(false);
  const [flow, setFlow] = useState<FlowValue<EditableWorkflowStep>>(() =>
    configToFlow<EditableWorkflowStep>(null, editableFromWfStep)
  );
  // Changes whenever a loaded workflow arrives → remounts FlowEditor so it re-seeds from `flow`.
  const [seedKey, setSeedKey] = useState(isEdit ? 'loading' : 'new');
  const [isDirty, setIsDirty] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [error, setError] = useState('');

  const { data: apps } = useQuery({
    queryKey: ['apps'],
    queryFn: () => api.get<{ data: Application[] }>('/api/apps'),
    select: (r) => r.data,
  });

  const { data: workflow } = useQuery({
    queryKey: ['admin-workflow', workflowId],
    queryFn: () => api.get<{ data: FullWorkflow }>(`/api/admin/workflows/${workflowId}`),
    select: (r) => r.data,
    enabled: isEdit,
  });

  useEffect(() => {
    if (!workflow) return;
    setName(workflow.name);
    setDescription(workflow.description ?? '');
    setTriggerType(workflow.trigger_type);
    setIntervalSeconds(
      workflow.trigger_config.intervalSeconds ? String(workflow.trigger_config.intervalSeconds) : ''
    );
    setCronExpression(workflow.trigger_config.cronExpression ?? '');
    setAbfrage(
      workflow.trigger_type === 'poll'
        ? abfrageFormularAus(workflow.trigger_config)
        : leeresAbfrageFormular()
    );
    setIsActive(workflow.is_active);
    setActiveBewegt(false);
    setFlow(
      withReadableLayout(configToFlow<EditableWorkflowStep>(workflow.config, editableFromWfStep))
    );
    setSeedKey(`w${workflowId}`);
    setIsDirty(false);
  }, [workflow, workflowId]);

  type SpeicherOpts = { abortWaitingRuns?: boolean; resetPollState?: boolean };
  const mutation = useMutation({
    mutationFn: (opts: SpeicherOpts = {}) => {
      // A cron expression takes precedence over the fixed interval (see workflowTriggerConfigSchema).
      const triggerConfig =
        triggerType === 'poll'
          ? abfrageKonfigAus(abfrage)
          : triggerType === 'cron'
            ? cronExpression.trim()
              ? { cronExpression: cronExpression.trim() }
              : intervalSeconds
                ? { intervalSeconds: Number(intervalSeconds) }
                : undefined
            : undefined;
      const body = {
        name,
        // Always send it: an emptied field should empty the description (the server makes it `null`).
        description,
        triggerType,
        triggerConfig,
        config: flowToConfig(flow, wfStepToPayload),
        ...(activeBewegt ? { isActive } : {}),
      };
      if (isEdit) {
        return api.put(`/api/admin/workflows/${workflowId}`, {
          ...body,
          ...(opts.abortWaitingRuns ? { abortWaitingRuns: true } : {}),
          ...(opts.resetPollState ? { resetPollState: true } : {}),
        });
      }
      // A new workflow with polling in a cycle is created switched off (K3) — as with the assistant.
      return api.post<{ data: { id: number } }>('/api/admin/workflows', {
        ...body,
        isActive: activeBewegt ? isActive : triggerType !== 'poll',
      });
    },
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['admin-workflows'] });
      if (isEdit) {
        void qc.invalidateQueries({ queryKey: ['admin-workflow', workflowId] });
        void qc.invalidateQueries({ queryKey: ['admin-workflow-abfrage', workflowId] });
        setIsDirty(false);
        setActiveBewegt(false);
      } else {
        const newId = (res as { data?: { id?: number } }).data?.id;
        if (typeof newId === 'number') {
          void navigate({
            to: '/admin-global/workflows/$workflowId',
            params: { workflowId: String(newId) },
          });
        }
      }
    },
    onError: async (err, opts) => {
      // ADR 0309: the new version would hit waiting runs — ask first, then save with abort.
      const runs = affectedWaitingRuns(err);
      if (runs) {
        if (await confirmAbortWaitingRuns(confirm, t, runs)) {
          mutation.mutate({ ...opts, abortWaitingRuns: true });
        }
        return;
      }
      // ADR 0445 (M2): the change invalidates the polling state — never reset silently.
      if (standZuruecksetzenNoetig(err)) {
        if (await bestaetigeStandZuruecksetzen(confirm, t)) {
          mutation.mutate({ ...opts, resetPollState: true });
        }
        return;
      }
      // 409 with `details.grund` (e.g. a poll is running right now) in the language of the interface (K-d).
      setError(abfrageFehlertext(err, t));
    },
  });

  const [selectRequest, setSelectRequest] = useState<{ id: string; nonce: number } | null>(null);
  const [runOverlay, setRunOverlay] = useState<RunOverlay | null>(null);

  // Test run (ADR 0055): start the stored workflow (NO dryRun — workflows are deliberately
  // not atomic, ADR 0019) and poll the run until the terminal/waiting state; then lay the
  // step log as an overlay on the graph. `waiting` (approval/interaction) is
  // a legitimate end state of the test run.
  const runTest = async (input: Record<string, unknown>) => {
    setRunOverlay(null);
    const res = await api.post<{ data: { runId: number; status: string } }>(
      `/api/admin/workflows/${workflowId}/run`,
      { vars: input }
    );
    const runId = res.data.runId;
    type Detail = {
      status: string;
      durationMs: number | null;
      error: string | null;
      steps: Array<{
        nodeId: string | null;
        status: string;
        durationMs: number | null;
        error: string | null;
      }>;
    };
    let detail: Detail | null = null;
    for (let attempt = 0; attempt < 15; attempt++) {
      const d = await api.get<{ data: Detail }>(`/api/admin/monitoring/runs/workflow/${runId}`);
      detail = d.data;
      if (detail.status !== 'running' && detail.status !== 'pending') break;
      await new Promise((r) => setTimeout(r, 2000));
    }
    setRunOverlay(detail ? buildRunOverlay(detail.steps) : null);
    return {
      status: detail?.status ?? 'running',
      durationMs: detail?.durationMs ?? null,
      error: detail?.error ?? null,
      runId,
      kind: 'workflow' as const,
    };
  };

  // Live linter (addendum ADR 0041): checks the SERIALIZED graph — exactly the save path.
  // `connector_call` (ADR 0440): per step the connectors of its target app, otherwise the instance-wide ones.
  const zielApp = (node: Record<string, unknown>) =>
    typeof node['targetAppId'] === 'number' ? node['targetAppId'] : undefined;
  const connectorLookup = useConnectorCallLookup(
    [
      undefined,
      ...flow.nodes.map((n) =>
        n.editable?.targetAppId ? Number(n.editable.targetAppId) : undefined
      ),
    ],
    zielApp
  );
  // The polling trigger sees the connectors of its app (otherwise the instance-wide ones) — as in operation.
  const abfrageApp = abfrage.appId ? Number(abfrage.appId) : undefined;
  const { data: abfrageConnectoren } = useHttpConnectors(abfrageApp);
  const problems = useMemo<BuilderProblem[]>(() => {
    try {
      const config = flowToConfig(flow, wfStepToPayload) as unknown as FlowProblemConfig;
      // Plus the data contract (ADR 0415, W5): a variable that is set only later or only written
      // similarly.
      const ausloeser =
        triggerType === 'poll'
          ? collectPollTriggerProblems(abfrageKonfigAus(abfrage), (id) => {
              if (!abfrageConnectoren) return undefined;
              const c = abfrageConnectoren.find((x) => x.id === id);
              return c ? { name: c.name, operations: c.operations, isActive: c.isActive } : null;
            })
          : [];
      return [
        ...ausloeser,
        ...collectFlowProblems(config, workflowNodeSchema, connectorLookup),
        ...collectWorkflowVarProblems(config),
        ...collectConnectorCallProblems(config, connectorLookup),
        ...collectHttpRequestOverrideProblems(config),
      ];
    } catch (err) {
      return serializationProblem(apiErrorLine(err, t));
    }
  }, [flow, connectorLookup, triggerType, abfrage, abfrageConnectoren, t]);

  // Context inspector (ADR 0054): the variables that steps of this workflow set (W5) — before, it
  // listed only the static areas, and `${vars.…}` was guessing.
  const inspector = useMemo(() => {
    try {
      const config = flowToConfig(flow, wfStepToPayload) as unknown as FlowProblemConfig;
      const vars = allWrittenVars(config);
      if (vars.length === 0) return {};
      return {
        extraGroups: [
          {
            id: 'workflow-vars',
            labelKey: 'inspector.groupWorkflowVars',
            entries: vars.map((v) => ({ token: `\${vars.${v}}` })),
          },
        ],
      };
    } catch {
      // A graph that currently cannot be serialized is reported by the problems panel.
      return {};
    }
  }, [flow]);

  const palette = useMemo(
    () =>
      WF_STEP_TYPES.map((type) => ({
        type,
        label: t(`workflows.stepType.${type}`),
        category: stepCategory(type),
      })),
    [t]
  );

  const save = () => {
    setError('');
    let config: ReturnType<typeof flowToConfig>;
    try {
      config = flowToConfig(flow, wfStepToPayload); // throws on bad emit_event payload JSON
    } catch {
      setError(t('actions.invalidPayload'));
      return;
    }
    const issue = firstConfigIssue(workflowConfigSchema, config);
    if (issue) {
      setError(`${t('flowBuilder.invalidConfig')} (${issue})`);
      return;
    }
    if (triggerType === 'poll') {
      const fehler = abfrageSchemaFehler(abfrageKonfigAus(abfrage));
      if (fehler) {
        setError(`${t('workflows.poll.invalid')} (${fehler})`);
        return;
      }
    }
    mutation.mutate({});
  };

  return (
    <BuilderShellLayout
      title={isEdit ? t('workflows.editTitle') : t('workflows.createTitle')}
      toolbarStart={
        isEdit ? (
          <>
            <BuilderToolbarDivider />
            <BuilderToolbarToggle
              active={showVersions}
              onClick={() => setShowVersions((v) => !v)}
              title={t('editor.historyTitle')}
            >
              {t('editor.history')}
            </BuilderToolbarToggle>
            <BuilderToolbarDivider />
            <TestRunControl
              canRun={!isDirty}
              disabledHint={t('testrun.saveFirst')}
              supportsDryRun={false}
              onRun={runTest}
            />
          </>
        ) : undefined
      }
      isDirty={isDirty}
      isSaving={mutation.isPending}
      canSave={!!name && isDirty}
      onSave={save}
      error={error}
      inspector={inspector}
      problems={problems}
      onSelectProblem={(p) => {
        if (p.targetId !== undefined)
          setSelectRequest({ id: String(p.targetId), nonce: Date.now() });
      }}
    >
      {showVersions && workflowId !== undefined ? (
        <BuilderFullBleedPanel>
          <ConfigVersionsPanel
            resource={`workflows/${workflowId}`}
            onRestored={() =>
              void qc.invalidateQueries({ queryKey: ['admin-workflow', workflowId] })
            }
          />
        </BuilderFullBleedPanel>
      ) : (
        /* Editor: workflow list (left) | flow canvas + palette | properties */
        <BuilderBody>
          {/* Integrated workflow list (left, like PageManagerBar) */}
          <BuilderManagerColumn>
            <WorkflowManagerBar currentWorkflowId={workflowId ?? null} isDirty={isDirty} />
          </BuilderManagerColumn>

          <FlowEditor<EditableWorkflowStep>
            selectRequest={selectRequest}
            runOverlay={runOverlay}
            key={seedKey}
            helpCategory="workflow_step"
            seed={flow}
            onChange={(next) => {
              setFlow(next);
              setIsDirty(true);
            }}
            palette={palette}
            typeLabel={(type) => t(`workflows.stepType.${type}`)}
            emptyEditable={(type) => emptyWfStep(type as EditableWorkflowStep['type'])}
            renderProperties={(editable, update) => (
              <WorkflowStepFields step={editable} apps={apps ?? []} update={update} />
            )}
            renderGeneral={
              <div className="space-y-3">
                <div>
                  <label className="block text-xs text-gray-500 dark:text-gray-400 mb-0.5">
                    {t('workflows.nameLabel')}
                  </label>
                  <input
                    type="text"
                    value={name}
                    onChange={(e) => {
                      setName(e.target.value);
                      setIsDirty(true);
                    }}
                    autoFocus
                    className={fieldCls}
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 dark:text-gray-400 mb-0.5">
                    {t('workflows.descriptionLabel')}
                  </label>
                  <input
                    type="text"
                    value={description}
                    onChange={(e) => {
                      setDescription(e.target.value);
                      setIsDirty(true);
                    }}
                    className={fieldCls}
                  />
                </div>
                <div>
                  <label className="block text-xs text-gray-500 dark:text-gray-400 mb-0.5">
                    {t('workflows.triggerLabel')}
                  </label>
                  <select
                    value={triggerType}
                    onChange={(e) => {
                      setTriggerType(e.target.value as TriggerType);
                      setIsDirty(true);
                    }}
                    className={fieldCls}
                  >
                    <option value="manual">{t('workflows.trigger.manual')}</option>
                    <option value="event">{t('workflows.trigger.event')}</option>
                    <option value="cron">{t('workflows.trigger.cron')}</option>
                    <option value="poll">{t('workflows.trigger.poll')}</option>
                  </select>
                </div>
                <label className="flex items-center gap-2 text-sm text-gray-700 dark:text-gray-200">
                  <input
                    type="checkbox"
                    checked={activeBewegt || isEdit ? isActive : isActive && triggerType !== 'poll'}
                    onChange={(e) => {
                      setIsActive(e.target.checked);
                      setActiveBewegt(true);
                      setIsDirty(true);
                    }}
                  />
                  {t('workflows.activeLabel')}
                </label>
                {!isEdit && triggerType === 'poll' && !activeBewegt ? (
                  <p className="text-[11px] leading-snug text-content-faint">
                    {t('workflows.poll.newInactive')}
                  </p>
                ) : null}
                {triggerType === 'poll' && (
                  <div className="flex flex-col gap-3 pt-1 border-t border-gray-200 dark:border-gray-700">
                    <AbfrageAusloeser
                      value={abfrage}
                      apps={apps ?? []}
                      onChange={(patch) => {
                        setAbfrage((a) => ({ ...a, ...patch }));
                        setIsDirty(true);
                      }}
                    />
                    {workflowId !== undefined && workflow?.trigger_type === 'poll' ? (
                      <AbfrageZustand
                        workflowId={workflowId}
                        isActive={workflow.is_active}
                        maxItems={abfrage.maxItems}
                      />
                    ) : (
                      <p className="text-xs text-gray-400 dark:text-gray-500">
                        {t('workflows.poll.status.afterSave')}
                      </p>
                    )}
                  </div>
                )}
                {triggerType === 'cron' && (
                  <div className="flex flex-col gap-3">
                    <div>
                      <label className="block text-xs text-gray-500 dark:text-gray-400 mb-0.5">
                        {t('workflows.cronLabel')}
                      </label>
                      <input
                        type="text"
                        value={cronExpression}
                        onChange={(e) => {
                          setCronExpression(e.target.value);
                          setIsDirty(true);
                        }}
                        placeholder="0 8 * * 1"
                        className={`${fieldCls} font-mono`}
                      />
                      <p className="mt-0.5 text-[11px] leading-snug text-gray-400 dark:text-gray-500">
                        {t('workflows.cronHelp')}
                      </p>
                    </div>
                    <div>
                      <label className="block text-xs text-gray-500 dark:text-gray-400 mb-0.5">
                        {t('workflows.intervalLabel')}
                      </label>
                      <input
                        type="number"
                        value={intervalSeconds}
                        onChange={(e) => {
                          setIntervalSeconds(e.target.value);
                          setIsDirty(true);
                        }}
                        placeholder="3600"
                        disabled={cronExpression.trim().length > 0}
                        className={`${fieldCls} disabled:opacity-50`}
                      />
                    </div>
                  </div>
                )}
                {triggerType === 'event' && (
                  <div className="pt-1 border-t border-gray-200 dark:border-gray-700">
                    {workflowId !== undefined && workflow ? (
                      <SubscriptionsSection
                        workflowId={workflowId}
                        subscriptions={workflow.subscriptions}
                        onChanged={() =>
                          void qc.invalidateQueries({ queryKey: ['admin-workflow', workflowId] })
                        }
                      />
                    ) : (
                      <p className="text-xs text-gray-400 dark:text-gray-500">
                        {t('workflows.subscriptionsAfterSave')}
                      </p>
                    )}
                  </div>
                )}
              </div>
            }
          />
        </BuilderBody>
      )}
    </BuilderShellLayout>
  );
}

function SubscriptionsSection({
  workflowId,
  subscriptions,
  onChanged,
}: {
  workflowId: number;
  subscriptions: Subscription[];
  onChanged: () => void;
}) {
  const { t } = useTranslation();
  const [pattern, setPattern] = useState('');
  const [filter, setFilter] = useState('');
  const [err, setErr] = useState('');

  const addMutation = useMutation({
    mutationFn: () => {
      const filterConfig = filter.trim()
        ? (JSON.parse(filter) as Record<string, unknown>)
        : undefined;
      return api.post(`/api/admin/workflows/${workflowId}/subscriptions`, {
        eventPattern: pattern,
        filterConfig,
      });
    },
    onSuccess: () => {
      setPattern('');
      setFilter('');
      setErr('');
      onChanged();
    },
    onError: (e) => setErr(apiErrorLine(e, t)),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/workflow-subscriptions/${id}`),
    onSuccess: onChanged,
  });

  const add = () => {
    try {
      if (filter.trim()) JSON.parse(filter);
    } catch {
      setErr(t('workflows.invalidFilter'));
      return;
    }
    addMutation.mutate();
  };

  return (
    <div className="rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-3">
      <h4 className="text-sm font-medium text-gray-700 dark:text-gray-200 mb-2">
        {t('workflows.subscriptionsLabel')}
      </h4>
      <ul className="space-y-1 mb-2">
        {subscriptions.map((s) => (
          <li key={s.id} className="flex items-center gap-2 text-sm">
            <code className="px-1.5 py-0.5 bg-gray-100 dark:bg-gray-700 rounded text-xs">
              {s.event_pattern}
            </code>
            {Object.keys(s.filter_config).length > 0 && (
              <span className="text-xs text-gray-400 dark:text-gray-500 font-mono">
                {JSON.stringify(s.filter_config)}
              </span>
            )}
            <button
              onClick={() => deleteMutation.mutate(s.id)}
              className="ml-auto text-xs text-red-500 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 rounded px-1.5 py-0.5"
            >
              {t('common.delete')}
            </button>
          </li>
        ))}
        {subscriptions.length === 0 && (
          <li className="text-xs text-gray-400 dark:text-gray-500">
            {t('workflows.noSubscriptions')}
          </li>
        )}
      </ul>
      <div className="flex flex-col gap-2">
        <input
          type="text"
          value={pattern}
          onChange={(e) => setPattern(e.target.value)}
          placeholder="action:*"
          className="w-full px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <input
          type="text"
          value={filter}
          onChange={(e) => setFilter(e.target.value)}
          placeholder={'{ "appId": 1 }'}
          className="w-full px-2 py-1.5 border border-gray-300 dark:border-gray-600 rounded text-sm font-mono focus:outline-none focus:ring-2 focus:ring-blue-500"
        />
        <button
          onClick={add}
          disabled={!pattern || addMutation.isPending}
          className="px-3 py-1.5 text-sm bg-gray-700 text-white rounded hover:bg-gray-800 disabled:opacity-50"
        >
          {t('common.create')}
        </button>
      </div>
      {err && <p className="mt-1 text-xs text-red-500 dark:text-red-400">{err}</p>}
    </div>
  );
}

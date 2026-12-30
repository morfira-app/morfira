import { useEffect, useMemo, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import {
  actionConfigSchema,
  actionNodeSchema,
  actionWebhookSchema,
  gleicheWebhookDeklaration,
  storedActionConfigSchema,
  type ActionConfig,
  type ActionParam,
} from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import { befundOderMeldung, apiErrorLine } from '../../lib/api-error-text.js';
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
  collectConnectorCallProblems,
  collectHttpRequestOverrideProblems,
  collectFlowProblems,
  collectSelfLockingWrites,
  serializationProblem,
  type BuilderProblem,
  type FlowProblemConfig,
} from '@morfira/builder-shared';
import TestRunControl from './flow-builder/TestRunControl.js';
import { buildRunOverlay, type RunOverlay } from './flow-builder/run-overlay.js';
import { withReadableLayout } from './flow-builder/auto-layout.js';
import { stepCategory } from './flow-builder/step-categories.js';
import { ActionStepFields, type ConnectorOption } from './ActionStepFields.js';
import { useConnectorCallLookup, useOperationenFuerStufe } from './use-http-connectors.js';
import { useActionSqlProblems } from './use-action-sql-problems.js';
import { ActionManagerBar } from './ActionManagerBar.js';
import { ConfigVersionsPanel } from './ConfigVersionsPanel.js';
import { WebhookPanel } from './WebhookPanel.js';
import { ActionContractPanel } from './ActionContractPanel.js';
import AiSuggestionsPanel from './AiSuggestionsPanel.js';
import PresenceBar from '../collab/PresenceBar.js';
import {
  STEP_TYPES,
  emptyStep,
  editableFromStep,
  stepToPayload,
  type EditableStep,
} from './action-steps.js';
import type { ConnectorListItem } from './AdminConnectors.js';

interface Props {
  appId: number;
  appSlug: string;
  /** Undefined → create mode. */
  actionId?: number;
}

interface FullAction {
  id: number;
  name: string;
  description: string | null;
  config: unknown;
  /** Concurrency-Token (Collaboration Option 1). */
  updated_at?: string;
}

const fieldCls =
  'w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

/**
 * One editor per action: name, content, unsaved marker and messages belong to exactly one
 * record. The list and “Neu” (new) only change the address — the route does not rebuild the editor in the process.
 * Without the key, what belonged to the previously opened action stayed under “anlegen” (create),
 * and saving silently created a copy.
 */
export default function ActionBuilderShell(props: Props) {
  return <ActionEditor key={`${props.appId}:${props.actionId ?? 'neu'}`} {...props} />;
}

function ActionEditor({ appId, appSlug, actionId }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isEdit = actionId !== undefined;

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [flow, setFlow] = useState<FlowValue<EditableStep>>(() =>
    configToFlow<EditableStep>(null, editableFromStep)
  );
  /**
   * Everything on the config except the graph — time limit, minimum role, parameter contract,
   * confirmation requirement (ADR 0252). The editor only edited the graph and until then wrote
   * back exactly that: Whoever saved an action silently deleted what they did not see.
   */
  const [extras, setExtras] = useState<Record<string, unknown>>({});
  /** `config.webhook` as loaded — an unchanged one may stay saved even if invalid. */
  const [geladenerWebhook, setGeladenerWebhook] = useState<unknown>(undefined);
  // Changes whenever a loaded action arrives → remounts FlowEditor so it re-seeds from `flow`.
  const [seedKey, setSeedKey] = useState(isEdit ? 'loading' : 'new');
  const [isDirty, setIsDirty] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [error, setError] = useState('');
  // Concurrency token (option 1): set on loading + updated after every save via query invalidation
  // (→ refetch → this useEffect); sent along on save.
  const [baseUpdatedAt, setBaseUpdatedAt] = useState<string | undefined>(undefined);
  const [selectRequest, setSelectRequest] = useState<{ id: string; nonce: number } | null>(null);
  const [runOverlay, setRunOverlay] = useState<RunOverlay | null>(null);

  // Test run (ADR 0055): run the saved action (default test run/dryRun, R4 —
  // side-effect steps only describe, the run rolls back), then lay the step log of the
  // monitoring drilldown over the graph as an overlay.
  const runTest = async (input: Record<string, unknown>, dryRun: boolean) => {
    setRunOverlay(null);
    const res = await api.post<{ data: { runId: number; status: string } }>(
      `/api/apps/${appId}/actions/${actionId}${dryRun ? '/run?dryRun=1' : '/run'}`,
      { params: input }
    );
    const runId = res.data.runId;
    const detail = await api.get<{
      data: {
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
    }>(`/api/admin/monitoring/runs/action/${runId}`);
    setRunOverlay(buildRunOverlay(detail.data.steps));
    return {
      status: detail.data.status,
      durationMs: detail.data.durationMs,
      error: detail.data.error,
      runId,
      kind: 'action' as const,
    };
  };

  // Live linter (addendum ADR 0041): checks the SERIALIZED graph — exactly the save path,
  // no false alarms on half-typed fields.
  // `connector_call` on a missing connector or missing operation (ADR 0440) — the app's connectors,
  // as the server checks them on saving.
  const connectorLookup = useConnectorCallLookup([appId], () => appId);
  // The level of a `connector_call` depends on the operation as it is now (ADR 0446).
  const operationen = useOperationenFuerStufe(appId);
  const draft = useMemo<{ config: FlowProblemConfig | null; error?: unknown }>(() => {
    try {
      return { config: flowToConfig(flow, stepToPayload) as unknown as FlowProblemConfig };
    } catch (error) {
      return { config: null, error };
    }
  }, [flow]);
  // The one finding only the database can give: SQL that fails on every run (ADR 0641).
  const sqlProblems = useActionSqlProblems(appId, draft.config);
  const flowProblems = useMemo<BuilderProblem[]>(() => {
    const { config, error: unserializable } = draft;
    if (!config) return serializationProblem(apiErrorLine(unserializable, t));
    return [
      ...collectFlowProblems(config, actionNodeSchema, connectorLookup),
      ...collectSelfLockingWrites(config),
      ...collectConnectorCallProblems(config, connectorLookup),
      ...collectHttpRequestOverrideProblems(config),
      ...sqlProblems,
    ];
  }, [draft, connectorLookup, sqlProblems, t]);

  // Webhook declaration (ADR 0441, addendum M1/K3): An invalid one — saved or typed — is
  // a problem, because the webhook then rejects every delivery. An **unchanged** invalid one may
  // still be saved (changing other fields), a changed one may not.
  const webhookUngueltig =
    extras['webhook'] !== undefined && !actionWebhookSchema.safeParse(extras['webhook']).success;
  const webhookGeaendert = !gleicheWebhookDeklaration(extras['webhook'], geladenerWebhook);
  const problems = useMemo<BuilderProblem[]>(
    () =>
      webhookUngueltig
        ? [
            ...flowProblems,
            {
              id: 'webhook-invalid',
              severity: 'error',
              messageKey: 'actions.webhook.problemInvalid',
            },
          ]
        : flowProblems,
    [flowProblems, webhookUngueltig]
  );

  const { data: connectors } = useQuery({
    queryKey: ['admin-connectors', appId],
    queryFn: () => api.get<{ data: ConnectorListItem[] }>(`/api/admin/apps/${appId}/connectors`),
    select: (r): ConnectorOption[] =>
      r.data.filter((c) => c.is_active).map((c) => ({ id: c.id, name: c.name })),
  });

  const { data: action } = useQuery({
    queryKey: ['admin-action', actionId],
    queryFn: () => api.get<{ data: FullAction }>(`/api/admin/actions/${actionId}`),
    select: (r) => r.data,
    enabled: isEdit,
  });

  useEffect(() => {
    if (!action) return;
    setName(action.name);
    setDescription(action.description ?? '');
    setFlow(withReadableLayout(configToFlow<EditableStep>(action.config, editableFromStep)));
    const rest: Record<string, unknown> =
      action.config && typeof action.config === 'object'
        ? { ...(action.config as Record<string, unknown>) }
        : {};
    for (const graphKey of ['nodes', 'edges', 'steps']) delete rest[graphKey];
    setExtras(rest);
    setGeladenerWebhook(rest['webhook']);
    setSeedKey(`a${actionId}`);
    setBaseUpdatedAt(action.updated_at);
    setIsDirty(false);
  }, [action, actionId]);

  /**
   * Steps including confirmation requirement — the basis of the risk level. Without the contract: A half-typed
   * parameter must not tip the display of the level. `null` as long as the graph is not
   * serializable.
   */
  const riskConfig = useMemo<ActionConfig | null>(() => {
    try {
      const parsed = actionConfigSchema.safeParse({
        ...flowToConfig(flow, stepToPayload),
        ...(extras['requireConfirmation'] === true ? { requireConfirmation: true } : {}),
      });
      return parsed.success ? parsed.data : null;
    } catch {
      return null;
    }
  }, [extras, flow]);

  const mutation = useMutation({
    mutationFn: () => {
      const config = { ...extras, ...flowToConfig(flow, stepToPayload) };
      const body = {
        name,
        // Always send along: An emptied field should empty the description (the server makes it `null`).
        description,
        config,
        ...(isEdit && baseUpdatedAt ? { baseUpdatedAt } : {}),
      };
      if (isEdit) return api.put(`/api/admin/actions/${actionId}`, body);
      return api.post<{ data: { id: number } }>(`/api/admin/apps/${appId}/actions`, body);
    },
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['admin-actions', appId] });
      if (isEdit) {
        void qc.invalidateQueries({ queryKey: ['admin-action', actionId] });
        setIsDirty(false);
      } else {
        const newId = (res as { data?: { id?: number } }).data?.id;
        if (typeof newId === 'number') {
          void navigate({
            to: '/$appSlug/admin/actions/$actionId',
            params: { appSlug, actionId: String(newId) },
          });
        }
      }
    },
    onError: (err) => setError(befundOderMeldung(err, t)),
  });

  const palette = useMemo(
    () =>
      STEP_TYPES.map((type) => ({
        type,
        label: t(`actions.stepType.${type}`),
        category: stepCategory(type),
      })),
    [t]
  );

  const save = () => {
    setError('');
    let config: Record<string, unknown>;
    try {
      config = { ...extras, ...flowToConfig(flow, stepToPayload) }; // throws on bad emit_event/headers payload JSON
    } catch {
      setError(t('actions.invalidPayload'));
      return;
    }
    // The schema of the saved form checks the steps (not the webhook declaration inside it);
    // a changed declaration is checked by the own, translated notice (ADR 0441, addendum K3).
    const issue = firstConfigIssue(storedActionConfigSchema, config);
    if (issue) {
      setError(`${t('flowBuilder.invalidConfig')} (${issue})`);
      return;
    }
    if (webhookUngueltig && webhookGeaendert) {
      setError(t('actions.webhook.saveInvalid'));
      return;
    }
    mutation.mutate();
  };

  return (
    <BuilderShellLayout
      title={isEdit ? t('actions.editTitle') : t('actions.createTitle')}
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
              supportsDryRun
              onRun={runTest}
            />
            <BuilderToolbarDivider />
            <PresenceBar type="action" id={actionId ?? null} />
          </>
        ) : undefined
      }
      isDirty={isDirty}
      isSaving={mutation.isPending}
      canSave={!!name && isDirty}
      onSave={save}
      error={error}
      inspector={{ appId }}
      problems={problems}
      onSelectProblem={(p) => {
        if (p.targetId !== undefined)
          setSelectRequest({ id: String(p.targetId), nonce: Date.now() });
      }}
    >
      {showVersions && actionId !== undefined ? (
        <BuilderFullBleedPanel>
          <ConfigVersionsPanel
            resource={`actions/${actionId}`}
            onRestored={() => void qc.invalidateQueries({ queryKey: ['admin-action', actionId] })}
          />
        </BuilderFullBleedPanel>
      ) : (
        /* Editor: action list (left) | flow canvas + palette | properties */
        <BuilderBody>
          {/* Integrated action list (left, like PageManagerBar) */}
          <BuilderManagerColumn>
            <ActionManagerBar
              appId={appId}
              appSlug={appSlug}
              currentActionId={actionId ?? null}
              isDirty={isDirty}
            />
          </BuilderManagerColumn>

          <FlowEditor<EditableStep>
            selectRequest={selectRequest}
            runOverlay={runOverlay}
            key={seedKey}
            helpCategory="action_step"
            seed={flow}
            onChange={(next) => {
              setFlow(next);
              setIsDirty(true);
            }}
            palette={palette}
            typeLabel={(type) => t(`actions.stepType.${type}`)}
            emptyEditable={(type) => emptyStep(type as EditableStep['type'])}
            renderProperties={(editable, update) => (
              <ActionStepFields
                step={editable}
                appId={appId}
                connectors={connectors ?? []}
                update={update}
              />
            )}
            renderGeneral={
              <div className="space-y-3">
                <div>
                  <label className="block text-xs text-gray-500 dark:text-gray-400 mb-0.5">
                    {t('actions.nameLabel')}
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
                    {t('actions.descriptionLabel')}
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
                <div className="pt-1 border-t border-gray-200 dark:border-gray-700">
                  <ActionContractPanel
                    config={riskConfig}
                    params={
                      Array.isArray(extras['params']) ? (extras['params'] as ActionParam[]) : []
                    }
                    requireConfirmation={extras['requireConfirmation'] === true}
                    systemView={extras['systemView'] === true}
                    actionId={actionId}
                    operationen={operationen}
                    appId={appId}
                    onChange={(next) => {
                      setExtras((x) => {
                        const merged: Record<string, unknown> = { ...x, ...next };
                        // Empty entries drop out instead of being saved as `[]`/`false`.
                        if (Array.isArray(merged['params']) && merged['params'].length === 0)
                          delete merged['params'];
                        if (merged['requireConfirmation'] !== true)
                          delete merged['requireConfirmation'];
                        if (merged['systemView'] !== true) delete merged['systemView'];
                        return merged;
                      });
                      setIsDirty(true);
                    }}
                  />
                </div>
                {isEdit && actionId !== undefined && (
                  <div className="pt-1 border-t border-gray-200 dark:border-gray-700">
                    <WebhookPanel
                      key={seedKey}
                      actionId={actionId}
                      webhook={extras['webhook']}
                      appSlug={appSlug}
                      onWebhookChange={(next) => {
                        setExtras((x) => {
                          const merged: Record<string, unknown> = { ...x };
                          // No declaration ⇒ the key drops out (behavior before ADR 0441).
                          if (next) merged['webhook'] = next;
                          else delete merged['webhook'];
                          return merged;
                        });
                        setIsDirty(true);
                      }}
                    />
                  </div>
                )}
                {isEdit && actionId !== undefined && (
                  <div className="pt-1">
                    <AiSuggestionsPanel actionId={actionId} />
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

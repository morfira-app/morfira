import { useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { apiErrorLine } from '../../lib/api-error-text.js';

interface WorkflowListItem {
  id: number;
  name: string;
  description: string | null;
  trigger_type: 'manual' | 'event' | 'cron';
  is_active: boolean;
}

interface Props {
  /** The workflow currently open in the editor, or null for the "new" (unsaved) state. */
  currentWorkflowId: number | null;
  isDirty: boolean;
}

/**
 * Left-hand workflow list integrated into the workflow editor (analogous to `PageManagerBar` in the
 * page builder): select an existing workflow, create a new one, run or delete — all without leaving
 * the editor page. Navigates within the merged `/admin-global/workflows[/$id]` route — instance-wide,
 * without an app in the address (ADR 0434).
 */
export function WorkflowManagerBar({ currentWorkflowId, isDirty }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [run, setRun] = useState<{ id: number; status: string; message: string } | null>(null);

  const { data: workflows, isLoading } = useQuery({
    queryKey: ['admin-workflows'],
    queryFn: () => api.get<{ data: WorkflowListItem[] }>('/api/admin/workflows'),
    select: (r) => r.data,
  });

  const invalidate = () => void qc.invalidateQueries({ queryKey: ['admin-workflows'] });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/workflows/${id}`),
    onSuccess: (_res, id) => {
      invalidate();
      if (id === currentWorkflowId) openNew();
    },
  });

  const runMutation = useMutation({
    mutationFn: (id: number) =>
      api.post<{ data: { status: string; error?: string } }>(`/api/admin/workflows/${id}/run`, {}),
    onSuccess: (res, id) =>
      setRun({
        id,
        status: res.data.status,
        message: res.data.error ?? t('workflows.runDone', { status: res.data.status }),
      }),
    onError: (err, id) => setRun({ id, status: 'error', message: apiErrorLine(err, t) }),
  });

  const guard = async () =>
    !isDirty || (await confirm({ text: t('flowBuilder.discardConfirm'), tone: 'neutral' }));

  const openNew = () => {
    void navigate({ to: '/admin-global/workflows' });
  };
  const openNewGuarded = async () => {
    if (await guard()) openNew();
  };
  const open = async (id: number) => {
    if (id === currentWorkflowId) return;
    if (!(await guard())) return;
    void navigate({
      to: '/admin-global/workflows/$workflowId',
      params: { workflowId: String(id) },
    });
  };

  const askDelete = async (workflow: WorkflowListItem) => {
    const ok = await confirm({
      text: t('workflows.deleteConfirm', { name: workflow.name }),
      confirmLabel: t('common.delete'),
    });
    if (ok) deleteMutation.mutate(workflow.id);
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-gray-100 dark:border-gray-700 shrink-0">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          {t('workflows.title')}
        </h3>
        <button
          onClick={() => void openNewGuarded()}
          className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 px-2 py-0.5 rounded hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors"
        >
          {t('workflows.newWorkflow')}
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1">
        {isLoading &&
          Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-9 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" />
          ))}

        {/* "New workflow" placeholder row — active when no existing workflow is selected. */}
        {!isLoading && currentWorkflowId === null && (
          <div className="rounded-lg border border-blue-400 bg-blue-50 dark:bg-blue-950/40 px-2 py-1.5 text-sm text-blue-700 dark:text-blue-300">
            {t('workflows.createTitle')}
          </div>
        )}

        {!isLoading && (workflows?.length ?? 0) === 0 && currentWorkflowId !== null && (
          <p className="text-xs text-gray-400 dark:text-gray-500 py-1 text-center">
            {t('workflows.empty')}
          </p>
        )}

        {workflows?.map((w) => (
          <div
            key={w.id}
            onClick={() => void open(w.id)}
            className={[
              'group rounded-lg border text-sm transition-colors cursor-pointer',
              w.id === currentWorkflowId
                ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/40'
                : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-gray-300 dark:hover:border-gray-600',
              !w.is_active ? 'opacity-60' : '',
            ].join(' ')}
          >
            <div className="flex items-center gap-1 px-2 py-1.5">
              <span className="flex-1 min-w-0">
                <span
                  className={`block truncate ${w.id === currentWorkflowId ? 'font-medium text-blue-700 dark:text-blue-300' : 'text-gray-700 dark:text-gray-200'}`}
                >
                  {w.name}
                </span>
                <span className="block truncate text-[10px] text-gray-400 dark:text-gray-500">
                  {t(`workflows.trigger.${w.trigger_type}`)}
                  {/* Say "switched off" readably, don't just gray it out (ADR 0448) — an event workflow
                      built by the agent arises that way, and a human should see it. */}
                  {!w.is_active && (
                    <span
                      className="ml-1 rounded bg-amber-100 px-1 text-amber-800 dark:bg-amber-900/40 dark:text-amber-300"
                      data-testid="workflow-ausgeschaltet"
                    >
                      {t('workflows.ausgeschaltet')}
                    </span>
                  )}
                </span>
              </span>
              <div
                className="flex items-center gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
                onClick={(e) => e.stopPropagation()}
              >
                <button
                  onClick={() => runMutation.mutate(w.id)}
                  disabled={runMutation.isPending}
                  title={t('workflows.run')}
                  className="w-5 h-5 flex items-center justify-center rounded text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 text-xs disabled:opacity-40"
                >
                  ▶
                </button>
                <button
                  onClick={() => void askDelete(w)}
                  title={t('common.delete')}
                  className="w-5 h-5 flex items-center justify-center rounded text-red-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs"
                >
                  ×
                </button>
              </div>
            </div>
            {run?.id === w.id && (
              <p
                className={`px-2 pb-1.5 text-[11px] ${run.status === 'success' ? 'text-green-600 dark:text-green-400' : 'text-red-500 dark:text-red-400'}`}
              >
                {run.message}
              </p>
            )}
          </div>
        ))}
      </div>
    </div>
  );
}

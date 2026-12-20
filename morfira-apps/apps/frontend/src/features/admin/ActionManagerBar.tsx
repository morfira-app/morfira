import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';

import { api } from '../../lib/api-client.js';
import { useConfirm } from '../shared/ConfirmProvider.js';

interface ActionListItem {
  id: number;
  name: string;
  description: string | null;
  is_active: boolean;
}

interface Props {
  appId: number;
  appSlug: string;
  /** The action currently open in the editor, or null for the "new" (unsaved) state. */
  currentActionId: number | null;
  isDirty: boolean;
}

/**
 * Left-hand action list integrated into the action editor (analogous to `WorkflowManagerBar` /
 * `PageManagerBar`): select an existing action, create a new one, or delete — all without leaving
 * the editor page. Navigates within the merged `/$appSlug/admin/actions[/$id]` route.
 */
export function ActionManagerBar({ appId, appSlug, currentActionId, isDirty }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();

  const { data: actions, isLoading } = useQuery({
    queryKey: ['admin-actions', appId],
    queryFn: () => api.get<{ data: ActionListItem[] }>(`/api/admin/apps/${appId}/actions`),
    select: (r) => r.data,
  });

  const deleteMutation = useMutation({
    mutationFn: (id: number) => api.delete(`/api/admin/actions/${id}`),
    onSuccess: (_res, id) => {
      void qc.invalidateQueries({ queryKey: ['admin-actions', appId] });
      if (id === currentActionId) openNew();
    },
  });

  const guard = async () =>
    !isDirty || (await confirm({ text: t('flowBuilder.discardConfirm'), tone: 'neutral' }));

  const openNew = () => {
    void navigate({ to: '/$appSlug/admin/actions', params: { appSlug } });
  };
  const openNewGuarded = async () => {
    if (await guard()) openNew();
  };
  const open = async (id: number) => {
    if (id === currentActionId) return;
    if (!(await guard())) return;
    void navigate({
      to: '/$appSlug/admin/actions/$actionId',
      params: { appSlug, actionId: String(id) },
    });
  };

  const askDelete = async (action: ActionListItem) => {
    const ok = await confirm({
      text: t('actions.deleteConfirm', { name: action.name }),
      confirmLabel: t('common.delete'),
    });
    if (ok) deleteMutation.mutate(action.id);
  };

  return (
    <div className="flex flex-col h-full">
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-gray-100 dark:border-gray-700 shrink-0">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          {t('actions.title')}
        </h3>
        <button
          onClick={() => void openNewGuarded()}
          className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 px-2 py-0.5 rounded hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors"
        >
          {t('actions.newAction')}
        </button>
      </div>

      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1">
        {isLoading &&
          Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-9 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" />
          ))}

        {/* "New action" placeholder row — active when no existing action is selected. */}
        {!isLoading && currentActionId === null && (
          <div className="rounded-lg border border-blue-400 bg-blue-50 dark:bg-blue-950/40 px-2 py-1.5 text-sm text-blue-700 dark:text-blue-300">
            {t('actions.createTitle')}
          </div>
        )}

        {!isLoading && (actions?.length ?? 0) === 0 && currentActionId !== null && (
          <p className="text-xs text-gray-400 dark:text-gray-500 py-1 text-center">
            {t('actions.empty')}
          </p>
        )}

        {actions?.map((a) => (
          <div
            key={a.id}
            onClick={() => void open(a.id)}
            className={[
              'group flex items-center gap-1 rounded-lg border px-2 py-1.5 text-sm transition-colors cursor-pointer',
              a.id === currentActionId
                ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/40'
                : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-gray-300 dark:hover:border-gray-600',
              !a.is_active ? 'opacity-60' : '',
            ].join(' ')}
          >
            <span className="flex-1 min-w-0">
              <span
                className={`block truncate ${a.id === currentActionId ? 'font-medium text-blue-700 dark:text-blue-300' : 'text-gray-700 dark:text-gray-200'}`}
              >
                {a.name}
              </span>
              {a.description && (
                <span className="block truncate text-[10px] text-gray-400 dark:text-gray-500">
                  {a.description}
                </span>
              )}
            </span>
            <button
              onClick={(e) => {
                e.stopPropagation();
                void askDelete(a);
              }}
              title={t('common.delete')}
              className="w-5 h-5 flex items-center justify-center rounded text-red-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40 text-xs opacity-0 group-hover:opacity-100 transition-opacity"
            >
              ×
            </button>
          </div>
        ))}
      </div>
    </div>
  );
}

import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import type { LocalizableText } from '@morfira/types';
import { api } from '../../lib/api-client.js';
import { usePageText } from '../../lib/page-text.js';
import { useEditorStore } from './editor-store.js';
import { schrittName } from '../elements/workflow/beschriftung.js';

interface WorkflowSource {
  workflowId?: number;
  steps?: string[];
  interactionPageSlug?: string;
}

interface Props {
  value: unknown;
  onChange: (val: unknown) => void;
}

const inputCls =
  'w-full px-2 py-1 text-xs border border-gray-200 dark:border-gray-700 rounded bg-white dark:bg-gray-800 focus:outline-none focus:ring-1 focus:ring-blue-400';

/**
 * Structured config editor for the `workflow-status` source: choose a workflow, the steps to show
 * (empty = all) and the interaction page (jump target). Writes a nested
 * `{ workflowId, steps, interactionPageSlug }` into the element config (one config key, pattern like the
 * table editors). App context via the editor store, data via the admin endpoints.
 */
export function WorkflowSourceEditor({ value, onChange }: Props) {
  const { t } = useTranslation();
  const text = usePageText();
  const { appId } = useEditorStore();
  const src = (value && typeof value === 'object' ? value : {}) as WorkflowSource;
  const patch = (p: Partial<WorkflowSource>) => onChange({ ...src, ...p });
  /** Selects a workflow (resets the step selection) or clears it — without setting `undefined`. */
  const setWorkflow = (id: number | undefined) => {
    const next: WorkflowSource = { ...src, steps: [] };
    if (id === undefined) delete next.workflowId;
    else next.workflowId = id;
    onChange(next);
  };
  const setInteractionPage = (slug: string) => {
    const next: WorkflowSource = { ...src };
    if (slug) next.interactionPageSlug = slug;
    else delete next.interactionPageSlug;
    onChange(next);
  };

  const workflows = useQuery({
    queryKey: ['admin-workflows'],
    queryFn: () => api.get<{ data: Array<{ id: number; name: string }> }>('/api/admin/workflows'),
    select: (r) => r.data,
  });

  const detail = useQuery({
    queryKey: ['admin-workflow', src.workflowId],
    queryFn: () =>
      api.get<{ data: { config: { nodes?: Array<{ id: string; type: string; name?: string }> } } }>(
        `/api/admin/workflows/${src.workflowId}`
      ),
    select: (r) => r.data,
    enabled: !!src.workflowId,
  });

  const pages = useQuery({
    queryKey: ['admin-pages', appId],
    queryFn: () =>
      api.get<{ data: Array<{ id: number; slug: string; meta: { title: LocalizableText } }> }>(
        `/api/admin/apps/${appId}/pages`
      ),
    select: (r) => r.data,
    enabled: appId !== null,
  });

  const nodes = (detail.data?.config.nodes ?? []).filter((n) => n.type !== 'start');
  const selected = new Set(src.steps ?? []);
  const toggleStep = (id: string) => {
    const next = new Set(selected);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    patch({ steps: [...next] });
  };

  return (
    <div className="space-y-2 text-xs">
      {/* Workflow */}
      <div>
        <span className="block mb-0.5 font-medium text-gray-600 dark:text-gray-300">
          {t('element.workflowStatus.cfg.workflow')}
        </span>
        <select
          className={inputCls}
          value={src.workflowId ?? ''}
          onChange={(e) => setWorkflow(e.target.value ? Number(e.target.value) : undefined)}
        >
          <option value="">{t('element.workflowStatus.cfg.pickWorkflow')}</option>
          {workflows.data?.map((w) => (
            <option key={w.id} value={w.id}>
              {w.name}
            </option>
          ))}
        </select>
      </div>

      {/* Steps (Spalten) */}
      {src.workflowId && (
        <div>
          <span className="block mb-0.5 font-medium text-gray-600 dark:text-gray-300">
            {t('element.workflowStatus.cfg.steps')}
          </span>
          {nodes.length === 0 ? (
            <p className="text-gray-400 dark:text-gray-500">
              {t('element.workflowStatus.cfg.noSteps')}
            </p>
          ) : (
            <div className="max-h-40 overflow-y-auto rounded border border-gray-100 dark:border-gray-700 p-1.5 space-y-1">
              {nodes.map((n) => (
                <label key={n.id} className="flex items-center gap-1.5 cursor-pointer">
                  <input
                    type="checkbox"
                    className="h-3 w-3 accent-blue-600"
                    checked={selected.has(n.id)}
                    onChange={() => toggleStep(n.id)}
                  />
                  <span className="truncate text-gray-700 dark:text-gray-200">
                    {schrittName(n, t)}
                  </span>
                  <span className="ml-auto shrink-0 text-[10px] text-gray-400 dark:text-gray-500">
                    {n.type}
                  </span>
                </label>
              ))}
            </div>
          )}
          <p className="mt-0.5 text-[10px] text-gray-400 dark:text-gray-500">
            {t('element.workflowStatus.cfg.stepsHint')}
          </p>
        </div>
      )}

      {/* Interaktionsseite (Absprungziel) */}
      <div>
        <span className="block mb-0.5 font-medium text-gray-600 dark:text-gray-300">
          {t('element.workflowStatus.cfg.interactionPage')}
        </span>
        <select
          className={inputCls}
          value={src.interactionPageSlug ?? ''}
          onChange={(e) => setInteractionPage(e.target.value)}
        >
          <option value="">{t('element.workflowStatus.cfg.noPage')}</option>
          {pages.data?.map((p) => (
            <option key={p.id} value={p.slug}>
              {text(p.meta.title) || p.slug}
            </option>
          ))}
        </select>
        <p className="mt-0.5 text-[10px] text-gray-400 dark:text-gray-500">
          {t('element.workflowStatus.cfg.interactionHint')}
        </p>
      </div>
    </div>
  );
}

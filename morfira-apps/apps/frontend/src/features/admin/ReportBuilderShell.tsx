import { lazy, Suspense, useEffect, useMemo, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { arrayMove } from '@dnd-kit/sortable';
import {
  reportBlockSchema,
  reportConfigSchema,
  type ReportBlockType,
  type ReportConfig,
  type ReportHeaderFooter,
  type ReportOrientation,
  type ReportPageSize,
} from '@morfira/zod-schemas';

import { api } from '../../lib/api-client.js';
import { collectReportProblems, type BuilderProblem } from '@morfira/builder-shared';
import BuilderShellLayout, {
  BuilderBody,
  BuilderFullBleedPanel,
  BuilderManagerColumn,
  BuilderPropertiesColumn,
  BuilderToolbarToggle,
} from '../builder-shell/BuilderShellLayout.js';
import { ConfigVersionsPanel } from './ConfigVersionsPanel.js';
import { ReportManagerBar } from './ReportManagerBar.js';
import ReportBlockFields from './ReportBlockFields.js';
import ReportCanvas from './report-builder/ReportCanvas.js';
import BlockPalette from './report-builder/BlockPalette.js';
import { PALETTE_STRIP_CLASS } from '../builder-shell/palette.js';
import ReportDndContext from './report-builder/ReportDndContext.js';
import {
  deleteBlockById,
  emptyReportConfig,
  findBlock,
  newBlock,
  updateBlockById,
} from './report-blocks.js';

// react-pdf is heavy — only load the preview when the user opens it (Coding-Regel 28).
const ReportPreview = lazy(() => import('./report-builder/ReportPreview.js'));

interface FullReport {
  id: number;
  name: string;
  description: string | null;
  config: unknown;
}

interface Props {
  appId: number;
  appSlug: string;
  /** Undefined → create mode. */
  reportId?: number;
}

const fieldCls =
  'w-full px-3 py-2 border border-gray-300 dark:border-gray-600 rounded-lg text-sm focus:outline-none focus:ring-2 focus:ring-blue-500';

/**
 * One editor per report: name, content, unsaved marker and messages belong to exactly one
 * record. The list and “Neu” (new) only change the address — the route does not rebuild the editor in the process.
 * Without the key, what belonged to the previously opened report stayed under “anlegen” (create),
 * and saving silently created a copy.
 */
export default function ReportBuilderShell(props: Props) {
  return <ReportEditor key={`${props.appId}:${props.reportId ?? 'neu'}`} {...props} />;
}

function ReportEditor({ appId, appSlug, reportId }: Props) {
  const { t } = useTranslation();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const isEdit = reportId !== undefined;

  const [name, setName] = useState('');
  const [description, setDescription] = useState('');
  const [config, setConfig] = useState<ReportConfig>(() => emptyReportConfig());

  // Live linter (addendum ADR 0041): block schema check of the current draft.
  const problems = useMemo<BuilderProblem[]>(
    () => collectReportProblems(config.blocks as Array<Record<string, unknown>>, reportBlockSchema),
    [config.blocks]
  );
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [showPreview, setShowPreview] = useState(false);
  const [showVersions, setShowVersions] = useState(false);
  const [isDirty, setIsDirty] = useState(false);
  const [error, setError] = useState('');

  const { data: report } = useQuery({
    queryKey: ['admin-report', reportId],
    queryFn: () => api.get<{ data: FullReport }>(`/api/admin/reports/${reportId}`),
    select: (r) => r.data,
    enabled: isEdit,
  });

  useEffect(() => {
    if (!report) return;
    setName(report.name);
    setDescription(report.description ?? '');
    const parsed = reportConfigSchema.safeParse(report.config);
    setConfig(parsed.success ? parsed.data : emptyReportConfig());
    setSelectedId(null);
    setIsDirty(false);
  }, [report]);

  const mutation = useMutation({
    mutationFn: () => {
      // Always send `description`: an emptied field should empty the description.
      const body = { name, description, config };
      if (isEdit) return api.put(`/api/admin/reports/${reportId}`, body);
      return api.post<{ data: { id: number } }>(`/api/admin/apps/${appId}/reports`, body);
    },
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['admin-reports', appId] });
      if (isEdit) {
        void qc.invalidateQueries({ queryKey: ['admin-report', reportId] });
        setIsDirty(false);
      } else {
        const newId = (res as { data?: { id?: number } }).data?.id;
        if (typeof newId === 'number') {
          void navigate({
            to: '/$appSlug/admin/reports/$reportId',
            params: { appSlug, reportId: String(newId) },
          });
        }
      }
    },
    onError: (err) => setError(apiErrorLine(err, t)),
  });

  const mutateConfig = (next: ReportConfig) => {
    setConfig(next);
    setIsDirty(true);
  };
  const addBlock = (type: ReportBlockType) => {
    const block = newBlock(type);
    mutateConfig({ ...config, blocks: [...config.blocks, block] });
    setSelectedId(block.id);
  };
  // Drag-and-drop: insert a new block before `beforeId` (drop onto a block) or append (`null`).
  const insertBlock = (type: ReportBlockType, beforeId: string | null) => {
    const block = newBlock(type);
    const idx = beforeId ? config.blocks.findIndex((b) => b.id === beforeId) : -1;
    const blocks =
      idx < 0
        ? [...config.blocks, block]
        : [...config.blocks.slice(0, idx), block, ...config.blocks.slice(idx)];
    mutateConfig({ ...config, blocks });
    setSelectedId(block.id);
  };
  const reorderBlocks = (activeId: string, overId: string) => {
    const from = config.blocks.findIndex((b) => b.id === activeId);
    const to = config.blocks.findIndex((b) => b.id === overId);
    if (from < 0 || to < 0) return;
    mutateConfig({ ...config, blocks: arrayMove(config.blocks, from, to) });
  };
  // update/delete by id descend into `columns` containers so child blocks are editable too.
  const updateBlock = (id: string, patch: Record<string, unknown>) => {
    mutateConfig({ ...config, blocks: updateBlockById(config.blocks, id, patch) });
  };
  const deleteBlock = (id: string) => {
    mutateConfig({ ...config, blocks: deleteBlockById(config.blocks, id) });
    if (selectedId === id) setSelectedId(null);
  };

  const save = () => {
    setError('');
    const parsed = reportConfigSchema.safeParse(config);
    if (!parsed.success) {
      setError(`${t('reports.invalidConfig')} (${parsed.error.issues[0]?.message ?? ''})`);
      return;
    }
    mutation.mutate();
  };

  const selected = selectedId ? findBlock(config.blocks, selectedId) : null;

  return (
    <BuilderShellLayout
      title={isEdit ? t('reports.editTitle') : t('reports.createTitle')}
      toolbarStart={
        <>
          <BuilderToolbarToggle
            active={showPreview}
            variant="primary"
            onClick={() => {
              setShowPreview((v) => !v);
              setShowVersions(false);
            }}
          >
            {showPreview ? t('editor.toEditor') : t('reports.preview')}
          </BuilderToolbarToggle>
          {isEdit && (
            <BuilderToolbarToggle
              active={showVersions}
              onClick={() => {
                setShowVersions((v) => !v);
                setShowPreview(false);
              }}
              title={t('editor.historyTitle')}
            >
              {t('editor.history')}
            </BuilderToolbarToggle>
          )}
        </>
      }
      isDirty={isDirty}
      isSaving={mutation.isPending}
      canSave={!!name && isDirty}
      onSave={save}
      error={error}
      inspector={{ appId }}
      problems={problems}
      onSelectProblem={(p) => {
        if (p.targetId !== undefined) setSelectedId(String(p.targetId));
      }}
    >
      {showVersions && reportId !== undefined ? (
        <BuilderFullBleedPanel>
          <ConfigVersionsPanel
            resource={`reports/${reportId}`}
            onRestored={() => void qc.invalidateQueries({ queryKey: ['admin-report', reportId] })}
          />
        </BuilderFullBleedPanel>
      ) : (
        /* Editor: report list | canvas + block palette | properties */
        <BuilderBody>
          {/* Integrated report list (left, like PageManagerBar) */}
          <BuilderManagerColumn>
            <ReportManagerBar
              appId={appId}
              appSlug={appSlug}
              currentReportId={reportId ?? null}
              isDirty={isDirty}
            />
          </BuilderManagerColumn>

          {/* Canvas or preview (center) + block palette strip below */}
          <div className="flex min-h-0 min-w-0 flex-1 flex-col">
            {showPreview ? (
              <div className="min-h-0 flex-1 overflow-auto">
                <Suspense
                  fallback={
                    <p className="p-4 text-sm text-gray-400 dark:text-gray-500">
                      {t('common.loading')}
                    </p>
                  }
                >
                  <ReportPreview appId={appId} config={config} />
                </Suspense>
              </div>
            ) : (
              /* One shared DndContext over canvas + palette so palette drags and canvas
                 reorder droppables match (dnd-kit only pairs them within one context). */
              <ReportDndContext
                onInsert={insertBlock}
                onReorder={reorderBlocks}
                typeLabel={(type) => t(`reports.blockType.${type}`)}
              >
                <div className="min-h-0 flex-1 overflow-auto">
                  <ReportCanvas
                    page={config.page}
                    blocks={config.blocks}
                    selectedId={selectedId}
                    onSelect={setSelectedId}
                    onDelete={deleteBlock}
                  />
                </div>
                <div className={PALETTE_STRIP_CLASS}>
                  <BlockPalette onAdd={addBlock} />
                </div>
              </ReportDndContext>
            )}
          </div>

          {/* Properties (right) */}
          <BuilderPropertiesColumn>
            {selected ? (
              <ReportBlockFields
                block={selected}
                appId={appId}
                update={(patch) => updateBlock(selected.id, patch)}
                onSelectBlock={setSelectedId}
              />
            ) : (
              <GeneralPanel
                name={name}
                description={description}
                page={config.page}
                onName={(v) => {
                  setName(v);
                  setIsDirty(true);
                }}
                onDescription={(v) => {
                  setDescription(v);
                  setIsDirty(true);
                }}
                onPage={(page) => mutateConfig({ ...config, page })}
              />
            )}
          </BuilderPropertiesColumn>
        </BuilderBody>
      )}
    </BuilderShellLayout>
  );
}

function GeneralPanel({
  name,
  description,
  page,
  onName,
  onDescription,
  onPage,
}: {
  name: string;
  description: string;
  page: ReportConfig['page'];
  onName: (v: string) => void;
  onDescription: (v: string) => void;
  onPage: (page: ReportConfig['page']) => void;
}) {
  const { t } = useTranslation();
  return (
    <div className="space-y-3">
      <div>
        <label className="mb-0.5 block text-xs text-gray-500 dark:text-gray-400">
          {t('reports.nameLabel')}
        </label>
        <input
          type="text"
          value={name}
          onChange={(e) => onName(e.target.value)}
          autoFocus
          className={fieldCls}
        />
      </div>
      <div>
        <label className="mb-0.5 block text-xs text-gray-500 dark:text-gray-400">
          {t('reports.descriptionLabel')}
        </label>
        <input
          type="text"
          value={description}
          onChange={(e) => onDescription(e.target.value)}
          className={fieldCls}
        />
      </div>
      <div className="border-t border-gray-100 dark:border-gray-700 pt-2">
        <h4 className="mb-2 text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
          {t('reports.pageSettings')}
        </h4>
        <div className="flex gap-2">
          <div className="flex-1">
            <label className="mb-0.5 block text-xs text-gray-500 dark:text-gray-400">
              {t('reports.pageSize')}
            </label>
            <select
              value={page.size}
              onChange={(e) => onPage({ ...page, size: e.target.value as ReportPageSize })}
              className={fieldCls}
            >
              <option value="A4">A4</option>
              <option value="Letter">Letter</option>
            </select>
          </div>
          <div className="flex-1">
            <label className="mb-0.5 block text-xs text-gray-500 dark:text-gray-400">
              {t('reports.orientation')}
            </label>
            <select
              value={page.orientation}
              onChange={(e) =>
                onPage({ ...page, orientation: e.target.value as ReportOrientation })
              }
              className={fieldCls}
            >
              <option value="portrait">{t('reports.portrait')}</option>
              <option value="landscape">{t('reports.landscape')}</option>
            </select>
          </div>
        </div>
        <div className="mt-2 grid grid-cols-4 gap-1.5">
          {(['top', 'right', 'bottom', 'left'] as const).map((side) => (
            <div key={side}>
              <label className="mb-0.5 block text-[10px] uppercase text-gray-400 dark:text-gray-500">
                {side}
              </label>
              <input
                type="number"
                value={page.margin[side]}
                onChange={(e) =>
                  onPage({ ...page, margin: { ...page.margin, [side]: Number(e.target.value) } })
                }
                className="w-full rounded border border-gray-300 dark:border-gray-600 px-1.5 py-1 text-sm focus:outline-none focus:ring-2 focus:ring-blue-500"
              />
            </div>
          ))}
        </div>
        <HeaderFooterEditor
          label={t('reports.header')}
          value={page.header}
          onChange={(v) => onPage({ ...page, header: v })}
        />
        <HeaderFooterEditor
          label={t('reports.footer')}
          value={page.footer}
          onChange={(v) => onPage({ ...page, footer: v })}
        />
        <p className="mt-1 text-[10px] text-gray-400 dark:text-gray-500">
          {t('reports.headerFooterHint')}
        </p>
      </div>
    </div>
  );
}

function HeaderFooterEditor({
  label,
  value,
  onChange,
}: {
  label: string;
  value: ReportHeaderFooter | undefined;
  onChange: (v: ReportHeaderFooter) => void;
}) {
  const { t } = useTranslation();
  const v = value ?? { left: '', center: '', right: '' };
  const slots: Array<keyof ReportHeaderFooter> = ['left', 'center', 'right'];
  return (
    <div className="mt-2">
      <h4 className="mb-1 text-xs font-semibold uppercase tracking-wide text-gray-400 dark:text-gray-500">
        {label}
      </h4>
      <div className="grid grid-cols-3 gap-1">
        {slots.map((slot) => (
          <input
            key={slot}
            type="text"
            value={v[slot]}
            onChange={(e) => onChange({ ...v, [slot]: e.target.value })}
            placeholder={t(`reports.slot.${slot}`)}
            className="w-full rounded border border-gray-300 dark:border-gray-600 px-1.5 py-1 text-xs focus:outline-none focus:ring-2 focus:ring-blue-500"
          />
        ))}
      </div>
    </div>
  );
}

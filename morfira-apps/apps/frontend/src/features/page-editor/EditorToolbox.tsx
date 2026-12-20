import { useState } from 'react';
import { useDraggable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { useTranslation } from 'react-i18next';
import { getAllElements, type ElementRegistration } from '../elements/registry.js';
import { useRuntimeElementTypes, type RuntimeElementType } from '../elements/runtime-types.js';
import { elementLabel } from '../elements/element-label.js';
import { elementIcon } from '../elements/element-icons.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { useEditorStore } from './editor-store.js';
import {
  PALETTE_GRID_CLASS,
  PALETTE_TILE_CLASS,
  PALETTE_TILE_TONE,
  PaletteTileContent,
} from '../builder-shell/palette.js';
import {
  useElementTemplates,
  useDeleteTemplate,
  type ElementTemplate,
} from './hooks/use-element-templates.js';

const CATEGORIES: Array<{ id: string; labelKey: string }> = [
  { id: 'all', labelKey: 'editor.toolbox.catAll' },
  { id: 'data', labelKey: 'editor.toolbox.catData' },
  { id: 'visualization', labelKey: 'editor.toolbox.catVisualization' },
  { id: 'input', labelKey: 'editor.toolbox.catInput' },
  { id: 'action', labelKey: 'editor.toolbox.catAction' },
  { id: 'workflow', labelKey: 'editor.toolbox.catWorkflow' },
];

interface DragData {
  type: 'new' | 'template';
  elementType?: string;
  templateId?: number;
  templateConfig?: Record<string, unknown>;
  templateDataSource?: Record<string, unknown> | null;
}

/**
 * Inserts an element on click (alternative to drag-and-drop): at the next free row
 * below the existing elements. Makes the palette operable by keyboard/automation
 * (dragging remains available as well).
 */
function addElementByClick(type: string, config?: Record<string, unknown>): void {
  const store = useEditorStore.getState();
  if (!store.pageId) return;
  const items = store.getLayout().items;
  const nextY = items.reduce((max, it) => Math.max(max, it.y + it.h), 0);
  store.addElement(type, { x: 0, y: nextY });
  if (config) {
    const newest = useEditorStore.getState().elements.at(-1);
    if (newest) useEditorStore.getState().updateConfig(newest.id, config);
  }
}

function ToolboxItem({ reg }: { reg: ElementRegistration }) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `toolbox-${reg.type}`,
    data: { type: 'new', elementType: reg.type } satisfies DragData,
  });
  const label = elementLabel(t, reg.type);

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={() => addElementByClick(reg.type)}
      data-testid={`palette-${reg.type}`}
      style={{ transform: CSS.Translate.toString(transform), opacity: isDragging ? 0.5 : 1 }}
      className={`${PALETTE_TILE_CLASS} ${PALETTE_TILE_TONE}`}
      title={t('editor.toolbox.dragItemTitle', { label })}
    >
      <PaletteTileContent icon={elementIcon(reg.type)} label={label} />
    </div>
  );
}

/**
 * Runtime element type from the manifest (G7): uses the template drag path — on drop
 * an element is created with element_type = typeKey and the manifest defaultConfig.
 */
function RuntimeTypeItem({ rt }: { rt: RuntimeElementType }) {
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `runtime-type-${rt.typeKey}`,
    data: {
      type: 'template',
      elementType: rt.typeKey,
      templateConfig: rt.defaultConfig,
      templateDataSource: null,
    } satisfies DragData,
  });

  return (
    <div
      ref={setNodeRef}
      {...listeners}
      {...attributes}
      onClick={() => addElementByClick(rt.typeKey, rt.defaultConfig)}
      data-testid={`palette-${rt.typeKey}`}
      style={{ transform: CSS.Translate.toString(transform), opacity: isDragging ? 0.5 : 1 }}
      className={`${PALETTE_TILE_CLASS} border-violet-200 bg-violet-50 hover:border-violet-400 hover:bg-violet-100 dark:border-violet-900 dark:bg-violet-950/40 dark:hover:border-violet-700 dark:hover:bg-violet-900/40`}
      title={rt.description ?? rt.label}
    >
      <PaletteTileContent
        icon="🧩"
        label={rt.label}
        labelClassName="text-violet-800 dark:text-violet-300"
      />
    </div>
  );
}

function TemplateItem({ tpl, onDelete }: { tpl: ElementTemplate; onDelete: (id: number) => void }) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `template-${tpl.id}`,
    data: {
      type: 'template',
      elementType: tpl.template.element_type,
      templateId: tpl.id,
      templateConfig: tpl.template.config,
      templateDataSource: tpl.template.data_source,
    } satisfies DragData,
  });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Translate.toString(transform), opacity: isDragging ? 0.5 : 1 }}
      className="group flex items-center gap-2 px-3 py-2 rounded-lg border border-amber-200 dark:border-amber-900 bg-amber-50 dark:bg-amber-950/40 hover:border-amber-400 cursor-grab active:cursor-grabbing transition-colors text-sm select-none"
    >
      <div {...listeners} {...attributes} className="flex-1 flex items-center gap-2 min-w-0">
        <span>{elementIcon(tpl.template.element_type)}</span>
        <span className="font-medium text-amber-800 dark:text-amber-300 truncate">{tpl.name}</span>
      </div>
      <button
        onClick={(e) => {
          e.stopPropagation();
          onDelete(tpl.id);
        }}
        className="opacity-0 group-hover:opacity-100 text-red-400 hover:text-red-600 dark:hover:text-red-400 text-xs transition-opacity"
        title={t('editor.toolbox.deleteTemplateTitle')}
      >
        ✕
      </button>
    </div>
  );
}

export function EditorToolbox() {
  const { t } = useTranslation();
  const [activeCategory, setActiveCategory] = useState('all');
  const [search, setSearch] = useState('');
  const [showTemplates, setShowTemplates] = useState(false);

  const confirm = useConfirm();
  const { appId } = useEditorStore();
  const { data: templates = [] } = useElementTemplates(appId);
  const deleteMutation = useDeleteTemplate(appId);

  const askDeleteTemplate = async (id: number, name: string) => {
    const ok = await confirm({
      text: t('editor.toolbox.deleteTemplateConfirm', { name }),
      confirmLabel: t('common.delete'),
    });
    if (ok) deleteMutation.mutate(id);
  };

  const all = getAllElements();
  const filtered = all.filter((reg) => {
    const matchesCategory = activeCategory === 'all' || reg.category === activeCategory;
    const matchesSearch =
      !search ||
      elementLabel(t, reg.type).toLowerCase().includes(search.toLowerCase()) ||
      reg.type.includes(search.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  // Runtime element types from the manifest (G7) — selectable in the palette without a redeploy.
  const runtimeTypes = useRuntimeElementTypes();
  const filteredRuntime = runtimeTypes.filter((rt) => {
    const matchesCategory = activeCategory === 'all' || rt.category === activeCategory;
    const matchesSearch =
      !search ||
      rt.label.toLowerCase().includes(search.toLowerCase()) ||
      rt.typeKey.includes(search.toLowerCase());
    return matchesCategory && matchesSearch;
  });

  return (
    <div className="flex flex-col h-full">
      {/* ── Frozen header ─────────────────────────────────────────── */}
      <div className="shrink-0 px-3 pt-3 space-y-2 border-b border-gray-200 dark:border-gray-700 pb-2">
        {/* Tab: Elements / Templates */}
        <div className="flex -mx-3 px-3">
          <button
            onClick={() => setShowTemplates(false)}
            className={`flex-1 pb-1.5 text-xs font-semibold transition-colors ${!showTemplates ? 'border-b-2 border-blue-600 text-blue-600 dark:text-blue-400' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'}`}
          >
            {t('editor.toolbox.elements')}
          </button>
          <button
            onClick={() => setShowTemplates(true)}
            className={`flex-1 pb-1.5 text-xs font-semibold transition-colors ${showTemplates ? 'border-b-2 border-amber-500 text-amber-600 dark:text-amber-400' : 'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200'}`}
          >
            {t('editor.toolbox.templates')} {templates.length > 0 && `(${templates.length})`}
          </button>
        </div>

        {!showTemplates && (
          <>
            <input
              type="text"
              value={search}
              onChange={(e) => setSearch(e.target.value)}
              placeholder={t('editor.toolbox.search')}
              className="w-full px-2 py-1.5 text-xs border border-gray-200 dark:border-gray-700 rounded-lg focus:outline-none focus:ring-1 focus:ring-blue-400"
            />
            <div className="flex flex-wrap gap-1">
              {CATEGORIES.map((cat) => (
                <button
                  key={cat.id}
                  onClick={() => setActiveCategory(cat.id)}
                  className={[
                    'px-2 py-0.5 text-xs rounded-full border transition-colors',
                    activeCategory === cat.id
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'border-gray-200 dark:border-gray-700 text-gray-600 dark:text-gray-300 hover:border-gray-400',
                  ].join(' ')}
                >
                  {t(cat.labelKey)}
                </button>
              ))}
            </div>
          </>
        )}
      </div>

      {/* ── Scrollable body ───────────────────────────────────────── */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3 py-2">
        {showTemplates ? (
          <div className="space-y-1">
            {templates.map((tpl) => (
              <TemplateItem
                key={tpl.id}
                tpl={tpl}
                onDelete={(id) => void askDeleteTemplate(id, tpl.name)}
              />
            ))}
            {templates.length === 0 && (
              <p className="text-xs text-gray-400 dark:text-gray-500 text-center py-6">
                {t('editor.toolbox.noTemplates')}
                <br />
                {t('editor.toolbox.noTemplatesHint')}
              </p>
            )}
          </div>
        ) : (
          <div className={PALETTE_GRID_CLASS}>
            {filtered.map((reg) => (
              <ToolboxItem key={reg.type} reg={reg} />
            ))}
            {filteredRuntime.map((rt) => (
              <RuntimeTypeItem key={rt.typeKey} rt={rt} />
            ))}
            {filtered.length === 0 && filteredRuntime.length === 0 && (
              <p className="col-span-full text-xs text-gray-400 dark:text-gray-500 text-center py-4">
                {t('editor.toolbox.noElements')}
              </p>
            )}
          </div>
        )}
      </div>
    </div>
  );
}


import { useMemo, useState, useEffect } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import {
  DndContext,
  PointerSensor,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragMoveEvent,
  type DragOverEvent,
  type DragStartEvent,
  closestCenter,
} from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import { Trash2 } from 'lucide-react';
import type { LocalizableText } from '@morfira/types';
import { api } from '../../lib/api-client.js';
import { usePageText } from '../../lib/page-text.js';
import { useConfirm } from '../shared/ConfirmProvider.js';
import { CreatePageModal } from '../admin/CreatePageModal.js';
import { flattenTree, descendantIds, getProjection, buildReorder } from './page-tree.js';
import { useDndAccessibility } from '../shared/dnd-accessibility.js';

/** One indent step (px) per nesting level; nesting is capped at this depth. */
const INDENT_WIDTH = 16;
const MAX_DEPTH = 2;

type ReorderItem = { id: number; sort_order: number; parent_id: number | null };

export interface AdminPage {
  id: number;
  slug: string;
  parent_id: number | null;
  meta: {
    /** May be an `$i18n` node (ADR 0026) — shown via `pageText`. */
    title: LocalizableText;
    pageType?: string;
    heading?: LocalizableText;
    /** Show the shell's heading (missing = yes; from look generation 2 also the page title, ADR 0478). */
    headingVisible?: boolean;
    icon?: string;
    showInMenu?: boolean;
    help?: LocalizableText;
    /** Page permission (ADR 0330): app roles that can see the page. */
    roles?: string[];
  };
  is_active: boolean;
  sort_order: number;
}

interface Props {
  appId: number;
  appSlug: string;
  currentPageId: number | null;
  isDirty: boolean;
  selectedPageId?: number | null;
  onSelectPage?: (page: AdminPage | null) => void;
}

// ── SortablePageItem ──────────────────────────────────────────────────────────

interface ItemProps {
  page: AdminPage;
  /** Nesting level for indentation; while dragging this is the projected depth. */
  depth: number;
  isActive: boolean;
  isSelected: boolean;
  onSelect: () => void;
  onDuplicate: () => void;
  onDelete: () => void;
}

function SortablePageItem({
  page,
  depth,
  isActive,
  isSelected,
  onSelect,
  onDuplicate,
  onDelete,
}: ItemProps) {
  const { t } = useTranslation();
  const text = usePageText();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: page.id,
  });

  return (
    <div
      ref={setNodeRef}
      style={{
        transform: CSS.Transform.toString(transform),
        transition,
        opacity: isDragging ? 0.4 : 1,
        marginLeft: depth * INDENT_WIDTH,
      }}
      className={[
        'group flex items-center gap-1 rounded-lg border text-sm transition-colors cursor-pointer',
        isSelected
          ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/40'
          : 'border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 hover:border-gray-300 dark:hover:border-gray-600',
        isActive ? 'ring-1 ring-blue-500' : '',
        !page.is_active ? 'opacity-60' : '',
      ].join(' ')}
      onClick={onSelect}
    >
      {/* Drag handle */}
      <button
        {...attributes}
        {...listeners}
        className="shrink-0 px-1.5 py-2 text-gray-300 dark:text-gray-600 hover:text-gray-500 dark:hover:text-gray-400 cursor-grab active:cursor-grabbing"
        onClick={(e) => e.stopPropagation()}
        title={t('editor.pageDragToNest')}
        tabIndex={-1}
      >
        ⠿
      </button>

      {/* Page name */}
      <span className="flex-1 min-w-0 py-1.5 truncate">
        {depth > 0 && <span className="text-gray-300 dark:text-gray-600 mr-1">↳</span>}
        <span
          className={
            isSelected
              ? 'font-medium text-blue-700 dark:text-blue-300'
              : 'text-gray-700 dark:text-gray-200'
          }
        >
          {text(page.meta.title) || page.slug}
        </span>
        {!page.is_active && (
          <span className="ml-1 text-[10px] text-gray-400 dark:text-gray-500">
            {t('editor.inactiveTag')}
          </span>
        )}
        {isActive && <span className="ml-1 text-[10px] text-blue-500">✎</span>}
      </span>

      {/* Action buttons (visible on hover / selected). No "Öffnen" (open) button: the row itself
          opens the page for editing — a second way there is just noise. */}
      <div
        className="flex items-center pr-1 gap-0.5 opacity-0 group-hover:opacity-100 transition-opacity"
        onClick={(e) => e.stopPropagation()}
      >
        <button
          onClick={onDuplicate}
          title={t('common.duplicate')}
          className="w-5 h-5 flex items-center justify-center rounded text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-200 hover:bg-gray-100 dark:hover:bg-gray-700 text-xs"
        >
          ⧉
        </button>
        <button
          onClick={onDelete}
          title={t('common.delete')}
          aria-label={t('common.delete')}
          className="w-5 h-5 flex items-center justify-center rounded text-red-400 hover:text-red-600 dark:hover:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40"
        >
          <Trash2 className="h-3.5 w-3.5" />
        </button>
      </div>
    </div>
  );
}

// ── PageManagerBar ────────────────────────────────────────────────────────────

export function PageManagerBar({
  appId,
  appSlug,
  currentPageId,
  isDirty,
  selectedPageId,
  onSelectPage,
}: Props) {
  const { t } = useTranslation();
  const dndAccessibility = useDndAccessibility();
  const text = usePageText();
  const navigate = useNavigate();
  const qc = useQueryClient();
  const confirm = useConfirm();
  const [showCreate, setShowCreate] = useState(false);
  const [localPages, setLocalPages] = useState<AdminPage[]>([]);

  const { data: pages, isLoading } = useQuery({
    queryKey: ['admin-pages', appId],
    queryFn: () => api.get<{ data: AdminPage[] }>(`/api/admin/apps/${appId}/pages`),
    select: (r) => r.data,
  });

  // Keep local list in sync with server data (for optimistic reorder)
  useEffect(() => {
    if (pages) setLocalPages(pages);
  }, [pages]);

  // Keep the settings panel + selection in lockstep with the page open for editing: clicking a row
  // opens that page (navigates), so the active page is always the selected one — a single highlight,
  // and the canvas/settings never show a different page than the one selected (fixes the "element not
  // shown" + "two pages highlighted" confusion).
  useEffect(() => {
    if (!pages || !currentPageId || selectedPageId === currentPageId) return;
    const cur = pages.find((p) => p.id === currentPageId);
    if (cur) onSelectPage?.(cur);
  }, [pages, currentPageId, selectedPageId, onSelectPage]);

  const reorderMutation = useMutation({
    mutationFn: (order: ReorderItem[]) =>
      api.patch(`/api/admin/apps/${appId}/pages/reorder`, { order }),
    onSuccess: () => {
      // Order + nesting become visible in the app menu immediately.
      void qc.invalidateQueries({ queryKey: ['app-nav', appId] });
    },
    onError: () => {
      // Revert optimistic update
      if (pages) setLocalPages(pages);
    },
  });

  const duplicateMutation = useMutation({
    mutationFn: (pageId: number) =>
      api.post<{ data: { id: number; slug: string } }>(`/api/admin/pages/${pageId}/duplicate`, {}),
    onSuccess: (res) => {
      void qc.invalidateQueries({ queryKey: ['admin-pages', appId] });
      void qc.invalidateQueries({ queryKey: ['app-nav', appId] });
      openPage(res.data.id);
    },
  });

  const deleteMutation = useMutation({
    mutationFn: (pageId: number) => api.delete(`/api/admin/pages/${pageId}`),
    onSuccess: (_res, deletedId) => {
      void qc.invalidateQueries({ queryKey: ['admin-pages', appId] });
      void qc.invalidateQueries({ queryKey: ['app-nav', appId] });
      // The subpages are deleted along with it (cascade via parent_id) — so only a page outside the
      // deleted subtree qualifies as a fallback target.
      const gone = descendantIds(localPages, deletedId).add(deletedId);
      if (currentPageId !== null && gone.has(currentPageId)) {
        const next = pages?.find((p) => !gone.has(p.id));
        if (next) openPage(next.id);
        else void navigate({ to: '/$appSlug/page-builder', params: { appSlug } });
      }
      if (selectedPageId != null && gone.has(selectedPageId)) onSelectPage?.(null);
    },
  });

  const openPage = (pageId: number) => {
    void navigate({
      to: '/$appSlug/page-builder/$pageId',
      params: { appSlug, pageId: String(pageId) },
    });
  };

  const handleOpen = async (page: AdminPage) => {
    if (page.id === currentPageId) return;
    if (isDirty && !(await confirm({ text: t('editor.switchPageConfirm'), tone: 'neutral' }))) {
      return;
    }
    openPage(page.id);
    onSelectPage?.(page);
  };

  // Deleting is final (the endpoint removes the row, the DB cleans up elements, layout,
  // rules and subpages via cascade) — the confirmation therefore names the subpages
  // explicitly, otherwise they vanish along with it unannounced.
  const handleDelete = async (page: AdminPage) => {
    const childCount = descendantIds(localPages, page.id).size;
    const ok = await confirm({
      title: t('editor.pageDeleteTitle'),
      text: childCount
        ? t('editor.pageDeleteConfirmWithChildren', {
            title: text(page.meta.title),
            count: childCount,
          })
        : t('editor.pageDeleteConfirm', { title: text(page.meta.title) }),
      confirmLabel: t('common.delete'),
    });
    if (ok) deleteMutation.mutate(page.id);
  };

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  // Drag-to-nest state: the active page, the page we hover and the horizontal offset that drives the
  // projected indent level (dnd-kit sortable-tree pattern, see page-tree.ts).
  const [activeId, setActiveId] = useState<number | null>(null);
  const [overId, setOverId] = useState<number | null>(null);
  const [offsetLeft, setOffsetLeft] = useState(0);

  // Flattened (DFS) view with depth; while dragging, the active item's descendants are hidden so a
  // subtree can't be dropped inside itself.
  const flat = useMemo(() => flattenTree(localPages), [localPages]);
  const visibleFlat = useMemo(() => {
    if (activeId === null) return flat;
    const desc = descendantIds(localPages, activeId);
    return flat.filter((p) => !desc.has(p.id));
  }, [flat, localPages, activeId]);

  const projection =
    activeId !== null && overId !== null
      ? getProjection(visibleFlat, activeId, overId, offsetLeft, INDENT_WIDTH, MAX_DEPTH)
      : null;

  const resetDrag = () => {
    setActiveId(null);
    setOverId(null);
    setOffsetLeft(0);
  };

  const handleDragStart = ({ active }: DragStartEvent) => {
    setActiveId(Number(active.id));
    setOverId(Number(active.id));
  };
  const handleDragMove = ({ delta }: DragMoveEvent) => setOffsetLeft(delta.x);
  const handleDragOver = ({ over }: DragOverEvent) => setOverId(over ? Number(over.id) : null);

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    const aId = Number(active.id);
    const oId = over ? Number(over.id) : null;
    const dragOffset = offsetLeft;
    resetDrag();
    if (oId === null) return;
    const parentId =
      getProjection(visibleFlat, aId, oId, dragOffset, INDENT_WIDTH, MAX_DEPTH)?.parentId ?? null;
    const order = buildReorder(localPages, aId, oId, parentId);
    // Optimistic: apply new sort_order + parent_id locally; the menu refreshes via reorderMutation.
    const byId = new Map(order.map((o) => [o.id, o]));
    setLocalPages((prev) =>
      prev.map((p) => {
        const o = byId.get(p.id);
        return o ? { ...p, sort_order: o.sort_order, parent_id: o.parent_id } : p;
      })
    );
    reorderMutation.mutate(order);
  };

  return (
    <div className="flex flex-col h-full">
      {/* Header */}
      <div className="flex items-center justify-between px-3 py-1.5 border-b border-gray-100 dark:border-gray-700 shrink-0">
        <h3 className="text-xs font-semibold uppercase tracking-wide text-gray-500 dark:text-gray-400">
          {t('editor.pages')}
        </h3>
        <button
          onClick={() => setShowCreate(true)}
          className="text-xs font-medium text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 px-2 py-0.5 rounded hover:bg-blue-50 dark:hover:bg-blue-950/40 transition-colors"
        >
          {t('common.newPage')}
        </button>
      </div>

      {/* Sortable list */}
      <div className="flex-1 min-h-0 overflow-y-auto p-2 space-y-1">
        {isLoading &&
          Array.from({ length: 3 }).map((_, i) => (
            <div key={i} className="h-8 bg-gray-100 dark:bg-gray-700 rounded animate-pulse" />
          ))}

        {!isLoading && localPages.length === 0 && (
          <p className="text-xs text-gray-400 dark:text-gray-500 py-1 text-center">
            {t('common.noPagesYet')}
          </p>
        )}

        <DndContext
          sensors={sensors}
          accessibility={dndAccessibility}
          collisionDetection={closestCenter}
          onDragStart={handleDragStart}
          onDragMove={handleDragMove}
          onDragOver={handleDragOver}
          onDragEnd={handleDragEnd}
          onDragCancel={resetDrag}
        >
          <SortableContext
            items={visibleFlat.map((p) => p.id)}
            strategy={verticalListSortingStrategy}
          >
            {visibleFlat.map((page) => (
              <SortablePageItem
                key={page.id}
                page={page}
                depth={page.id === activeId && projection ? projection.depth : page.depth}
                isActive={page.id === currentPageId}
                isSelected={page.id === selectedPageId}
                onSelect={() => void handleOpen(page)}
                onDuplicate={() => duplicateMutation.mutate(page.id)}
                onDelete={() => void handleDelete(page)}
              />
            ))}
          </SortableContext>
        </DndContext>
      </div>

      {showCreate && (
        <CreatePageModal
          appId={appId}
          onCreated={(newId) => {
            setShowCreate(false);
            void qc.invalidateQueries({ queryKey: ['admin-pages', appId] });
            void qc.invalidateQueries({ queryKey: ['app-nav', appId] });
            openPage(newId);
          }}
          onClose={() => setShowCreate(false)}
        />
      )}
    </div>
  );
}

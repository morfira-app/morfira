import { useCallback, type ReactNode } from 'react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  pointerWithin,
  rectIntersection,
  type CollisionDetection,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragOverEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import { useTranslation } from 'react-i18next';
import type { DataSource, LayoutItem } from '@morfira/types';
import { useEditorStore } from './editor-store.js';
import { hasCollision } from './layout-geometry.js';
import type { BuehnenZiel } from './ContainerBuehne.js';
import { useDndAccessibility } from '../shared/dnd-accessibility.js';

interface DragData {
  type: 'new' | 'move' | 'template' | 'kind';
  elementType?: string;
  templateConfig?: Record<string, unknown>;
  templateDataSource?: Record<string, unknown> | null;
  elementId?: number;
}

type ZellenZiel = { x: number; y: number };

function istBuehnenZiel(data: unknown): data is BuehnenZiel {
  return !!data && typeof data === 'object' && 'ziel' in data;
}

/**
 * Targets of a container stage (ADR 0363) lie above grid cells, which are targets as well — and
 * dnd-kit evaluates geometrically, not by DOM stacking. If the pointer is on a stage target, it
 * wins; otherwise the previous procedure, over the cells only.
 */
export const buehneZuerst: CollisionDetection = (args) => {
  const buehne = args.droppableContainers.filter((c) => istBuehnenZiel(c.data.current));
  if (args.pointerCoordinates) {
    const treffer = pointerWithin({ ...args, droppableContainers: buehne });
    if (treffer.length > 0) return treffer;
  }
  return rectIntersection({
    ...args,
    droppableContainers: args.droppableContainers.filter((c) => !istBuehnenZiel(c.data.current)),
  });
};

/**
 * Wraps the whole editor working area (toolbox + canvas) so that draggable
 * elements from the toolbox and the droppable grid cells in the canvas share a
 * single DndContext. dnd-kit only matches draggables and droppables that live in
 * the same context tree, so this must sit above both.
 */
export function EditorDndContext({ children }: { children: ReactNode }) {
  const { t } = useTranslation();
  const dndAccessibility = useDndAccessibility();

  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const handleDragStart = useCallback(({ active }: DragStartEvent) => {
    const d = active.data.current as DragData | undefined;
    if ((d?.type === 'move' || d?.type === 'kind') && d.elementId !== undefined) {
      useEditorStore.getState().selectElement(d.elementId);
    }
  }, []);

  // Mirror the hovered target cell into the active gesture so the alignment
  // guides follow the element while it is being dragged to a new position.
  const handleDragOver = useCallback(({ active, over }: DragOverEvent) => {
    const store = useEditorStore.getState();
    const ueber = over?.data.current;
    const d = active.data.current as DragData | undefined;
    if (d?.type !== 'move' || d.elementId === undefined) return;
    const item = store.getLayout().items.find((i) => i.elementId === d.elementId);
    if (!item) return;
    const overData = istBuehnenZiel(ueber) ? undefined : (ueber as ZellenZiel | undefined);
    if (!overData) {
      store.setActiveGesture(null);
      return;
    }
    store.setActiveGesture({
      x: overData.x,
      y: overData.y,
      w: item.w,
      h: item.h,
      elementId: item.elementId,
    });
  }, []);

  const handleDragEnd = useCallback(({ active, over }: DragEndEvent) => {
    useEditorStore.getState().setActiveGesture(null);
    if (!over) return;

    const activeData = active.data.current as DragData | undefined;
    if (!activeData) return;
    const store = useEditorStore.getState();

    // Into a stage: create new, move in from the grid, or move within.
    const ueber = over.data.current;
    if (istBuehnenZiel(ueber)) {
      if ((activeData.type === 'new' || activeData.type === 'template') && activeData.elementType) {
        store.addElementToContainer(activeData.elementType, ueber.ziel, {
          ...(activeData.templateConfig ? { config: activeData.templateConfig } : {}),
          ...(activeData.templateDataSource !== undefined
            ? { dataSource: (activeData.templateDataSource as DataSource | null) ?? null }
            : {}),
        });
      } else if (activeData.elementId !== undefined) {
        store.placeInContainer(activeData.elementId, ueber.ziel);
      }
      return;
    }

    const overData = ueber as ZellenZiel | undefined;
    if (!overData) return;

    // From a stage into the grid: the element leaves its container.
    if (activeData.type === 'kind' && activeData.elementId !== undefined) {
      const proposed: LayoutItem = { elementId: activeData.elementId, ...overData, w: 6, h: 2 };
      const frei = !hasCollision(store.getLayout().items, proposed, activeData.elementId);
      store.takeOutOfContainer(activeData.elementId, frei ? overData : undefined);
      return;
    }

    if ((activeData.type === 'new' || activeData.type === 'template') && activeData.elementType) {
      store.addElement(activeData.elementType, { x: overData.x, y: overData.y });
      if (activeData.type === 'template') {
        const newest = useEditorStore.getState().elements.at(-1);
        if (newest && activeData.templateConfig) {
          useEditorStore.getState().updateConfig(newest.id, activeData.templateConfig);
        }
        if (newest && activeData.templateDataSource !== undefined) {
          useEditorStore
            .getState()
            .updateDataSource(
              newest.id,
              (activeData.templateDataSource as DataSource | null) ?? null
            );
        }
      }
    } else if (activeData.type === 'move' && activeData.elementId !== undefined) {
      const id = activeData.elementId;
      const layout = store.getLayout();
      const item = layout.items.find((i) => i.elementId === id);
      if (!item) return;

      const proposed: LayoutItem = { ...item, x: overData.x, y: overData.y };
      if (!hasCollision(layout.items, proposed, id)) {
        store.updateLayoutItem(id, { x: overData.x, y: overData.y });
      }
    }
  }, []);

  const handleDragCancel = useCallback(() => {
    useEditorStore.getState().setActiveGesture(null);
  }, []);

  return (
    <DndContext
      sensors={sensors}
      accessibility={dndAccessibility}
      collisionDetection={buehneZuerst}
      onDragStart={handleDragStart}
      onDragOver={handleDragOver}
      onDragEnd={handleDragEnd}
      onDragCancel={handleDragCancel}
    >
      {children}
      <DragOverlay>
        <div className="px-3 py-2 bg-blue-600 text-white text-xs rounded-lg shadow-xl opacity-80">
          {t('editor.placeElement')}
        </div>
      </DragOverlay>
    </DndContext>
  );
}

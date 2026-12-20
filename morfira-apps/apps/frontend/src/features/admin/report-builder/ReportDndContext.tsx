import { useCallback, useState, type ReactNode } from 'react';
import {
  DndContext,
  DragOverlay,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
  type DragStartEvent,
} from '@dnd-kit/core';
import type { ReportBlockType } from '@morfira/zod-schemas';
import { useDndAccessibility } from '../../shared/dnd-accessibility.js';

/**
 * Drag payloads in the report editor — discriminated union over the three sources/targets:
 * a palette entry (new block), an existing canvas block (move) and the
 * canvas drop zone (to the end / empty report).
 */
export type ReportDragData =
  | { kind: 'palette'; blockType: ReportBlockType }
  | { kind: 'block'; blockId: string }
  | { kind: 'canvas' };

interface Props {
  /** Insert a new block; `beforeId` = before this block, `null` = append at the end. */
  onInsert: (type: ReportBlockType, beforeId: string | null) => void;
  /** Move the existing block `activeId` to the position of `overId`. */
  onReorder: (activeId: string, overId: string) => void;
  /** Label of the block type for the drag preview (palette). */
  typeLabel: (type: ReportBlockType) => string;
  children: ReactNode;
}

/**
 * Wraps canvas + palette in **one** DndContext (analogous to `EditorDndContext` in the page builder):
 * dnd-kit matches draggables and droppables only within the same context tree, so it has to
 * sit above both. Palette entries are dragged into the report this way, existing blocks
 * are reordered by drag. The state mutation lives in the calling shell (callbacks).
 */
export default function ReportDndContext({ onInsert, onReorder, typeLabel, children }: Props) {
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }));
  const dndAccessibility = useDndAccessibility();
  const [active, setActive] = useState<ReportDragData | null>(null);

  const onDragStart = useCallback(({ active }: DragStartEvent) => {
    setActive((active.data.current as ReportDragData | undefined) ?? null);
  }, []);

  const onDragEnd = useCallback(
    ({ active, over }: DragEndEvent) => {
      setActive(null);
      if (!over) return;
      const a = active.data.current as ReportDragData | undefined;
      const o = over.data.current as ReportDragData | undefined;
      if (a?.kind === 'palette') {
        onInsert(a.blockType, o?.kind === 'block' ? o.blockId : null);
      } else if (a?.kind === 'block' && o?.kind === 'block' && a.blockId !== o.blockId) {
        onReorder(a.blockId, o.blockId);
      }
    },
    [onInsert, onReorder]
  );

  return (
    <DndContext
      sensors={sensors}
      accessibility={dndAccessibility}
      collisionDetection={closestCenter}
      onDragStart={onDragStart}
      onDragEnd={onDragEnd}
      onDragCancel={() => setActive(null)}
    >
      {children}
      {/* The preview follows the cursor only for new palette blocks; moved blocks are shown by the
          sortable transform itself. */}
      <DragOverlay>
        {active?.kind === 'palette' ? (
          <div className="rounded-lg bg-blue-600 px-3 py-2 text-xs font-medium text-white shadow-xl">
            {typeLabel(active.blockType)}
          </div>
        ) : null}
      </DragOverlay>
    </DndContext>
  );
}

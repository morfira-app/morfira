import { useTranslation } from 'react-i18next';
import { useDroppable } from '@dnd-kit/core';
import { SortableContext, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import type { ReportBlock, ReportPage } from '@morfira/zod-schemas';

import ReportBlockView from './ReportBlockView.js';
import type { ReportDragData } from './ReportDndContext.js';

interface Props {
  page: ReportPage;
  blocks: ReportBlock[];
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelete: (id: string) => void;
}

/**
 * WYSIWYG A4 page canvas: report blocks stacked in flow order. Drag a palette entry onto the page to
 * insert a block, drag a block to reorder (dnd-kit, the same dep the page builder uses), click to
 * select. The surrounding `ReportDndContext` (provided by the shell) owns the DndContext so palette
 * draggables and these droppables share one context. Mirrors the report-renderer's vertical flow —
 * absolute positioning is intentionally out of scope (v1).
 */
export default function ReportCanvas({ page, blocks, selectedId, onSelect, onDelete }: Props) {
  // A4 ≈ 1:√2; landscape swaps it. Width is fixed, height follows content (min via aspect).
  const maxW = page.orientation === 'landscape' ? 800 : 620;

  return (
    <div className="h-full overflow-auto bg-gray-100 dark:bg-gray-900 p-6">
      <div
        className="mx-auto bg-white shadow-md"
        style={{
          maxWidth: maxW,
          minHeight: maxW * (page.orientation === 'landscape' ? 0.7 : 1.414),
        }}
      >
        <div
          style={{
            paddingTop: page.margin.top / 2,
            paddingRight: page.margin.right / 2,
            paddingBottom: page.margin.bottom / 2,
            paddingLeft: page.margin.left / 2,
          }}
        >
          <SortableContext items={blocks.map((b) => b.id)} strategy={verticalListSortingStrategy}>
            <div className="space-y-2">
              {blocks.map((block) => (
                <SortableBlock
                  key={block.id}
                  block={block}
                  selectedId={selectedId}
                  onSelect={onSelect}
                  onDelete={() => onDelete(block.id)}
                />
              ))}
              <CanvasDropZone empty={blocks.length === 0} />
            </div>
          </SortableContext>
        </div>
      </div>
    </div>
  );
}

/**
 * Drop target below the last block: drop a palette entry here to append. When the report is empty it
 * fills the page as the primary "drag a block here" hint; otherwise it is a slim zone that only shows
 * its outline while a block hovers over it.
 */
function CanvasDropZone({ empty }: { empty: boolean }) {
  const { t } = useTranslation();
  const { setNodeRef, isOver } = useDroppable({
    id: 'report-canvas-end',
    data: { kind: 'canvas' } satisfies ReportDragData,
  });

  return (
    <div
      ref={setNodeRef}
      className={[
        'rounded text-center text-sm transition-colors',
        empty ? 'border-2 border-dashed py-16' : 'py-3',
        isOver
          ? 'border-2 border-dashed border-blue-400 bg-blue-50 text-blue-500 dark:bg-blue-950/40'
          : empty
            ? 'border-gray-300 text-gray-400 dark:border-gray-600 dark:text-gray-500'
            : '',
      ].join(' ')}
    >
      {empty ? t('reports.canvasEmpty') : isOver ? t('reports.dropToAppend') : null}
    </div>
  );
}

function SortableBlock({
  block,
  selectedId,
  onSelect,
  onDelete,
}: {
  block: ReportBlock;
  selectedId: string | null;
  onSelect: (id: string) => void;
  onDelete: () => void;
}) {
  const { t } = useTranslation();
  const selected = block.id === selectedId;
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: block.id,
    data: { kind: 'block', blockId: block.id } satisfies ReportDragData,
  });

  return (
    <div
      ref={setNodeRef}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      onClick={() => onSelect(block.id)}
      {...attributes}
      {...listeners}
      className={[
        'group relative cursor-grab rounded border px-2 py-1.5 transition-colors active:cursor-grabbing',
        selected
          ? 'border-blue-400 ring-1 ring-blue-300'
          : 'border-transparent hover:border-gray-200',
        isDragging ? 'opacity-60' : '',
      ].join(' ')}
    >
      {/* Grab affordance — the whole block is draggable; this is just a visual hint on hover. */}
      <div
        className="pointer-events-none absolute -left-5 top-1/2 -translate-y-1/2 text-gray-300 opacity-0 group-hover:opacity-100"
        aria-hidden
        title={t('reports.dragToReorder')}
      >
        ⠿
      </div>
      <button
        onClick={(e) => {
          e.stopPropagation();
          onDelete();
        }}
        // Stop the pointer from starting a drag when the user means to delete.
        onPointerDown={(e) => e.stopPropagation()}
        className="absolute -right-2 -top-2 z-10 hidden h-5 w-5 items-center justify-center rounded-full bg-red-500 text-xs text-white group-hover:flex"
        aria-label={t('common.delete')}
      >
        ×
      </button>
      <ReportBlockView block={block} selectedId={selectedId} onSelectChild={onSelect} />
    </div>
  );
}

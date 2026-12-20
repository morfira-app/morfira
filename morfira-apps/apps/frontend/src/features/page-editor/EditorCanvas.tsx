import { useRef, useState } from 'react';
import { useDroppable, useDraggable } from '@dnd-kit/core';
import { CSS } from '@dnd-kit/utilities';
import { ArrowDownToLine, ArrowRightToLine } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { fillWeight, gridColumnOf } from '@morfira/builder-shared';
import { useEditorStore, type EditorElement } from './editor-store.js';
import type { LayoutItem } from '@morfira/types';
import { elementIcon } from '../elements/element-icons.js';
import { elementLabel } from '../elements/element-label.js';
import { resolveLayoutChange, computeAlignmentGuides, widthToEdge } from './layout-geometry.js';
import { alleKinder, istContainer } from './container-bearbeiten.js';
import { ContainerBuehne } from './ContainerBuehne.js';

interface DragData {
  type: 'new' | 'move' | 'template' | 'kind';
  elementType?: string;
  templateConfig?: Record<string, unknown>;
  templateDataSource?: Record<string, unknown> | null;
  elementId?: number;
}

// ── Sub-components ────────────────────────────────────────────────────────────

function DroppableCell({ x, y }: { x: number; y: number }) {
  const { setNodeRef, isOver } = useDroppable({
    id: `cell-${x}-${y}`,
    data: { x, y },
  });

  return (
    <div
      ref={setNodeRef}
      style={{ gridColumn: x + 1, gridRow: y + 1 }}
      className={[
        'border border-dashed transition-colors pointer-events-auto',
        isOver ? 'border-blue-400 bg-blue-50 dark:bg-blue-950/40' : 'border-transparent',
      ].join(' ')}
    />
  );
}

interface ElementCardProps {
  item: LayoutItem;
  element: EditorElement;
  selected: boolean;
  onSelect: () => void;
  onRemove: () => void;
}

function ElementCard({ item, element, selected, onSelect, onRemove }: ElementCardProps) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, isDragging } = useDraggable({
    id: `el-${element.id}`,
    data: { type: 'move', elementId: element.id } satisfies DragData,
  });

  const cardRef = useRef<HTMLDivElement | null>(null);
  // Live size preview during a resize gesture (in grid units); null when idle.
  const [resizePreview, setResizePreview] = useState<{ w: number; h: number } | null>(null);

  const label = elementLabel(t, element.element_type);
  const container = istContainer(element.element_type);
  const w = resizePreview?.w ?? item.w;
  const h = resizePreview?.h ?? item.h;

  // Filling elements (ADR 0187): the canvas shows the minimum size but marks the intent —
  // otherwise one could not tell in the editor that the table reaches to the window edge in the app.
  const fillsX = item.fillX === true;
  const fillsY = fillWeight(item.fillY) > 0;
  const toEdgeBlocked = useEditorStore((s) => {
    if (fillsX) return false;
    const layout = s.layouts[s.activeBreakpoint] ?? s.layouts.default;
    return widthToEdge(layout.items, item, layout.gridCols) === null;
  });
  const toggleFillX = () => {
    if (!fillsX && toEdgeBlocked) return;
    useEditorStore.getState().setLayoutFill(item.elementId, { fillX: !fillsX });
  };
  const toggleFillY = () =>
    useEditorStore.getState().setLayoutFill(item.elementId, { fillY: !fillsY });

  // ── Resize gesture ──────────────────────────────────────────────────────────
  // The current card width spans `item.w` columns, so one grid step in pixels is
  // (cardWidth + gap) / item.w — this sidesteps measuring the grid's padding.
  function startResize(e: React.PointerEvent, axis: 'e' | 's' | 'se') {
    e.preventDefault();
    e.stopPropagation();
    onSelect();

    const card = cardRef.current;
    if (!card) return;
    const rect = card.getBoundingClientRect();
    const store = useEditorStore.getState();
    const layout = store.getLayout();
    const colStep = (rect.width + layout.gap) / item.w;
    const rowStep = (rect.height + layout.gap) / item.h;

    const startX = e.clientX;
    const startY = e.clientY;
    let last = { w: item.w, h: item.h };

    const onMove = (ev: PointerEvent) => {
      const dCols = axis === 's' ? 0 : Math.round((ev.clientX - startX) / colStep);
      const dRows = axis === 'e' ? 0 : Math.round((ev.clientY - startY) / rowStep);
      const next = resolveLayoutChange(
        layout.items,
        item,
        { x: item.x, y: item.y, w: item.w + dCols, h: item.h + dRows },
        layout.gridCols
      );
      if (next) {
        last = { w: next.w, h: next.h };
        setResizePreview({ w: next.w, h: next.h });
        store.setActiveGesture({
          x: item.x,
          y: item.y,
          w: next.w,
          h: next.h,
          elementId: item.elementId,
        });
      }
    };

    const onUp = () => {
      window.removeEventListener('pointermove', onMove);
      window.removeEventListener('pointerup', onUp);
      setResizePreview(null);
      useEditorStore.getState().setActiveGesture(null);
      if (last.w !== item.w || last.h !== item.h) {
        useEditorStore.getState().updateLayoutItem(item.elementId, { w: last.w, h: last.h });
      }
    };

    window.addEventListener('pointermove', onMove);
    window.addEventListener('pointerup', onUp);
  }

  const setRefs = (node: HTMLDivElement | null) => {
    cardRef.current = node;
    setNodeRef(node);
  };

  return (
    <div
      ref={setRefs}
      // Stable anchor for the browser acceptance check: via the label the tile could not be
      // grasped unambiguously — the same text is also in the building-blocks palette, and a
      // mis-grab there creates a new element instead of selecting the intended one.
      data-element-id={element.id}
      style={{
        gridColumn: resizePreview ? `${item.x + 1} / span ${w}` : gridColumnOf(item),
        gridRow: `${item.y + 1} / span ${h}`,
        transform: CSS.Translate.toString(transform),
        opacity: isDragging ? 0.3 : 1,
        zIndex: selected || resizePreview ? 20 : 10,
      }}
      onClick={(e) => {
        e.stopPropagation();
        onSelect();
      }}
      className={[
        'group relative rounded-lg border-2 bg-white dark:bg-gray-800 overflow-hidden cursor-pointer transition-colors',
        selected
          ? 'border-blue-500 shadow-md'
          : 'border-gray-200 dark:border-gray-700 hover:border-gray-400',
      ].join(' ')}
    >
      {/* Drag handle */}
      <div
        {...listeners}
        {...attributes}
        className={[
          'absolute top-0 left-0 right-0 h-6 flex items-center px-2 bg-gray-50 dark:bg-gray-900 border-b border-gray-100 dark:border-gray-700 cursor-move transition-opacity',
          // A stage needs its header: without it you would see tabs, but not whose.
          container ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
        ].join(' ')}
      >
        <span className="text-xs text-gray-400 dark:text-gray-500 font-medium">{label}</span>
        {element.ref_name && (
          <span className="ml-1 text-xs text-gray-300 dark:text-gray-600">
            ({element.ref_name})
          </span>
        )}
      </div>

      {/* Content: container as a stage with its children (ADR 0363), otherwise icon + type */}
      {container ? (
        <ContainerBuehne container={element} />
      ) : (
        <div className="h-full flex items-center justify-center pt-6">
          <div className="text-center">
            <div className="text-2xl mb-1">{elementIcon(element.element_type)}</div>
            <div className="text-xs font-medium text-gray-500 dark:text-gray-400">{label}</div>
          </div>
        </div>
      )}

      {/* Fill marker: stays as long as the intent holds, not only on hover. */}
      {(fillsX || fillsY) && !resizePreview && (
        <div className="absolute bottom-1 left-1 z-30 flex gap-1">
          {fillsX && (
            <span className="flex items-center gap-0.5 rounded bg-blue-600/90 px-1.5 py-0.5 text-[10px] text-white">
              <ArrowRightToLine className="h-3 w-3" aria-hidden="true" />
              {t('editor.canvas.fillsX')}
            </span>
          )}
          {fillsY && (
            <span className="flex items-center gap-0.5 rounded bg-blue-600/90 px-1.5 py-0.5 text-[10px] text-white">
              <ArrowDownToLine className="h-3 w-3" aria-hidden="true" />
              {t('editor.canvas.fillsY')}
            </span>
          )}
        </div>
      )}
      {fillsY && (
        <div
          className="pointer-events-none absolute inset-x-2 bottom-0 border-b-2 border-dashed border-blue-400/70"
          aria-hidden="true"
        />
      )}

      {/* Fill switch: visible on hover and on the selected card. */}
      <div
        className={[
          'absolute top-1 right-7 z-30 flex gap-0.5 transition-opacity',
          selected ? 'opacity-100' : 'opacity-0 group-hover:opacity-100',
        ].join(' ')}
      >
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleFillX();
          }}
          disabled={!fillsX && toEdgeBlocked}
          aria-pressed={fillsX}
          title={
            !fillsX && toEdgeBlocked ? t('editor.geometry.toEdgeBlocked') : t('editor.canvas.fillX')
          }
          aria-label={t('editor.canvas.fillX')}
          className={[
            'flex h-5 w-5 items-center justify-center rounded text-xs transition-colors disabled:cursor-not-allowed disabled:opacity-40',
            fillsX
              ? 'bg-blue-600 text-white'
              : 'bg-surface-muted text-content-muted hover:bg-blue-100 dark:hover:bg-blue-900',
          ].join(' ')}
        >
          <ArrowRightToLine className="h-3 w-3" aria-hidden="true" />
        </button>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            toggleFillY();
          }}
          aria-pressed={fillsY}
          title={t('editor.canvas.fillY')}
          aria-label={t('editor.canvas.fillY')}
          className={[
            'flex h-5 w-5 items-center justify-center rounded text-xs transition-colors',
            fillsY
              ? 'bg-blue-600 text-white'
              : 'bg-surface-muted text-content-muted hover:bg-blue-100 dark:hover:bg-blue-900',
          ].join(' ')}
        >
          <ArrowDownToLine className="h-3 w-3" aria-hidden="true" />
        </button>
      </div>

      {/* Size badge during resize */}
      {resizePreview && (
        <div className="absolute bottom-1 left-1 px-1.5 py-0.5 rounded bg-blue-600 text-white text-[10px] font-mono z-30">
          {w} × {h}
        </div>
      )}

      {/* Remove button */}
      <button
        onClick={(e) => {
          e.stopPropagation();
          onRemove();
        }}
        className="absolute top-1 right-1 w-5 h-5 rounded bg-red-500 text-white text-xs flex items-center justify-center opacity-0 group-hover:opacity-100 transition-opacity hover:bg-red-600 z-30"
        title={t('editor.removeElement')}
      >
        ×
      </button>

      {/* Resize handles — visible on hover/selection */}
      <div
        onPointerDown={(e) => startResize(e, 'e')}
        onDoubleClick={(e) => {
          e.stopPropagation();
          toggleFillX();
        }}
        title={`${t('editor.resizeWidth')} · ${t('editor.canvas.fillX')}`}
        className="absolute top-1/2 right-0 -translate-y-1/2 w-2 h-8 -mr-px cursor-ew-resize opacity-0 group-hover:opacity-100 transition-opacity z-20"
      >
        <div className="w-1 h-full mx-auto rounded-full bg-blue-400/70" />
      </div>
      <div
        onPointerDown={(e) => startResize(e, 's')}
        onDoubleClick={(e) => {
          e.stopPropagation();
          toggleFillY();
        }}
        title={`${t('editor.resizeHeight')} · ${t('editor.canvas.fillY')}`}
        className="absolute bottom-0 left-1/2 -translate-x-1/2 h-2 w-8 -mb-px cursor-ns-resize opacity-0 group-hover:opacity-100 transition-opacity z-20"
      >
        <div className="h-1 w-full my-auto rounded-full bg-blue-400/70" />
      </div>
      <div
        onPointerDown={(e) => startResize(e, 'se')}
        title={t('editor.resizeBoth')}
        className="absolute bottom-0 right-0 w-4 h-4 cursor-nwse-resize opacity-0 group-hover:opacity-100 transition-opacity z-20 flex items-end justify-end p-0.5"
      >
        <div className="w-2.5 h-2.5 border-r-2 border-b-2 border-blue-500 rounded-br-sm" />
      </div>
    </div>
  );
}

// ── Alignment guides ───────────────────────────────────────────────────────────

/**
 * Snap guides for the in-progress gesture. Rendered as grid items in the same
 * grid as the canvas, so column/row edges line up exactly without measuring
 * pixels: a vertical guide draws the left border of its column (or the right
 * border at the grid's far edge), a horizontal guide the top border of its row.
 */
function AlignmentGuides({ gridCols, gridRows }: { gridCols: number; gridRows: number }) {
  const gesture = useEditorStore((s) => s.activeGesture);
  const items = useEditorStore((s) => (s.layouts[s.activeBreakpoint] ?? s.layouts.default).items);
  if (!gesture) return null;

  const { vertical, horizontal } = computeAlignmentGuides(items, gesture, gesture.elementId);

  return (
    <>
      {vertical.map((gx) => {
        const atEnd = gx >= gridCols;
        const col = atEnd ? gridCols : gx + 1;
        return (
          <div
            key={`v-${gx}`}
            style={{ gridColumn: `${col} / span 1`, gridRow: `1 / span ${gridRows}` }}
            className={[
              'pointer-events-none z-30',
              atEnd ? 'border-r-2 -mr-px' : 'border-l-2 -ml-px',
              'border-pink-500',
            ].join(' ')}
          />
        );
      })}
      {horizontal.map((gy) => {
        const atEnd = gy >= gridRows;
        const rowLine = atEnd ? gridRows : gy + 1;
        return (
          <div
            key={`h-${gy}`}
            style={{ gridColumn: '1 / -1', gridRow: `${rowLine} / span 1` }}
            className={[
              'pointer-events-none z-30',
              atEnd ? 'border-b-2 -mb-px' : 'border-t-2 -mt-px',
              'border-pink-500',
            ].join(' ')}
          />
        );
      })}
    </>
  );
}

// ── Main canvas ───────────────────────────────────────────────────────────────

export function EditorCanvas() {
  const { getLayout, elements, removeElement, selectElement, selectedElementId } = useEditorStore();
  const layout = getLayout();
  // Container children sit in their stage, not in the grid — even if a legacy page still carries a
  // layout entry for them (the runtime filters them the same way, `splitOverlayRows`).
  const kinder = alleKinder(elements);

  const gridRows = Math.max(...layout.items.map((i) => i.y + i.h), 0) + 4;

  return (
    <div
      onClick={() => selectElement(null)}
      style={{
        display: 'grid',
        gridTemplateColumns: `repeat(${layout.gridCols}, minmax(0, 1fr))`,
        gridAutoRows: `${layout.rowHeight}px`,
        gap: `${layout.gap}px`,
        minHeight: `${gridRows * (layout.rowHeight + layout.gap)}px`,
        position: 'relative',
      }}
      className="bg-white dark:bg-gray-800 rounded-xl border border-gray-200 dark:border-gray-700 shadow-sm p-2"
    >
      {/* Background grid cells (droppable) */}
      {Array.from({ length: gridRows }).map((_, y) =>
        Array.from({ length: layout.gridCols }).map((_, x) => (
          <DroppableCell key={`${x}-${y}`} x={x} y={y} />
        ))
      )}

      {/* Elements */}
      {layout.items.map((item) => {
        const el = elements.find((e) => e.id === item.elementId);
        if (!el || kinder.has(el.id)) return null;
        return (
          <ElementCard
            key={item.elementId}
            item={item}
            element={el}
            selected={selectedElementId === item.elementId}
            onSelect={() => selectElement(item.elementId)}
            onRemove={() => removeElement(item.elementId)}
          />
        );
      })}

      {/* Snap/alignment guides for the active drag or resize */}
      <AlignmentGuides gridCols={layout.gridCols} gridRows={gridRows} />
    </div>
  );
}

import { useDraggable, useDroppable } from '@dnd-kit/core';
import { useTranslation } from 'react-i18next';
import { elementIcon } from '../elements/element-icons.js';
import { elementLabel } from '../elements/element-label.js';
import { useEditorStore, type EditorElement } from './editor-store.js';
import { faecher, fachForm, kachelBeschriftung, type KindOrt } from './container-bearbeiten.js';
import { slotSpanKurz } from './slot-span.js';

/**
 * A container on the canvas as a stage (ADR 0363): slot bar (tabs/steps), below it the
 * children of the active slot as tiles — selectable, draggable, with an insertion marker.
 *
 * Before, there was an empty box with the word "Reiter" (tab), and the children were not
 * visible in the editor. The tiles are deliberately not a real preview (E8): that would need data sources and
 * page context; the real rendering remains the preview.
 *
 * Drop targets carry `{ ziel: KindOrt }` — `EditorDndContext` recognizes them by that and prefers them
 * over the grid cells beneath. A slot header is the target "to the end of this slot". Opening the tab
 * on hover was rejected (spike V3): the switch detaches the dragged tile, and
 * the drop landed at a position of the previously shown tab.
 */

export interface BuehnenZiel {
  ziel: KindOrt;
}

export function ContainerBuehne({ container }: { container: EditorElement }) {
  const { t } = useTranslation();
  const elements = useEditorStore((s) => s.elements);
  const gemerkt = useEditorStore((s) => s.aktivesFach[container.id] ?? 0);
  const liste = faecher(container);
  const form = fachForm(container.element_type);
  const aktiv = Math.min(gemerkt, Math.max(0, liste.length - 1));
  const fach = liste[aktiv];
  const nachId = new Map(elements.map((e) => [e.id, e]));

  return (
    <div
      className="flex h-full flex-col pt-6"
      data-testid={`buehne-${container.ref_name ?? container.id}`}
    >
      {form === 'liste' && (
        <div className="flex shrink-0 gap-0.5 overflow-x-auto border-b border-edge px-2">
          {liste.length === 0 && (
            <span className="py-1 text-[11px] text-content-muted">
              {t('editor.container.noSlots')}
            </span>
          )}
          {liste.map((f, i) => (
            <FachKopf
              key={i}
              containerId={container.id}
              fach={i}
              label={
                container.element_type === 'wizard'
                  ? `${i + 1}. ${f.label ?? ''}`
                  : f.label || t('editor.container.slotN', { n: i + 1 })
              }
              anzahl={f.children.length}
              aktiv={i === aktiv}
            />
          ))}
        </div>
      )}
      {fach && (
        <div className="min-h-0 flex-1 space-y-0.5 overflow-auto p-1.5">
          {fach.children.map((kindId, pos) => (
            <Kachel
              key={kindId}
              kindId={kindId}
              kind={nachId.get(kindId)}
              ziel={{ containerId: container.id, fach: aktiv, index: pos }}
            />
          ))}
          <EndZone ziel={{ containerId: container.id, fach: aktiv, index: fach.children.length }} />
        </div>
      )}
    </div>
  );
}

function FachKopf({
  containerId,
  fach,
  label,
  anzahl,
  aktiv,
}: {
  containerId: number;
  fach: number;
  label: string;
  anzahl: number;
  aktiv: boolean;
}) {
  const { setNodeRef, isOver } = useDroppable({
    id: `fachkopf-${containerId}-${fach}`,
    data: { ziel: { containerId, fach, index: anzahl } } satisfies BuehnenZiel,
  });
  return (
    <button
      ref={setNodeRef}
      type="button"
      onClick={(e) => {
        e.stopPropagation();
        useEditorStore.getState().setAktivesFach(containerId, fach);
      }}
      className={[
        '-mb-px shrink-0 border-b-2 px-2 py-1 text-xs font-medium transition-colors',
        aktiv
          ? 'border-blue-500 text-blue-600 dark:text-blue-400'
          : 'border-transparent text-content-muted hover:text-content',
        isOver ? 'bg-blue-50 dark:bg-blue-950/40' : '',
      ].join(' ')}
    >
      {label}
      <span className="ml-1 text-[10px] text-content-muted">{anzahl}</span>
    </button>
  );
}

function Kachel({
  kindId,
  kind,
  ziel,
}: {
  kindId: number;
  kind: EditorElement | undefined;
  ziel: KindOrt;
}) {
  const { t } = useTranslation();
  const ausgewaehlt = useEditorStore((s) => s.selectedElementId === kindId);
  const drag = useDraggable({ id: `kachel-${kindId}`, data: { type: 'kind', elementId: kindId } });
  // The tile is also an insertion marker "before": dragging onto it drops before it.
  const drop = useDroppable({ id: `vor-${kindId}`, data: { ziel } satisfies BuehnenZiel });

  if (!kind) {
    return (
      <div className="rounded border border-dashed border-amber-400 px-2 py-1 text-[11px] text-amber-600 dark:text-amber-400">
        {t('editor.container.missingChild', { id: kindId })}
      </div>
    );
  }
  const beschriftung = kachelBeschriftung(kind);
  const breite = slotSpanKurz(kind.config);
  return (
    <div ref={drop.setNodeRef} className="relative">
      {drop.isOver && !drag.isDragging && (
        <div
          className="absolute -top-0.5 left-0 right-0 h-0.5 rounded bg-blue-500"
          aria-hidden="true"
        />
      )}
      <div
        ref={drag.setNodeRef}
        {...drag.listeners}
        {...drag.attributes}
        data-testid={`buehne-kachel-${kind.ref_name ?? kindId}`}
        data-element-id={kindId}
        onClick={(e) => {
          e.stopPropagation();
          useEditorStore.getState().selectElement(kindId);
        }}
        className={[
          'group/kachel flex cursor-grab items-center gap-1.5 rounded border bg-surface px-2 py-1 text-xs',
          drag.isDragging ? 'opacity-30' : '',
          ausgewaehlt
            ? 'border-blue-500 shadow-sm'
            : 'border-edge hover:border-gray-400 dark:hover:border-gray-500',
        ].join(' ')}
      >
        <span className="text-sm leading-none" aria-hidden="true">
          {elementIcon(kind.element_type)}
        </span>
        <span className="min-w-0 flex-1 truncate text-content">
          {beschriftung ?? elementLabel(t, kind.element_type)}
        </span>
        {breite && (
          <span
            className="shrink-0 rounded bg-surface-muted px-1 text-[10px] text-content-muted"
            title={t('editor.slotSpan.title')}
          >
            {breite}
          </span>
        )}
        {kind.ref_name && (
          <span className="shrink-0 truncate font-mono text-[10px] text-content-muted">
            {kind.ref_name}
          </span>
        )}
        <button
          type="button"
          onPointerDown={(e) => e.stopPropagation()}
          onClick={(e) => {
            e.stopPropagation();
            useEditorStore.getState().removeElement(kindId);
          }}
          className="flex h-4 w-4 items-center justify-center rounded bg-red-500 text-[10px] text-white opacity-0 transition-opacity hover:bg-red-600 group-hover/kachel:opacity-100"
          title={t('editor.removeElement')}
          aria-label={t('editor.removeElement')}
        >
          ×
        </button>
      </div>
    </div>
  );
}

function EndZone({ ziel }: { ziel: KindOrt }) {
  const { t } = useTranslation();
  const { setNodeRef, isOver } = useDroppable({
    id: `ende-${ziel.containerId}-${ziel.fach}`,
    data: { ziel } satisfies BuehnenZiel,
  });
  return (
    <div
      ref={setNodeRef}
      className={[
        'rounded border border-dashed px-2 py-1.5 text-center text-[11px] transition-colors',
        isOver
          ? 'border-blue-400 bg-blue-50 text-blue-600 dark:bg-blue-950/40'
          : 'border-edge text-content-muted',
      ].join(' ')}
    >
      ＋ {t('editor.container.dropHere')}
    </div>
  );
}

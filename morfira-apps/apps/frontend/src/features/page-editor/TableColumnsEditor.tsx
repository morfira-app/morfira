import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import {
  DndContext,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  arrayMove,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { CSS } from '@dnd-kit/utilities';
import ColumnDetail from './table-config/ColumnDetail.js';
import FormateAusDatenmodell from './table-config/FormateAusDatenmodell.js';
import {
  mergeDataSourceColumns,
  type ColumnDraft,
  type ColumnKey,
} from './table-config/column-draft.js';
import { useColumnFocusStore } from './table-config/column-focus-store.js';
import { patchDraft } from './table-config/patch-draft.js';
import { useDataSourceFields } from './table-config/use-data-source-fields.js';
import { useEditorStore } from './editor-store.js';
import { scrollToStart } from '../../lib/scroll-to-start.js';
import { apiErrorLine } from '../../lib/api-error-text.js';
import { useDndAccessibility } from '../shared/dnd-accessibility.js';

/**
 * Structured editor for the `table` element's `columns` config (T3) — rendered by
 * ConfigForm for the generic `table-columns` schema field type, so it stays
 * schema-driven (no element special-case in the editor shell). Columns can be
 * created from the element's data source ("Spalten lesen", read columns), reordered and
 * configured (the form per column: `table-config/ColumnDetail.tsx`).
 *
 * Field names are **chosen, not typed** (`ColumnFieldSelect`) — a typo used to show up
 * only in the running page, as an empty column without any message. The field list comes from the
 * element's data source: the data model of the table or the SQL query.
 *
 * The **order** is the column order of the running table. It is dragged (dnd-kit, like
 * the page list in `PageManagerBar`) — by the handle, not by the row: the row opens the
 * form, and an element that does two things on the same gesture regularly does the wrong one.
 * The arrow keys remain alongside; they are the way without a mouse and the calmer one for a step by one
 * position.
 */
interface Props {
  value: unknown;
  onChange: (val: unknown) => void;
}

/** Feedback of the read button — a button that silently does nothing is a bug. */
interface ImportNote {
  kind: 'error' | 'info';
  text: string;
}

/**
 * Draggable identifier of a column. It comes from the position, not from the field name: a new
 * column has none yet, and two columns may show the same field (once raw, once
 * formatted). During a drag the list does not change, afterwards it re-renders — the
 * position identifier therefore stays stable across the drag.
 */
const dragId = (index: number) => `col-${index}`;

export default function TableColumnsEditor({ value, onChange }: Props) {
  const { t } = useTranslation();
  const dndAccessibility = useDndAccessibility();
  const [expanded, setExpanded] = useState<number | null>(null);
  const [importing, setImporting] = useState(false);
  const [note, setNote] = useState<ImportNote | null>(null);

  // The fields of the data source are only loaded once a column is open — for an
  // SQL source every lookup costs a query, and the query editor sits in the same panel.
  const {
    fields,
    isLoading: fieldsLoading,
    available,
    kind,
    load,
  } = useDataSourceFields(expanded !== null);

  const columns: ColumnDraft[] = Array.isArray(value) ? (value as ColumnDraft[]) : [];

  const update = (next: ColumnDraft[]) => onChange(next);

  // Jump from a finding of the creation check (ADR 0258): expand the column, scroll to it, focus.
  // The request is only acknowledged once the column is there — "Beim Anlegen erfassen" (capture on creation) possibly
  // creates it in the same step, and the new column list only arrives with the next render.
  const listRef = useRef<HTMLDivElement>(null);
  const selectedElementId = useEditorStore((s) => s.selectedElementId);
  const focusRequest = useColumnFocusStore((s) => s.request);
  const clearFocus = useColumnFocusStore((s) => s.clear);
  useEffect(() => {
    if (!focusRequest || focusRequest.elementId !== selectedElementId) return;
    const list: ColumnDraft[] = Array.isArray(value) ? (value as ColumnDraft[]) : [];
    const index = list.findIndex((c) => c.field === focusRequest.field);
    if (index < 0) return;
    const target = focusRequest.target;
    clearFocus();
    openColumn(index);
    if (target === 'defaultValue') {
      requestAnimationFrame(() => {
        listRef.current
          ?.querySelector<HTMLElement>(`[data-column-index="${index}"] [data-focus="defaultValue"]`)
          ?.focus({ preventScroll: true });
      });
    }
    // `openColumn` is a stable intent (only sets ref + state), not a dependency carrier.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [focusRequest, selectedElementId, value, clearFocus]);

  /**
   * A selected column then sits **with its start at the top** in the properties panel.
   *
   * Before, nothing scrolled on selection: the previously open column folded shut, its form (several
   * hundred pixels) vanished, and at the same scroll position the selected column along with
   * its form slid out of view — what was visible were other columns or the next group. Scrolling happens
   * after the commit, i.e. once the folding is already in the layout, and only on explicit
   * request (click, finding jump), not on every render. The field list loaded later
   * grows only **below** the column's head and no longer shifts it.
   */
  const scrollTo = useRef<number | null>(null);
  const openColumn = (index: number | null) => {
    scrollTo.current = index;
    setExpanded(index);
  };
  useLayoutEffect(() => {
    if (expanded === null || scrollTo.current !== expanded) return;
    scrollTo.current = null;
    const card = listRef.current?.querySelector<HTMLElement>(`[data-column-index="${expanded}"]`);
    if (card) scrollToStart(card);
  }, [expanded]);

  // `remove` deletes keys before `patch` applies (see `patchDraft`).
  const patchColumn = (index: number, patch: Partial<ColumnDraft>, remove: ColumnKey[] = []) => {
    update(
      columns.map((c, i) => {
        if (i !== index) return c;
        return prune(patchDraft(c, patch, remove));
      })
    );
  };

  const move = (index: number, dir: -1 | 1) => {
    const target = index + dir;
    if (target < 0 || target >= columns.length) return;
    update(arrayMove(columns, index, target));
    setExpanded(null);
  };

  const remove = (index: number) => {
    update(columns.filter((_, i) => i !== index));
    setExpanded(null);
  };

  const addColumn = () => {
    update([...columns, { field: '', title: '' }]);
    openColumn(columns.length);
  };

  /**
   * "Spalten lesen" (read columns): adds the fields of the data source as columns and existing columns with the
   * edit defaults of the data model (`mergeDataSourceColumns`, ADR 0200).
   *
   * What is set stays — whoever renamed a column, formatted it or made it editable should not
   * lose that through a second click; only what is missing is added.
   */
  /**
   * Fields of an operation to choose from (acceptance A-M7): an operation often names many fields
   * (Jira issue 20+), and all of them as columns would rarely be meant — the builder ticks them.
   */
  const [auswahl, setAuswahl] = useState<{ felder: string[]; gewaehlt: Set<string> } | null>(null);

  const importFromDataSource = async (nur?: Set<string>) => {
    if (kind === 'operation' && nur === undefined) {
      const liste = await load();
      setAuswahl({ felder: liste.map((f) => f.name), gewaehlt: new Set() });
      return;
    }
    setAuswahl(null);
    setImporting(true);
    setNote(null);
    try {
      const alle = await load();
      const list = nur ? alle.filter((f) => nur.has(f.name)) : alle;
      const { columns: merged, added, completed } = mergeDataSourceColumns(columns, list);
      if (added > 0 || completed > 0) {
        update(merged);
        setNote({
          kind: 'info',
          text: [
            ...(added > 0 ? [t('columnsEditor.importAdded', { count: added })] : []),
            ...(completed > 0 ? [t('columnsEditor.importCompleted', { count: completed })] : []),
          ].join(' '),
        });
      } else {
        setNote({
          kind: 'info',
          text: t(list.length === 0 ? 'columnsEditor.importNoFields' : 'columnsEditor.importNoNew'),
        });
      }
    } catch (err) {
      setNote({ kind: 'error', text: apiErrorLine(err, t) });
    } finally {
      setImporting(false);
    }
  };

  // Only from a few pixels of movement does it count as a drag — otherwise a click on the
  // handle would already move the column (the same threshold as in the page list).
  const sensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 5 } }));

  const handleDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return;
    const from = columns.findIndex((_, i) => dragId(i) === active.id);
    const to = columns.findIndex((_, i) => dragId(i) === over.id);
    if (from < 0 || to < 0) return;
    update(arrayMove(columns, from, to));
  };

  return (
    <div className="space-y-1.5" ref={listRef}>
      <DndContext
        sensors={sensors}
        accessibility={dndAccessibility}
        collisionDetection={closestCenter}
        // An expanded form would fill half the screen as a dragged card —
        // and the index it hangs on would mean a different column after the drag.
        onDragStart={() => setExpanded(null)}
        onDragEnd={handleDragEnd}
      >
        <SortableContext
          items={columns.map((_, i) => dragId(i))}
          strategy={verticalListSortingStrategy}
        >
          {columns.map((col, i) => (
            <SortableColumn
              key={i}
              index={i}
              column={col}
              isLast={i === columns.length - 1}
              isExpanded={expanded === i}
              onToggle={() => openColumn(expanded === i ? null : i)}
              onMove={(dir) => move(i, dir)}
              onRemove={() => remove(i)}
            >
              {expanded === i && (
                <ColumnDetail
                  column={col}
                  fields={fields}
                  fieldsLoading={fieldsLoading}
                  onPatch={(patch, removeKeys) => patchColumn(i, patch, removeKeys)}
                />
              )}
            </SortableColumn>
          ))}
        </SortableContext>
      </DndContext>

      <div className="flex flex-wrap gap-1.5">
        <button
          type="button"
          onClick={addColumn}
          className="text-xs text-blue-600 dark:text-blue-400 hover:text-blue-700 dark:hover:text-blue-300 border border-blue-200 dark:border-blue-900 rounded px-2 py-1 transition-colors"
        >
          {t('columnsEditor.addColumn')}
        </button>
        {available && (
          <button
            type="button"
            onClick={() => void importFromDataSource()}
            disabled={importing}
            className="text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 border border-gray-200 dark:border-gray-700 rounded px-2 py-1 transition-colors disabled:opacity-50"
          >
            {importing
              ? t('common.loading')
              : kind === 'record'
                ? t('columnsEditor.importFromTable')
                : kind === 'operation'
                  ? t('columnsEditor.importFromOperation')
                  : t('columnsEditor.importFromQuery')}
          </button>
        )}
        <FormateAusDatenmodell columns={columns} onApply={update} />
      </div>
      {auswahl && (
        <div
          className="rounded border border-gray-200 dark:border-gray-700 p-2 space-y-1"
          data-testid="spalten-auswahl"
        >
          <p className="text-[11px] text-gray-500 dark:text-gray-400">
            {t('columnsEditor.operationChoose')}
          </p>
          <div className="max-h-40 overflow-auto space-y-0.5">
            {auswahl.felder.map((f) => (
              <label
                key={f}
                className="flex items-center gap-1.5 text-xs text-gray-700 dark:text-gray-200"
              >
                <input
                  type="checkbox"
                  checked={auswahl.gewaehlt.has(f)}
                  onChange={(e) => {
                    const n = new Set(auswahl.gewaehlt);
                    if (e.target.checked) n.add(f);
                    else n.delete(f);
                    setAuswahl({ ...auswahl, gewaehlt: n });
                  }}
                />
                <span className="font-mono">{f}</span>
              </label>
            ))}
          </div>
          <div className="flex gap-1.5">
            <button
              type="button"
              onClick={() => void importFromDataSource(auswahl.gewaehlt)}
              disabled={auswahl.gewaehlt.size === 0}
              className="text-xs text-blue-600 dark:text-blue-400 border border-blue-200 dark:border-blue-900 rounded px-2 py-1 disabled:opacity-50"
            >
              {t('columnsEditor.operationTake', { count: auswahl.gewaehlt.size })}
            </button>
            <button
              type="button"
              onClick={() => setAuswahl(null)}
              className="text-xs text-gray-500 dark:text-gray-400 rounded px-2 py-1"
            >
              {t('common.cancel')}
            </button>
          </div>
        </div>
      )}
      {note && (
        <p
          className={
            note.kind === 'error'
              ? 'text-[11px] text-red-600 dark:text-red-400'
              : 'text-[11px] text-gray-500 dark:text-gray-400'
          }
        >
          {note.text}
        </p>
      )}
    </div>
  );
}

/** A column card: header row with handle, title, badges and buttons — below it the form. */
function SortableColumn({
  index,
  column,
  isLast,
  isExpanded,
  onToggle,
  onMove,
  onRemove,
  children,
}: {
  index: number;
  column: ColumnDraft;
  isLast: boolean;
  isExpanded: boolean;
  onToggle: () => void;
  onMove: (dir: -1 | 1) => void;
  onRemove: () => void;
  children: React.ReactNode;
}) {
  const { t } = useTranslation();
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: dragId(index),
  });

  return (
    <div
      ref={setNodeRef}
      data-column-index={index}
      style={{ transform: CSS.Transform.toString(transform), transition }}
      className={[
        'border rounded bg-white dark:bg-gray-800',
        isDragging
          ? 'border-blue-400 dark:border-blue-500 opacity-60'
          : 'border-gray-200 dark:border-gray-700',
      ].join(' ')}
    >
      <div className="flex items-center gap-1 px-2 py-1">
        <button
          type="button"
          {...attributes}
          {...listeners}
          className="shrink-0 px-0.5 text-gray-300 dark:text-gray-600 hover:text-gray-500 dark:hover:text-gray-400 cursor-grab active:cursor-grabbing"
          title={t('columnsEditor.dragHandle')}
          aria-label={t('columnsEditor.dragHandle')}
          tabIndex={-1}
        >
          ⠿
        </button>
        <button
          type="button"
          onClick={onToggle}
          className="flex-1 text-left text-xs text-gray-700 dark:text-gray-200 truncate"
          aria-expanded={isExpanded}
        >
          <span className="font-medium">{column.field || t('columnsEditor.newColumn')}</span>
          {column.title && column.title !== column.field && (
            <span className="text-gray-400 dark:text-gray-500"> — {column.title}</span>
          )}
        </button>
        {column.edit?.editable && (
          <span className="px-1 rounded bg-blue-50 dark:bg-blue-900/40 text-[10px] text-blue-600 dark:text-blue-300">
            {column.edit.scope === 'preset'
              ? t('columnsEditor.presetBadge')
              : t('columnsEditor.editableBadge')}
          </span>
        )}
        {column.formatter?.type && (
          <span className="px-1 rounded bg-gray-100 dark:bg-gray-700 text-[10px] text-gray-500 dark:text-gray-400">
            {column.formatter.type}
          </span>
        )}
        <button
          type="button"
          onClick={() => onMove(-1)}
          disabled={index === 0}
          className="px-1 text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-30"
          aria-label={t('columnsEditor.moveUp')}
        >
          ↑
        </button>
        <button
          type="button"
          onClick={() => onMove(1)}
          disabled={isLast}
          className="px-1 text-gray-400 dark:text-gray-500 hover:text-gray-700 dark:hover:text-gray-200 disabled:opacity-30"
          aria-label={t('columnsEditor.moveDown')}
        >
          ↓
        </button>
        <button
          type="button"
          onClick={onRemove}
          className="px-1 text-gray-400 dark:text-gray-500 hover:text-red-600 dark:hover:text-red-400"
          aria-label={t('common.delete')}
        >
          ✕
        </button>
      </div>

      {children}
    </div>
  );
}

/** Drops empty-ish sub-objects so the stored JSON stays minimal. */
function prune(col: ColumnDraft): ColumnDraft {
  const next = { ...col };
  if (next.filter && !next.filter.type) delete next.filter;
  if (next.formatter && !next.formatter.type) delete next.formatter;
  if (next.computed && !next.computed.op) delete next.computed;
  if (next.footer === '') delete next.footer;
  if (next.align === undefined) delete next.align;
  return next;
}

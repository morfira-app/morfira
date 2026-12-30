import { useMemo, useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import {
  getCoreRowModel,
  getFilteredRowModel,
  useReactTable,
  type ColumnDef,
  type ColumnFiltersState,
  type FilterFn,
} from '@tanstack/react-table';
import {
  HeaderFilter,
  toFilterOption,
  type DataTableColumn,
  type DataTableColumnFilter,
  type DataTableFilterOption,
} from './DataTable.js';
import { useAkzent } from '../akzent.js';
import { FILTER_FNS } from './table-filters.js';

type Row = Record<string, unknown>;

/**
 * Which columns belong where (ADR 0392). Without a setting the first column is the title and every
 * further one a field — a table that is switched to cards immediately shows something sensible.
 */
export interface CardSlots {
  title: string | undefined;
  badges: string[];
  fields: string[];
}

export function cardSlots(
  columnIds: readonly string[],
  opts: { cardTitle?: string; cardBadges?: string[]; cardFields?: string[] }
): CardSlots {
  const vorhanden = new Set(columnIds);
  const title = opts.cardTitle && vorhanden.has(opts.cardTitle) ? opts.cardTitle : columnIds[0];
  const badges = (opts.cardBadges ?? []).filter((f) => vorhanden.has(f) && f !== title);
  const fields =
    opts.cardFields && opts.cardFields.length > 0
      ? opts.cardFields.filter((f) => vorhanden.has(f) && f !== title)
      : columnIds.filter((f) => f !== title && !badges.includes(f));
  return { title, badges, fields };
}

/** Empty is what has nothing to show — a badge for it would be an empty pill. */
function istLeer(v: unknown): boolean {
  return v === null || v === undefined || v === '';
}

/** The first sort setting, as the table applies it: numbers as numbers, text by language. */
export function sortRows<T>(
  rows: readonly T[],
  accessor: ((row: T) => unknown) | undefined,
  desc: boolean,
  locale: string
): T[] {
  if (!accessor) return [...rows];
  return [...rows].sort((a, b) => {
    const va = accessor(a);
    const vb = accessor(b);
    // Empty values always come last — also descending, as in the table.
    if (istLeer(va) || istLeer(vb)) return istLeer(va) === istLeer(vb) ? 0 : istLeer(va) ? 1 : -1;
    const r =
      typeof va === 'number' && typeof vb === 'number'
        ? va - vb
        : String(va).localeCompare(String(vb), locale, { numeric: true });
    return desc ? -r : r;
  });
}

/** The filter of a column, as the table reads it: `filter` or the short form `filterable`. */
function filterOf(col: DataTableColumn<Row>): DataTableColumnFilter | undefined {
  if (col.accessor === undefined) return undefined;
  return col.filter ?? (col.filterable ? { type: 'text' } : undefined);
}

/** Value pool of a choice filter: fixed options or the values of the data — as in the table. */
export function filterValues(
  col: DataTableColumn<Row>,
  data: readonly Row[],
  locale: string
): DataTableFilterOption[] {
  const f = filterOf(col);
  if (!f || (f.type !== 'select' && f.type !== 'multiselect')) return [];
  if (f.options) return f.options.map(toFilterOption);
  return Array.from(new Set(data.map((row) => String(col.accessor!(row) ?? ''))))
    .filter((v) => v !== '')
    .sort((a, b) => a.localeCompare(b, locale))
    .map((v) => ({ value: v, label: v }));
}

/**
 * Filter field above the cards in finger size (44 px): the card view is the one for tablet and counter,
 * the 24 px high fields of the table header would be the next too-small target there.
 */
const CARD_FILTER_CLS =
  'w-full min-h-11 px-3 py-2 text-sm border border-edge rounded bg-[var(--surface)] focus:outline-none focus:ring-2';

interface CardListProps {
  data: Row[];
  /** The columns of the table — the card renders the same cells (format, editing, conditions). */
  columns: DataTableColumn<Row>[];
  slots: CardSlots;
  /** Columns whose cell is already a badge itself (format `badge`/`traffic`). */
  ownBadge: ReadonlySet<string>;
  getRowId?: (row: Row, index: number) => string;
  rowClassName?: (row: Row) => string;
  initialSorting?: { id: string; desc: boolean }[];
  /** How many cards appear at once; `undefined` = all. */
  step?: number;
  selectable: false | 'single' | 'multi';
  onRowClick?: (row: Row) => void;
  onSelectionChange?: (rows: Row[]) => void;
  emptyContent: ReactNode;
  toolbar?: ReactNode;
  toolbarStart?: ReactNode;
  footerStart?: ReactNode;
  footerEnd?: ReactNode;
  /**
   * The column filters of the table as a bar above the cards (ADR 0397). Off if the table
   * filters on the server — then `data` carries only one page, and a filter on top of it would lie.
   */
  filters?: boolean;
  initialColumnFilters?: Record<string, unknown>;
  onColumnFiltersChange?: (filters: Record<string, unknown>) => void;
}

/**
 * Rows as cards — for the counter, warehouse and building site (demo finding U16, ADR 0392).
 *
 * No data world of its own: the card gets the finished columns of the table and renders their
 * cells into three places (title, badges, fields) and the row actions as big buttons at the
 * foot. Conditions (`visibleIf`/`disabledIf`), follow-up questions, formats and row formatting thereby
 * work exactly as in the table.
 */
export default function CardList({
  data,
  columns,
  slots,
  ownBadge,
  getRowId,
  rowClassName,
  initialSorting,
  step,
  selectable,
  onRowClick,
  onSelectionChange,
  emptyContent,
  toolbar,
  toolbarStart,
  footerStart,
  footerEnd,
  filters = true,
  initialColumnFilters,
  onColumnFiltersChange,
}: CardListProps) {
  const { t, i18n } = useTranslation();
  const akzent = useAkzent();
  const byId = useMemo(() => new Map(columns.map((c) => [c.id, c])), [columns]);
  const actions = byId.get('__actions');
  const [shown, setShown] = useState(step);
  const [selected, setSelected] = useState<Set<string>>(() => new Set());

  // Filtering uses the same engine and the same predicates as in the table (TanStack +
  // `FILTER_FNS`) — an “ab 3 Tagen” (from 3 days) or “Status = offen” (status = open) hits the same rows in both views.
  const filterCols = useMemo(
    () => (filters ? columns.filter((c) => c.id !== '__actions' && filterOf(c)) : []),
    [columns, filters]
  );
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>(() =>
    Object.entries(initialColumnFilters ?? {}).map(([id, value]) => ({ id, value }))
  );
  const defs = useMemo<ColumnDef<Row>[]>(
    () =>
      filterCols.map((c) => {
        const type = filterOf(c)!.type;
        const fn = type !== 'text' ? FILTER_FNS[type] : undefined;
        return {
          id: c.id,
          accessorFn: c.accessor!,
          enableColumnFilter: true,
          ...(fn ? { filterFn: fn as FilterFn<Row> } : {}),
        };
      }),
    [filterCols]
  );
  const table = useReactTable({
    data,
    columns: defs,
    state: { columnFilters },
    onColumnFiltersChange: (updater) => {
      const next = typeof updater === 'function' ? updater(columnFilters) : updater;
      setColumnFilters(next);
      onColumnFiltersChange?.(Object.fromEntries(next.map((f) => [f.id, f.value])));
    },
    getCoreRowModel: getCoreRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
  });
  const filtered = table.getFilteredRowModel().rows;
  const passing = useMemo(() => filtered.map((r) => r.original), [filtered]);

  const sorted = useMemo(() => {
    const first = initialSorting?.[0];
    if (!first) return passing;
    return sortRows(passing, byId.get(first.id)?.accessor, first.desc, i18n.language);
  }, [passing, initialSorting, byId, i18n.language]);
  const idOf = (row: Row, i: number) => getRowId?.(row, i) ?? String(i);
  const visible = shown === undefined ? sorted : sorted.slice(0, shown);
  const clickable = selectable !== false || onRowClick !== undefined;

  const click = (row: Row, i: number) => {
    if (selectable !== false) {
      const id = idOf(row, i);
      const next = new Set(selectable === 'multi' ? selected : []);
      if (selected.has(id)) next.delete(id);
      else next.add(id);
      setSelected(next);
      onSelectionChange?.(sorted.filter((r, j) => next.has(idOf(r, j))));
    }
    onRowClick?.(row);
  };

  const cell = (id: string, row: Row, i: number) => {
    const col = byId.get(id);
    if (!col) return null;
    const cls =
      typeof col.cellClassName === 'function' ? col.cellClassName(row) : col.cellClassName;
    return <span className={cls || undefined}>{col.cell(row, i)}</span>;
  };

  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="table-cards">
      {(toolbar || toolbarStart) && (
        <div className="mb-1.5 flex shrink-0 items-center justify-between gap-2">
          <div className="flex flex-wrap items-center gap-1.5">{toolbarStart}</div>
          <div className="flex flex-wrap items-center justify-end gap-1.5">{toolbar}</div>
        </div>
      )}
      {filterCols.length > 0 && (
        <div className="@container mb-2 shrink-0">
          <div
            className="grid gap-2"
            style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 11rem), 1fr))' }}
            data-testid="table-card-filters"
          >
            {filterCols.map((c) => {
              const column = table.getColumn(c.id);
              if (!column) return null;
              const filter = filterOf(c)!;
              // From … to with dates needs two columns as soon as there are two (2 × 11rem + gap).
              const wide = filter.type === 'date' || filter.type === 'datetime';
              return (
                <label
                  key={c.id}
                  className={`flex min-w-0 flex-col gap-0.5 text-xs ${wide ? '@min-[22.5rem]:col-span-2' : ''}`.trimEnd()}
                >
                  <span className="text-gray-500 dark:text-gray-400">{c.header}</span>
                  <HeaderFilter
                    column={column}
                    filter={filter}
                    selectValues={filterValues(c, data, i18n.language)}
                    inputClassName={`${CARD_FILTER_CLS} ${akzent('fokusFilter')}`}
                    wrapRange
                  />
                </label>
              );
            })}
            {columnFilters.length > 0 && (
              <button
                type="button"
                onClick={() => table.resetColumnFilters()}
                className="min-h-11 self-end rounded border border-gray-200 px-3 text-sm text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-700"
              >
                {t('table.filterReset')}
              </button>
            )}
          </div>
        </div>
      )}
      <div className="min-h-0 flex-1 overflow-auto">
        {sorted.length === 0 ? (
          data.length > 0 ? (
            <p className="py-6 text-center text-sm text-gray-500 dark:text-gray-400">
              {t('table.cardsNoMatch')}
            </p>
          ) : (
            emptyContent
          )
        ) : (
          <ul
            className="grid gap-3 p-0.5"
            style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(min(100%, 16rem), 1fr))' }}
          >
            {visible.map((row, i) => {
              const id = idOf(row, i);
              const isSelected = selected.has(id);
              // A row formatting with a background (red = overdue) colors the whole card;
              // the white base would get in its way, depending on which class the CSS names later.
              const rowCls = rowClassName?.(row) ?? '';
              const grund = /(^|\s)bg-/.test(rowCls) ? '' : 'bg-white dark:bg-gray-800';
              // A badge without a value (not due, no status) is dropped instead of standing as an empty pill
              // — live finding on the defects list (column “lage”).
              const plaketten = slots.badges.filter((b) => !istLeer(byId.get(b)?.accessor?.(row)));
              return (
                <li
                  key={id}
                  data-testid="table-card"
                  {...(clickable
                    ? {
                        role: 'button',
                        tabIndex: 0,
                        'aria-pressed': selectable !== false ? isSelected : undefined,
                        onClick: () => click(row, i),
                        onKeyDown: (e) => {
                          if (e.target !== e.currentTarget) return;
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            click(row, i);
                          }
                        },
                      }
                    : {})}
                  className={`flex flex-col gap-2 rounded-lg border p-3 shadow-sm ${grund} ${
                    isSelected ? akzent('gewaehlteKarte') : 'border-gray-200 dark:border-gray-700'
                  } ${clickable ? `cursor-pointer ${akzent('karteHover')}` : ''} ${rowCls}`}
                >
                  <div className="flex items-start justify-between gap-2">
                    {slots.title !== undefined && (
                      <span className="min-w-0 text-base font-semibold text-gray-900 dark:text-gray-100">
                        {cell(slots.title, row, i)}
                      </span>
                    )}
                    {plaketten.length > 0 && (
                      <span className="flex shrink-0 flex-wrap justify-end gap-1">
                        {plaketten.map((b) =>
                          ownBadge.has(b) ? (
                            <span key={b}>{cell(b, row, i)}</span>
                          ) : (
                            <span
                              key={b}
                              className="rounded-full bg-gray-100 px-2 py-0.5 text-xs font-medium text-gray-700 dark:bg-gray-700 dark:text-gray-200"
                            >
                              {cell(b, row, i)}
                            </span>
                          )
                        )}
                      </span>
                    )}
                  </div>
                  {slots.fields.length > 0 && (
                    <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-1 text-sm">
                      {slots.fields.map((f) => (
                        <div key={f} className="contents">
                          <dt className="text-gray-500 dark:text-gray-400">
                            {byId.get(f)?.header}
                          </dt>
                          <dd className="min-w-0 text-gray-800 dark:text-gray-100">
                            {cell(f, row, i)}
                          </dd>
                        </div>
                      ))}
                    </dl>
                  )}
                  {actions && (
                    <div className="mt-auto flex flex-wrap gap-2 pt-1 [&>span]:flex-wrap [&>span]:justify-start">
                      {actions.cell(row, i)}
                    </div>
                  )}
                </li>
              );
            })}
          </ul>
        )}
        {shown !== undefined && sorted.length > shown && (
          <button
            type="button"
            onClick={() => setShown(shown + (step ?? shown))}
            data-testid="cards-more"
            // 38 px on the desktop; on the tablet a 44 px target (finding BA13).
            className="mt-3 w-full rounded border border-gray-200 px-3 py-2 text-sm text-gray-600 hover:bg-gray-50 dark:border-gray-700 dark:text-gray-300 dark:hover:bg-gray-700 max-lg:min-h-11 pointer-coarse:min-h-11"
          >
            {t('table.cardsMore', { count: sorted.length - shown })}
          </button>
        )}
      </div>
      {(footerStart || footerEnd) && (
        <div className="flex shrink-0 flex-wrap items-center justify-between gap-2 border-t border-gray-100 px-1 pt-2 text-xs dark:border-gray-700">
          <div className="flex flex-wrap items-center gap-2">{footerStart}</div>
          <div className="flex flex-wrap items-center gap-2">{footerEnd}</div>
        </div>
      )}
    </div>
  );
}

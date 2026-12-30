import {
  Fragment,
  useEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
  type ReactNode,
} from 'react';
import { ListFilter, Minus, Plus } from 'lucide-react';
import {
  flexRender,
  getCoreRowModel,
  getFacetedRowModel,
  getFilteredRowModel,
  getPaginationRowModel,
  getSortedRowModel,
  useReactTable,
  type Column,
  type ColumnDef,
  type ColumnFiltersState,
  type ColumnOrderState,
  type ColumnSizingState,
  type FilterFn,
  type PaginationState,
  type RowSelectionState,
  type SortingState,
  type Updater,
} from '@tanstack/react-table';
import { useVirtualizer } from '@tanstack/react-virtual';
import { useTranslation } from 'react-i18next';
import { useFormatLocale } from '../../../lib/format-locale.js';
import {
  DndContext,
  KeyboardSensor,
  PointerSensor,
  closestCenter,
  useSensor,
  useSensors,
  type DragEndEvent,
} from '@dnd-kit/core';
import {
  SortableContext,
  sortableKeyboardCoordinates,
  useSortable,
  verticalListSortingStrategy,
} from '@dnd-kit/sortable';
import { aggregate, type AggregateKind } from './aggregates.js';
import { FILTER_FNS, narrowFilterOptions, type RangeValue } from './table-filters.js';
import MultiSelectFilter from './MultiSelectFilter.js';
import RowToggle from './RowToggle.js';
import { computeFrozenOffsets, hatFesteSpalte } from './frozen-columns.js';
import { clampPageIndex } from './page-index.js';
import {
  pickHiddenColumns,
  RESPONSIVE_TOGGLE_WIDTH,
  RESPONSIVE_TOGGLE_WIDTH_TOUCH,
} from './responsive-columns.js';
import SearchableSelect from './SearchableSelect.js';
import { useElementWidth } from './use-element-width.js';
import { useLeerSicht } from './use-leer-sicht.js';
import {
  angezeigteBreite,
  fillColumnWidths,
  sichtbareSpalten,
  stableColumnWidths,
  type TableLayoutMode,
} from './column-layout.js';
import { useContentWidths, MEASURE_ATTR } from './use-content-widths.js';
import type { ColumnGroupLook } from './column-groups.js';
import { tableLookClass } from './table-looks.js';
import { useAkzent } from '../akzent.js';
import { useOptikAb } from '../../shell/optik-generation.js';
import { ABSCHNITT_KOPF } from '../abschnitt.js';
import { groupRuns, hiddenByGroups, type ResolvedColumnGroup } from './column-groups.js';
import { useDndAccessibility } from '../../shared/dnd-accessibility.js';

/**
 * Central, headless table baseline (Tailwind-only). Both the page-viewer `table`
 * element and the admin lists render through this component, so table look & feel
 * stays consistent across the whole platform. Sorting/filtering/pagination logic
 * comes from TanStack Table; the markup and styling live here.
 *
 * A column may carry an arbitrary `cell` renderer (badges, buttons, links) — set
 * `accessor` to additionally enable sorting/header-filtering on that column.
 */
/** State the server-mode table reports to its parent so it can fetch the matching page slice. */
export interface ServerTableState {
  pageIndex: number;
  pageSize: number;
  sorting: SortingState;
  columnFilters: ColumnFiltersState;
}

/**
 * An entry of the choice list of a `select` filter. A bare string remains allowed and means
 * “value = label” — the pair becomes necessary only when the values come from another source
 * (a key filters, a name stands in the field).
 */
export interface DataTableFilterOption {
  value: string;
  label: string;
}

/** Filter types the header filter presents (ADR 0076) — also read by the template guard. */
export const COLUMN_FILTER_TYPES = [
  'text',
  'select',
  'multiselect',
  'boolean',
  'number',
  'date',
  'datetime',
  'time',
] as const;

export interface DataTableColumnFilter {
  type: (typeof COLUMN_FILTER_TYPES)[number];
  /** select only: static options; omitted → distinct values from the data. */
  options?: (string | DataTableFilterOption)[];
  /** select only: render a type-to-filter combobox instead of a native dropdown (T6). */
  searchable?: boolean;
}

/** Normalizes the short form (string) to the pair — one place, so the rest knows only pairs. */
export function toFilterOption(entry: string | DataTableFilterOption): DataTableFilterOption {
  return typeof entry === 'string' ? { value: entry, label: entry } : entry;
}

export interface DataTableColumn<T> {
  id: string;
  header: ReactNode;
  /** Renders the cell body for a row. `rowIndex` is the display index across pages. */
  cell: (row: T, rowIndex: number) => ReactNode;
  /** Value used for sorting/filtering. Omit for purely presentational columns. */
  accessor?: (row: T) => unknown;
  sortable?: boolean;
  /** Shorthand for `filter: { type: 'text' }`. */
  filterable?: boolean;
  /** Typed header filter; requires `accessor`. */
  filter?: DataTableColumnFilter;
  /** Footer aggregate over the filtered rows; requires `accessor`. */
  footer?: AggregateKind;
  /**
   * Header aggregate — the same calculation as in the footer, only on top (E3). With long lists the
   * interesting number is out of sight at the bottom; here it is there without scrolling.
   */
  headerAggregate?: AggregateKind;
  /** Custom footer rendering (e.g. apply the column's formatter to the aggregate). */
  footerCell?: (value: number | null) => ReactNode;
  width?: number;
  align?: 'left' | 'right' | 'center';
  /** Extra classes applied to body cells in this column — a static string or a per-row function
   *  (e.g. conditional cell formatting). Returning undefined/'' leaves the cell unstyled. */
  cellClassName?: string | ((row: T) => string | undefined);
  /** Freeze this column to the left or right edge (sticky) while the body scrolls horizontally.
   *  An explicit `width` is recommended when freezing more than one column per side. */
  frozen?: 'left' | 'right';
  /** Responsive collapse candidate — the highest priority collapses first when space is tight.
   *  Columns without a priority never collapse. Active only with `responsive`. */
  responsivePriority?: number;
  /**
   * `false`: in `fill` mode the column gets nothing of the surplus as long as another one can
   * take it (ADR 0476) — a number or a date does not become more readable through width. Without it
   * it stretches along as before.
   */
  grow?: boolean;
  /**
   * Explanation of the column — appears as a tooltip on the header.
   *
   * A column heading must be short and therefore cannot explain what it means:
   * “Warn %” does not say what the share refers to, “P95 ms” not what the quantile is.
   * Both belong on the header, not in a paragraph above it that nobody
   * looks at anymore while reading the table.
   */
  description?: string;
}

export interface DataTableProps<T> {
  data: T[];
  columns: DataTableColumn<T>[];
  getRowId?: (row: T, index: number) => string;
  /** Initial sort state, e.g. `[{ id: 'created_at', desc: true }]`. */
  initialSorting?: SortingState;
  /** Notified on every sort change (used for layout persistence). */
  onSortingChange?: (sorting: SortingState) => void;
  /** Allow the user to drag column borders to resize (per-session unless persisted). */
  resizable?: boolean;
  /** Allow the user to drag column headers to reorder them. */
  reorderable?: boolean;
  /** Seed user-adjusted column widths (px) per column id, from persisted layout. */
  initialColumnSizing?: ColumnSizingState;
  /** Seed user-adjusted column order (column ids), from persisted layout. */
  initialColumnOrder?: ColumnOrderState;
  /** Notified on every width change (used for layout persistence). */
  onColumnSizingChange?: (sizing: ColumnSizingState) => void;
  /** Notified on every order change (used for layout persistence). */
  onColumnOrderChange?: (order: ColumnOrderState) => void;
  /** Collapse low-priority columns into an expandable detail row when the table is too narrow. */
  responsive?: boolean;
  /** Virtualize rows for large datasets (renders only the visible window). Excludes grouping,
   *  expandable detail rows and pagination. */
  virtualized?: boolean;
  /**
   * How the column widths are determined (ADR 0081). `fitData` (default) calculates them once from
   * the data and keeps them **constant** — without that the whole table jumps on every keystroke
   * in a header filter, because the browser continuously derives the widths from the content.
   */
  layoutMode?: TableLayoutMode;
  /**
   * `fill` and empty (ADR 0476): if the table has no rows and is measured only by its headers, and
   * the sum of the headers is wider than the element, it takes the element width like `fitData`
   * (ADR 0457 P2) — instead of scrolling sideways before there is even a row. Set by the
   * table element from appearance generation 2 on; without it as before.
   */
  emptyFillsWidth?: boolean;
  /**
   * Paging bar only if there is something to page through (ADR 0476): if all rows fit on one page,
   * the range (“1–6 von 6” (1–6 of 6)) and arrows are dropped; the footer bar stays as long as a footer end
   * carries something. The whole stock is counted, not the filtered one — otherwise the bar would jump while
   * typing in a filter. No effect in server operation. Without it as before (always).
   */
  pagerOnlyWhenNeeded?: boolean;
  /**
   * The filter row in the header (ADR 0476): `open` (default) is always there; `collapsed` stands behind
   * the “Filter” button in the bar above the table and is initially open only if a
   * filter is already set (remembered layout). The button shows how many filters are currently in effect.
   */
  filterRow?: 'open' | 'collapsed';
  /**
   * Header of a sortable column follows its alignment (ADR 0494, A1). The sortable header is
   * a flex box (text and arrow), and the `text-align` of the cell has no effect on it — a
   * right-aligned money column carried its heading on the left. Set by the table element from
   * appearance generation 2 on; without it as before (the admin screens and generation 1 keep their
   * look, E2).
   */
  alignSortableHeaders?: boolean;
  /** Server-side mode: `data` is the current page slice, sorting/filtering/pagination are manual
   *  and reported via `onServerStateChange`; pagination uses `serverTotal` for the page count. */
  manualServer?: boolean;
  serverTotal?: number;
  /** Server mode: the current slice is still loading — an empty slice then means nothing yet. */
  serverLoading?: boolean;
  onServerStateChange?: (state: ServerTableState) => void;
  /** Server operation: if this value changes, the table starts on page 1 (different stock). */
  serverPageResetKey?: string;
  /**
   * Preset footer values per column id. If set (server-side loading), the footer shows **this**
   * number instead of calculating over the loaded rows itself — there the sum of the
   * current page would otherwise sit under a table that claims a grand total. `undefined` per column
   * means “not delivered” and falls back to its own calculation.
   */
  /**
   * Reorder rows by dragging (ADR 0074). `onReorder` gets the indices **in the currently
   * displayed order**; the caller decides which records are written from that.
   * The handle appears as a column of its own at the far left.
   */
  rowReorder?: { onReorder: (from: number, to: number) => void };
  /**
   * Set column filters on the first render (personal layout, ADR 0075) and the report
   * of their change. The value per column stays `unknown`: a text filter holds a string,
   * a range filter a pair — the building block knows both, the store does not have to.
   */
  initialColumnFilters?: Record<string, unknown>;
  onColumnFiltersChange?: (filters: Record<string, unknown>) => void;
  /**
   * Dependent filters (ADR 0260): the choice filters offer only values that still exist under the
   * **other** set filters — the own filter does not count, otherwise it could not be
   * loosened again. Chosen values always stay in the list. In server-side operation
   * the server calculates the values; the building block then leaves the delivered lists untouched.
   */
  dependentFilters?: boolean;
  footerValues?: Record<string, number | null>;
  /** Like `footerValues`, for the header aggregates. */
  headerValues?: Record<string, number | null>;
  /** Group rows by this column id (collapsible groups with footer aggregates).
   *  Grouping disables pagination. */
  groupBy?: string;
  /**
   * Group value if the column `groupBy` is **not** among `columns` (ADR 0494, A2): a
   * hidden column was unknown to the table, and the grouping silently fell away — along with
   * the paging bar that it turns off. If the column is there, its own `accessor` applies.
   */
  groupAccessor?: (row: T) => unknown;
  /** Whether groups start expanded (default true). */
  groupStartOpen?: boolean;
  /** Page size; pagination is active only when set and `pagination !== false`. */
  pageSize?: number;
  pagination?: boolean;
  /**
   * Zebra stripes. **Three-valued since ADR 0092:** `true`/`false` set it for this table,
   * `undefined` inherits the style of the app or the instance. Before, “not set” equaled “off” —
   * so an app-wide default would not have reached a single existing table.
   */
  striped?: boolean;
  /** Compact rows. Likewise three-valued: `undefined` inherits (ADR 0092). */
  compact?: boolean;
  /**
   * Finger size for the buttons of the table itself (paging, expand arrow of the detail row), as
   * `options.touch` does for the bar above it (demo findings EL11 and EL14: on the tablet the
   * arrows stayed 22 × 26 and 13 × 20 px).
   */
  touch?: boolean;
  /** `true`: row click toggles selection. `'multi'`: leading checkbox column with
   *  select-all; the row click stays free for `onRowClick`. */
  selectable?: boolean | 'multi';
  onSelectionChange?: (rows: T[]) => void;
  onRowClick?: (row: T) => void;
  rowClassName?: (row: T) => string | undefined;
  /** Overrides the default "no data" text. */
  emptyText?: string;
  /** Replaces the empty row entirely — used by the `table` element for the speaking empty state
       (cause instead of symptom). Takes precedence over `emptyText`; the admin tables keep using the
       plain text, they have no configurable data source whose absence would need explaining. */
  emptyContent?: ReactNode;
  /**
   * Draft row for inline creation: a row **outside** the row model.
   *
   * Smuggling it in as a data row would be the obvious way and the wrong one: TanStack Table
   * would sort, filter and paginate it — an empty draft then disappears behind the
   * active text filter or slips onto page 4. That is why the table renders it itself: `cell`
   * supplies the content per visible column id, the extra columns (expand, selection) stay
   * empty. With an empty stock the draft replaces the empty message — otherwise nothing could be entered
   * into an empty table.
   */
  draftRow?: { cell: (columnId: string) => ReactNode; position?: 'top' | 'bottom' } | null;
  /** Optional expandable sub-row; return `null` to keep a row collapsed. */
  renderExpanded?: (row: T) => ReactNode;
  /**
   * Column groups (ADR 0203): a heading row above the column headers, with a collapse
   * button per group. When collapsed the `keep` columns stay. `initialCollapsedGroups` sets the
   * remembered state (personal layout), `onCollapsedGroupsChange` reports every change.
   */
  columnGroups?: readonly ResolvedColumnGroup[];
  initialCollapsedGroups?: string[];
  onCollapsedGroupsChange?: (collapsed: string[]) => void;
  /**
   * Shape of the group row (ADR 0263): `compact` (default) — title small and left, arrow before it;
   * `centered` — title centered at the size of the column headers, plus/minus button beside it.
   */
  columnGroupLook?: ColumnGroupLook;
  /**
   * One of the ten appearances (ADR 0202): an assignment of the table token set on the wrapper. Without
   * it the table inherits the style of app and instance; `striped`/`compact` win against them.
   */
  look?: string;
  /**
   * The table stands on a section card (ADR 0479, set by the table element only from appearance
   * generation 2 on). The bar above the table becomes the header row of the card (inner padding
   * instead of spacing below), and border, rounding and shadow of an appearance are dropped — the card is
   * the frame, a second one inside would be a double. The header and row tokens stay untouched:
   * the table style of the app takes effect in the card as intended (spike G1).
   */
  abschnitt?: boolean;
  /** Slot above the table, right-aligned (e.g. an export button). */
  toolbar?: ReactNode;
  /**
   * The other three ends of the toolbars (ADR 0201): top left, bottom left, bottom right.
   * The footer bar shares the row with the paging — on the left its range, on the right the
   * paging arrows — and is there even without paging as soon as a footer end carries something.
   */
  toolbarStart?: ReactNode;
  footerStart?: ReactNode;
  footerEnd?: ReactNode;
  className?: string;
}

const ALIGN_CLASS: Record<NonNullable<DataTableColumn<unknown>['align']>, string> = {
  left: 'text-left',
  right: 'text-right',
  center: 'text-center',
};

/** The same alignment for the flex box of a sortable header (ADR 0494, A1). */
const FLEX_ALIGN_CLASS: Record<NonNullable<DataTableColumn<unknown>['align']>, string> = {
  left: 'justify-start',
  right: 'justify-end',
  center: 'justify-center',
};

/**
 * Wrapping in data and draft cells (ADR 0297): a word that does not fit the column breaks
 * in the cell instead of running into the neighboring cell. Deliberately without hyphenation (`hyphens`): it
 * would create break points and thereby lower the minimum width that “browser decides” measures.
 */
export const CELL_WRAP = '[overflow-wrap:break-word]';

/** Stable empty set so the responsive memo doesn't churn when the feature is off. */
const EMPTY_HIDDEN: ReadonlySet<string> = new Set<string>();
/** Stably empty, so that the group calculation without groups does not rerun on every render. */
const NO_GROUPS: readonly ResolvedColumnGroup[] = [];

/** Sets one bound of a range filter value, clearing the filter when both are empty. */
function setRangeBound<T>(column: Column<T, unknown>, index: 0 | 1, raw: string): void {
  const current = (column.getFilterValue() as RangeValue | undefined) ?? [undefined, undefined];
  const next: RangeValue = [...current];
  next[index] = raw === '' ? undefined : raw;
  column.setFilterValue(next[0] === undefined && next[1] === undefined ? undefined : next);
}

export default function DataTable<T>({
  data,
  columns,
  getRowId,
  initialSorting,
  onSortingChange,
  resizable,
  reorderable,
  initialColumnSizing,
  initialColumnOrder,
  onColumnSizingChange,
  onColumnOrderChange,
  responsive,
  virtualized,
  layoutMode,
  emptyFillsWidth,
  pagerOnlyWhenNeeded,
  filterRow,
  alignSortableHeaders,
  manualServer,
  serverTotal,
  serverLoading,
  onServerStateChange,
  serverPageResetKey,
  rowReorder,
  initialColumnFilters,
  onColumnFiltersChange,
  dependentFilters,
  footerValues,
  headerValues,
  groupBy,
  groupAccessor,
  groupStartOpen,
  pageSize,
  pagination,
  striped,
  compact,
  touch,
  selectable,
  onSelectionChange,
  onRowClick,
  rowClassName,
  emptyText,
  emptyContent,
  draftRow,
  renderExpanded,
  look,
  abschnitt = false,
  columnGroups,
  initialCollapsedGroups,
  onCollapsedGroupsChange,
  columnGroupLook,
  toolbar,
  toolbarStart,
  footerStart,
  footerEnd,
  className,
}: DataTableProps<T>) {
  const { t } = useTranslation();
  const dndAccessibility = useDndAccessibility();
  const { locale } = useFormatLocale();
  // Accent of the app from appearance generation 2 on (ADR 0475) — selected row, check mark, draft row,
  // column handle and filter focus. The admin screens stay at 1 (ADR 0474) and thus blue.
  const akzent = useAkzent();

  const [sorting, setSorting] = useState<SortingState>(initialSorting ?? []);
  const [columnFilters, setColumnFilters] = useState<ColumnFiltersState>(() =>
    Object.entries(initialColumnFilters ?? {}).map(([id, value]) => ({ id, value }))
  );
  const [rowSelection, setRowSelection] = useState<RowSelectionState>({});
  const [columnSizing, setColumnSizing] = useState<ColumnSizingState>(initialColumnSizing ?? {});
  const [columnOrder, setColumnOrder] = useState<ColumnOrderState>(initialColumnOrder ?? []);
  const [serverPagination, setServerPagination] = useState({
    pageIndex: 0,
    pageSize: pageSize ?? 25,
  });
  /**
   * Unknown total (-1): the last page with data, as soon as a following page came back empty. Without it
   * “›” would page after the last full page onto an empty page (“3–2”, empty text of the source) and
   * lock only there (post-acceptance ADR 0446, round 3). A new sort order, filter or page size
   * start over.
   */
  const [serverEnde, setServerEnde] = useState<number | null>(null);
  const leereFolgeseite =
    manualServer === true &&
    (serverTotal ?? 0) < 0 &&
    serverLoading !== true &&
    data.length === 0 &&
    serverPagination.pageIndex > 0;
  // In server operation the server pages; `paginated` is off there, the reset above never took effect:
  // a filter on page 2 left the table on page 2 of the **new** slice (existing-data
  // finding B5) — empty if the filter left less than one page.
  const zurServerSeiteEins = () =>
    setServerPagination((p) => (p.pageIndex === 0 ? p : { ...p, pageIndex: 0 }));
  // A different stock from outside (`serverPageResetKey`): likewise page 1, already while drawing —
  // otherwise the next report would send the old page back to the caller.
  const [gesehenerResetKey, setGesehenerResetKey] = useState(serverPageResetKey);
  if (manualServer && gesehenerResetKey !== serverPageResetKey) {
    setGesehenerResetKey(serverPageResetKey);
    if (serverPagination.pageIndex !== 0) setServerPagination((p) => ({ ...p, pageIndex: 0 }));
    // A new stock has a new end (ADR 0448, round 3).
    if (serverEnde !== null) setServerEnde(null);
  }
  /** Column id currently being dragged for reordering (native HTML5 drag). */
  const [dragCol, setDragCol] = useState<string | null>(null);
  /** Groups the user toggled away from their `groupStartOpen` default. */
  const [toggledGroups, setToggledGroups] = useState<Set<string>>(new Set());
  /** Collapsed filter row (ADR 0476): initially open only with an already set filter. */
  const [filterOffen, setFilterOffen] = useState(
    () => Object.keys(initialColumnFilters ?? {}).length > 0
  );

  // Responsive collapse: measure the scroll container and hide low-priority columns when narrow.
  const scrollRef = useRef<HTMLDivElement>(null);
  // The width is now also needed without `responsive`: `fitColumns` stretches to it, `fill`
  // stretches only to it (ADR 0457).
  const containerWidth = useElementWidth(
    scrollRef,
    responsive === true || layoutMode === 'fitColumns' || layoutMode === 'fill'
  );

  // “Fill full width”: calculated once, then held (see `stableColumnWidths`). A ref
  // instead of state: a state change would re-render and trigger exactly the jump that is to be
  // prevented. “From the content” measures instead (`useContentWidths`, ADR 0263).
  const mode: TableLayoutMode = layoutMode ?? 'fitData';
  const widthCache = useRef<{ key: string; widths: Record<string, number> } | null>(null);
  widthCache.current = stableColumnWidths(
    widthCache.current,
    columns.map((c) => ({
      id: c.id,
      ...(c.width !== undefined ? { width: c.width } : {}),
      ...(typeof c.header === 'string' ? { title: c.header } : {}),
    })),
    data as readonly Record<string, unknown>[],
    mode === 'fitColumns' ? 'fitColumns' : 'auto',
    containerWidth > 0 ? containerWidth : undefined
  );
  const computedWidths = widthCache.current?.widths ?? {};
  const [respExpanded, setRespExpanded] = useState<Set<string>>(new Set());

  // ── Column groups (ADR 0203) ──
  const colGroups = columnGroups ?? NO_GROUPS;
  const groupDefaults = () =>
    new Set(initialCollapsedGroups ?? colGroups.filter((g) => g.collapsed).map((g) => g.id));
  const [collapsedGroups, setCollapsedGroups] = useState<Set<string>>(groupDefaults);
  // If the default changes (in the editor: “initially collapsed” toggled, group renamed),
  // the preview shows the new initial state — otherwise it would hang on the first state.
  const defaultsKey = colGroups.map((g) => `${g.id}:${g.collapsed ? 1 : 0}`).join('|');
  const lastDefaults = useRef(defaultsKey);
  useEffect(() => {
    if (lastDefaults.current === defaultsKey) return;
    lastDefaults.current = defaultsKey;
    setCollapsedGroups(groupDefaults());
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [defaultsKey]);
  const toggleGroup = (id: string) => {
    const next = new Set(collapsedGroups);
    if (next.has(id)) next.delete(id);
    else next.add(id);
    setCollapsedGroups(next);
    onCollapsedGroupsChange?.([...next]);
  };
  const groupHidden = useMemo(
    () => hiddenByGroups(colGroups, collapsedGroups),
    [colGroups, collapsedGroups]
  );

  // “From the content” measures the columns only after this calculation. Without the measurement every
  // column without a fixed width counted a flat 150 px — on the tablet six columns “fit” into 908 px and
  // still ran 78 px over (demo finding EL14). Once measured, a width stays in memory, even
  // if the column collapses afterwards; so this does not oscillate.
  const [gemesseneBreiten, setGemesseneBreiten] = useState<Record<string, number>>({});
  // From generation 2 on, collapsed columns come back that still fit after the removal (GL8).
  const auffuellen = useOptikAb(2);
  const hiddenResponsive = useMemo(
    () =>
      responsive
        ? pickHiddenColumns(
            containerWidth,
            // What a collapsed group already hides needs no space anymore.
            (groupHidden.size > 0 ? columns.filter((c) => !groupHidden.has(c.id)) : columns).map(
              (c) => {
                const gemessen = gemesseneBreiten[c.id];
                return c.width === undefined && gemessen !== undefined
                  ? { ...c, width: gemessen }
                  : c;
              }
            ),
            selectable === 'multi',
            touch ? RESPONSIVE_TOGGLE_WIDTH_TOUCH : RESPONSIVE_TOGGLE_WIDTH,
            auffuellen
          )
        : EMPTY_HIDDEN,
    [
      responsive,
      containerWidth,
      columns,
      selectable,
      groupHidden,
      touch,
      gemesseneBreiten,
      auffuellen,
    ]
  );
  /** Hidden is what the responsive collapsing **or** a collapsed group takes away. */
  const columnVisibility = useMemo(
    () =>
      Object.fromEntries([...hiddenResponsive, ...groupHidden].map((id) => [id, false] as const)),
    [hiddenResponsive, groupHidden]
  );
  const hasResponsiveToggle = responsive === true && hiddenResponsive.size > 0;
  // Which columns currently stand only in the detail row — as an attribute for the acceptance check (GL3, ADR 0501):
  // the view did not see collapsed columns, because that is no geometry finding. Not a pixel changes.
  const eingeklappteKoepfe =
    hiddenResponsive.size > 0
      ? columns
          .filter((c) => hiddenResponsive.has(c.id))
          .map((c) => (typeof c.header === 'string' && c.header ? c.header : c.id))
          .join(' | ')
      : null;
  // With `touch` the expand arrow is also finger-sized (44 px, demo finding EL14) — the leading column
  // grows along, otherwise the button would throw the column widths out of step.
  const toggleCol = touch ? 'w-12 px-0.5' : 'w-8 px-2';

  // Only what is visible and has no configured width is measured — a collapsed group
  // measures its columns only when it opens, and changes nothing about the others in doing so.
  const tableRef = useRef<HTMLTableElement>(null);
  // `fill` measures like `fitData` — the measurement is its lower bound (ADR 0457).
  const contentWidths = useContentWidths(
    mode === 'fitData' || mode === 'fill',
    tableRef,
    columns
      .filter((c) => c.width === undefined && columnVisibility[c.id] !== false)
      .map((c) => ({
        id: c.id,
        key: typeof c.header === 'string' ? c.header : '',
        sortable: (c.sortable ?? false) && c.accessor !== undefined,
      })),
    data.length > 0
  );
  useEffect(() => {
    if (!responsive || contentWidths.measuring) return;
    setGemesseneBreiten((alt) =>
      gleicheBreiten(alt, contentWidths.widths) ? alt : contentWidths.widths
    );
  }, [responsive, contentWidths.measuring, contentWidths.widths]);
  const toggleResp = (id: string) =>
    setRespExpanded((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });

  const multiSelect = selectable === 'multi';
  /**
   * Dragging is a true statement only if the display corresponds to the stored order.
   * If the user sorts by another column or the table is grouped, it shows a **different** order
   * than the one that would be written — then the handle disappears, instead of offering a
   * movement whose result nobody can predict.
   */
  const canReorder = rowReorder !== undefined && sorting.length === 0 && !groupBy;
  /** Width of the leading columns (row handle, expand arrow, selection) — they do not belong to the slot. */
  const leadWidth =
    (canReorder ? 28 : 0) +
    (hasResponsiveToggle ? (touch ? RESPONSIVE_TOGGLE_WIDTH_TOUCH : RESPONSIVE_TOGGLE_WIDTH) : 0) +
    (multiSelect ? 32 : 0);

  /**
   * “Fill full width, never squeeze” (ADR 0457): measured like “From the content”, then stretched to the
   * element width — never below it. Dragged and configured widths stay put.
   * Calculated **before** the table (in TanStack's order of the visible columns), because the
   * column definition needs the stretched width as the starting width for dragging (ADR 0459).
   */
  const fillErgebnis =
    mode === 'fill' && !contentWidths.measuring
      ? fillColumnWidths(
          sichtbareSpalten(
            columns.map((c) => c.id),
            columnOrder,
            columnVisibility
          ).map((id) => {
            const spalte = columns.find((c) => c.id === id);
            const fest = columnSizing[id] ?? spalte?.width;
            const gemessen = contentWidths.widths[id];
            return {
              id,
              ...(fest !== undefined ? { fixed: fest } : {}),
              ...(gemessen !== undefined ? { measured: gemessen } : {}),
              ...(spalte?.grow === false ? { grow: false } : {}),
            };
          }),
          containerWidth > 0 ? containerWidth - leadWidth : undefined
        )
      : null;
  /** The displayed width without dragged ones — see `angezeigteBreite`. */
  const anzeigeBreite = (id: string): number | undefined =>
    angezeigteBreite(mode, {
      konfiguriert: columns.find((c) => c.id === id)?.width,
      gestreckt: fillErgebnis?.widths[id],
      gemessen: contentWidths.widths[id],
      geschaetzt: computedWidths[id],
    });
  // The start widths for dragging, held by value: if no number changes, the column definition
  // stays the same (otherwise TanStack rebuilds the columns on every render).
  const startBreitenRef = useRef<Record<string, number>>({});
  const startBreitenNeu: Record<string, number> = {};
  for (const c of columns) {
    const w = anzeigeBreite(c.id);
    if (w !== undefined) startBreitenNeu[c.id] = w;
  }
  if (!gleicheBreiten(startBreitenRef.current, startBreitenNeu)) {
    startBreitenRef.current = startBreitenNeu;
  }
  const startBreiten = startBreitenRef.current;

  // Virtualization renders only the visible row window; it is incompatible with grouping,
  // expandable detail rows and pagination (those win when both are requested).
  const canVirtualize =
    virtualized === true && !groupBy && renderExpanded === undefined && responsive !== true;
  const paginated =
    pagination !== false && pageSize !== undefined && !groupBy && !canVirtualize && !manualServer;

  const tableColumns = useMemo<ColumnDef<T>[]>(
    () =>
      columns.map((col) => {
        const filterType = col.filter?.type ?? (col.filterable ? 'text' : undefined);
        const filterFn = filterType && filterType !== 'text' ? FILTER_FNS[filterType] : undefined;
        return {
          id: col.id,
          header: () => col.header,
          accessorFn: col.accessor ?? (() => null),
          cell: (info) => col.cell(info.row.original, info.row.index),
          enableSorting: (col.sortable ?? false) && col.accessor !== undefined,
          enableColumnFilter: filterType !== undefined && col.accessor !== undefined,
          ...(filterFn ? { filterFn: filterFn as FilterFn<T> } : {}),
          // The start width when dragging is the displayed one — otherwise the column would jump on the first
          // grab to TanStack's default of 150 px or (with `fill`) to its measurement (ADR 0459).
          ...(startBreiten[col.id] !== undefined ? { size: startBreiten[col.id] } : {}),
        };
      }),
    [columns, startBreiten]
  );

  // Column explanations by identifier — the tooltip hangs on the `<th>`, which the column definition
  // itself does not see (TanStack passes only `columnDef` through there).
  const beschreibungen = useMemo<Record<string, string>>(() => {
    const out: Record<string, string> = {};
    for (const col of columns) if (col.description) out[col.id] = col.description;
    return out;
  }, [columns]);

  const table = useReactTable({
    data,
    columns: tableColumns,
    state: {
      sorting,
      columnFilters,
      rowSelection,
      columnSizing,
      columnOrder,
      columnVisibility,
      ...(manualServer ? { pagination: serverPagination } : {}),
    },
    ...(manualServer
      ? {
          manualPagination: true,
          manualSorting: true,
          manualFiltering: true,
          // Known total ⇒ real page count. Unknown (`-1`, API without a total counter, B3) ⇒
          // allow “next” as long as the current page is full (then there is at least one
          // more); an incomplete page is the last.
          ...((serverTotal ?? 0) >= 0
            ? { rowCount: serverTotal ?? 0 }
            : {
                pageCount:
                  serverEnde !== null && serverPagination.pageIndex >= serverEnde
                    ? serverPagination.pageIndex + 1
                    : data.length >= serverPagination.pageSize
                      ? serverPagination.pageIndex + 2
                      : serverPagination.pageIndex + 1,
              }),
          onPaginationChange: (updater: Updater<PaginationState>) => {
            const next = typeof updater === 'function' ? updater(serverPagination) : updater;
            setServerPagination(next);
          },
        }
      : {}),
    onSortingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(sorting) : updater;
      setSorting(next);
      if (paginated) table.setPageIndex(0); // different order ⇒ start over
      if (manualServer) zurServerSeiteEins();
      onSortingChange?.(next);
    },
    onColumnSizingChange: (updater) => {
      const next = typeof updater === 'function' ? updater(columnSizing) : updater;
      setColumnSizing(next);
      onColumnSizingChange?.(next);
    },
    onColumnOrderChange: (updater) => {
      const next = typeof updater === 'function' ? updater(columnOrder) : updater;
      setColumnOrder(next);
      onColumnOrderChange?.(next);
    },
    onColumnFiltersChange: (updater) => {
      const next = typeof updater === 'function' ? updater(columnFilters) : updater;
      setColumnFilters(next);
      if (paginated) table.setPageIndex(0); // different slice ⇒ start over
      if (manualServer) zurServerSeiteEins();
      onColumnFiltersChange?.(Object.fromEntries(next.map((f) => [f.id, f.value])));
    },
    enableColumnResizing: resizable === true,
    columnResizeMode: 'onChange',
    onRowSelectionChange: (updater) => {
      const next = typeof updater === 'function' ? updater(rowSelection) : updater;
      setRowSelection(next);
      if (onSelectionChange) {
        const rows = Object.keys(next)
          .map((key) => table.getRowModel().rowsById[key]?.original)
          .filter((r): r is T => r !== undefined);
        onSelectionChange(rows);
      }
    },
    enableRowSelection: !!selectable,
    // Single means single (I2, ADR 0502): without this setting TanStack collects, and `toggleSelected`
    // in the row click appended every further row — both marked, the value stayed with the first.
    enableMultiRowSelection: selectable === 'multi',
    ...(getRowId ? { getRowId } : {}),
    getCoreRowModel: getCoreRowModel(),
    getSortedRowModel: getSortedRowModel(),
    getFilteredRowModel: getFilteredRowModel(),
    ...(dependentFilters && !manualServer ? { getFacetedRowModel: getFacetedRowModel<T>() } : {}),
    ...(paginated
      ? {
          getPaginationRowModel: getPaginationRowModel(),
          initialState: { pagination: { pageSize } },
          // New data (reloading after a row action) leaves the page in place — before, the
          // list jumped to page 1 after every “confirm”, and you had to look for your place again
          // (visual check 2026-10-04). Sorting and filtering explicitly reset above.
          autoResetPageIndex: false,
        }
      : {}),
  });

  // If the stock shrinks (deleted, confirmed, filtered), the page must not stand beyond the end.
  const pageCount = paginated ? table.getPageCount() : 0;
  const currentPage = paginated ? table.getState().pagination.pageIndex : 0;
  useEffect(() => {
    if (!paginated) return;
    const target = clampPageIndex(currentPage, pageCount);
    if (target !== currentPage) table.setPageIndex(target);
  }, [paginated, currentPage, pageCount, table]);

  // Unknown total: an empty following page leads back to the last page with data and locks “›”.
  useEffect(() => {
    // Only once per empty page: until the data of the page before is there, the slice is still empty.
    if (!leereFolgeseite || (serverEnde !== null && serverPagination.pageIndex <= serverEnde))
      return;
    setServerEnde(serverPagination.pageIndex - 1);
    setServerPagination((p) => ({ ...p, pageIndex: Math.max(0, p.pageIndex - 1) }));
  }, [leereFolgeseite, serverPagination.pageIndex, serverEnde]);
  useEffect(() => {
    setServerEnde(null);
  }, [sorting, columnFilters, serverPagination.pageSize]);

  // Server mode: report page/sort/filter changes so the parent can fetch the matching slice.
  useEffect(() => {
    if (manualServer) {
      onServerStateChange?.({
        pageIndex: serverPagination.pageIndex,
        pageSize: serverPagination.pageSize,
        sorting,
        columnFilters,
      });
    }
  }, [manualServer, serverPagination, sorting, columnFilters, onServerStateChange]);

  // Value pool per choice filter: fixed options or the values of the data. Dependent filters
  // (ADR 0260) narrow it to the rows that the **other** filters let through — exactly what
  // TanStack's faceting delivers (`getFacetedRowModel` per column without its own filter).
  const facetRowModel = dependentFilters && !manualServer ? table.getFilteredRowModel() : null;
  const selectOptions = useMemo<Record<string, DataTableFilterOption[]>>(() => {
    const result: Record<string, DataTableFilterOption[]> = {};
    for (const col of columns) {
      // Both choice filters need a value pool — single and multiple.
      if (!col.filter || col.accessor === undefined) continue;
      if (col.filter.type !== 'select' && col.filter.type !== 'multiselect') continue;
      const all =
        col.filter.options?.map(toFilterOption) ??
        Array.from(new Set(data.map((row) => String(col.accessor!(row) ?? ''))))
          .filter((v) => v !== '')
          .sort((a, b) => a.localeCompare(b))
          .map((v) => ({ value: v, label: v }));
      const others = columnFilters.some((f) => f.id !== col.id);
      const column = facetRowModel && others ? table.getColumn(col.id) : undefined;
      if (!column) {
        result[col.id] = all;
        continue;
      }
      const available = new Set(
        column.getFacetedRowModel().rows.map((r) => String(r.getValue(col.id) ?? ''))
      );
      const own = column.getFilterValue();
      const chosen = Array.isArray(own) ? own.map(String) : own === undefined ? [] : [String(own)];
      result[col.id] = narrowFilterOptions(all, available, chosen);
    }
    return result;
    // `facetRowModel` stands for the filtered state: it changes when data or filters
    // change — and only then does the pool need recalculating.
  }, [columns, data, columnFilters, facetRowModel, table]);

  // Row height comes from the token; `compact` on the element only switches it (ADR 0092).
  const cellPy = 'py-[var(--table-row-py,0.5rem)]';
  const rows = table.getRowModel().rows;
  // Empty, overwide table: the empty text stays in the visible slice (ADR 0494, A6).
  const leerSicht = useLeerSicht(scrollRef, tableRef, rows.length === 0);

  /**
   * The estimate of the virtualization comes from the **actually applicable** token, not from
   * the `compact` switch: since ADR 0092 the density can come from the app level, and a
   * guessed value would make the scrollbar jump while scrolling.
   */
  const [rowEstimate, setRowEstimate] = useState(41);
  useEffect(() => {
    const el = scrollRef.current;
    if (!el) return;
    const py = getComputedStyle(el).getPropertyValue('--table-row-py').trim();
    const px = py.endsWith('rem') ? parseFloat(py) * 16 : parseFloat(py);
    if (Number.isFinite(px)) setRowEstimate(Math.round(25 + 2 * px));
  }, [compact, canVirtualize]);

  // Row virtualization (T6): renders only the visible window over the scroll container.
  const rowVirtualizer = useVirtualizer({
    count: canVirtualize ? rows.length : 0,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => rowEstimate,
    overscan: 12,
  });
  const virtualRows = canVirtualize ? rowVirtualizer.getVirtualItems() : [];
  const virtualPadTop = virtualRows.length > 0 ? virtualRows[0]!.start : 0;
  const virtualPadBottom =
    virtualRows.length > 0
      ? rowVirtualizer.getTotalSize() - virtualRows[virtualRows.length - 1]!.end
      : 0;

  /**
   * Paging exists only with a page size and client-side or server-side pagination — and with
   * `pagerOnlyWhenNeeded` (ADR 0476) only if the whole stock fills more than one page.
   */
  const hasPager =
    (paginated || manualServer === true) &&
    pageSize !== undefined &&
    (pagerOnlyWhenNeeded !== true || manualServer === true || data.length > pageSize);
  const dndSensors = useSensors(
    // Only from 5 px on does it count as dragging — otherwise the handle swallows every click on the row.
    useSensor(PointerSensor, { activationConstraint: { distance: 5 } }),
    useSensor(KeyboardSensor, { coordinateGetter: sortableKeyboardCoordinates })
  );
  const handleDragEnd = (event: DragEndEvent) => {
    const { active, over } = event;
    if (!over || active.id === over.id) return;
    const from = rows.findIndex((r) => r.id === active.id);
    const to = rows.findIndex((r) => r.id === over.id);
    if (from >= 0 && to >= 0) rowReorder?.onReorder(from, to);
  };

  /** The extra columns on the left (drag handle, expand, selection) — without data, with a fixed width. */
  const leadCount = (multiSelect ? 1 : 0) + (hasResponsiveToggle ? 1 : 0) + (canReorder ? 1 : 0);
  const colCount = table.getVisibleLeafColumns().length + leadCount;
  const filteredCount = manualServer ? (serverTotal ?? 0) : table.getFilteredRowModel().rows.length;
  const pageOffset = manualServer
    ? serverPagination.pageIndex * serverPagination.pageSize
    : paginated && pageSize !== undefined
      ? table.getState().pagination.pageIndex * pageSize
      : 0;
  const hasFooter = columns.some((c) => c.footer !== undefined && c.accessor !== undefined);
  const hasHeaderAggregate = columns.some(
    (c) => c.headerAggregate !== undefined && c.accessor !== undefined
  );
  /** A filter row exists as soon as a **visible** column filters. */
  const filterbar = table.getVisibleLeafColumns().some((leaf) => leaf.getCanFilter());
  /**
   * When collapsed (ADR 0476) it stands behind the “Filter” button — open as long as the button
   * holds it open. Set filters also take effect when collapsed; the button counts them.
   */
  const filterKnopf = filterRow === 'collapsed' && filterbar;
  const hasFilterRow = filterbar && (!filterKnopf || filterOffen);
  const aktiveFilter = columnFilters.length;
  /** With a filter row the line stands under it; the heading moves closer to its filter. */
  const titleCellEdge = hasFilterRow
    ? 'pt-[var(--table-header-py,0.5rem)] pb-1'
    : 'py-[var(--table-header-py,0.5rem)] border-b border-[color:var(--table-header-line,var(--edge))]';

  /**
   * An aggregate over the displayed rows — or the value given by the server. The same
   * calculation for header and footer: they differ only in where they stand.
   */
  const aggregateFor = (
    col: DataTableColumn<T>,
    kind: AggregateKind,
    provided: Record<string, number | null> | undefined
  ): number | null => {
    const given = provided?.[col.id];
    if (given !== undefined) return given;
    return aggregate(
      table.getFilteredRowModel().rows.map((r) => col.accessor!(r.original)),
      kind
    );
  };

  /** Number presentation of an aggregate cell (the column's `footerCell` wins, e.g. currency). */
  const aggregateCell = (col: DataTableColumn<T>, kind: AggregateKind, value: number | null) => {
    if (col.footerCell) return col.footerCell(value);
    if (value === null) return '';
    return value.toLocaleString(locale, {
      maximumFractionDigits: kind === 'count' ? 0 : 2,
    });
  };

  /**
   * The width of a column. Order of truths: dragged by the user → configured →
   * calculated → browser. A dragged width is a decision and must not be
   * overruled by the calculation.
   */
  const columnWidth = (column: Column<T, unknown>): number | undefined =>
    columnSizing[column.id] ?? anzeigeBreite(column.id);

  /**
   * “From the content” is as wide as its columns — not as the element (ADR 0263). With
   * `w-full` the browser distributed the rest across the columns, and when a group collapsed, all
   * others became wider: exactly the jumping that the mode is meant to prevent. If a width is missing
   * somewhere (measuring is in progress), the automatic layout stays. “Fill full width, never
   * squeeze” is as wide as its stretched columns — at least the element.
   */
  const fitDataWidth = (() => {
    if ((mode !== 'fitData' && mode !== 'fill') || contentWidths.measuring) return undefined;
    // Without a column (columns from the data, but no row) the sum would be 0 px — the empty message
    // would then stand letter by letter one below the other. Then the full width applies.
    const leaves = table.getVisibleLeafColumns();
    if (leaves.length === 0) return undefined;
    if (mode === 'fill') {
      if (!fillErgebnis) return undefined;
      // Never narrower than the slot — even if no column is to be stretched (only fixed widths, e.g.
      // the action column of an empty list): then `table-fixed` distributes the rest.
      const fach = containerWidth > 0 ? Math.floor(containerWidth) : 0;
      const summe = fillErgebnis.total + leadWidth;
      // Empty and measured only by the headers, the headers wider than the slot (ADR 0476): the sum
      // of the headers is no width — as with “From the content” (ADR 0457 P2) the
      // element width then applies, otherwise a table that has not a single row yet would scroll sideways.
      if (emptyFillsWidth && contentWidths.provisional && data.length === 0 && summe > fach) {
        return undefined;
      }
      return Math.max(summe, fach);
    }
    // Empty and measured only by the headers (ADR 0457, P2): the sum of the headers is no width —
    // “Keine Einträge” (no entries) stood in a hand's breadth. Until the first rows arrive, the full width applies.
    // Whoever already had rows and is filtered to zero is no longer provisional and keeps them.
    if (contentWidths.provisional && data.length === 0) return undefined;
    let sum = leadWidth;
    for (const leaf of leaves) {
      const w = columnWidth(leaf);
      if (w === undefined) return undefined;
      sum += w;
    }
    return sum;
  })();

  // Frozen columns: cumulative left/right pixel offsets per sticky column (pure helper, tested).
  const frozen = useMemo(() => computeFrozenOffsets(columns, multiSelect), [columns, multiSelect]);

  // Sticky class + offset style for a frozen column cell. Header cells (gray) sit above body
  // cells (surface) so the corner stays correct during combined vertical/horizontal scroll.
  const frozenCell = (
    col: DataTableColumn<T> | undefined,
    header: boolean,
    /** Opaque background deviating from the row type (the draft row is blue, not white). */
    bgOverride?: string
  ): { cls: string; style: CSSProperties } => {
    if (!col?.frozen) return { cls: '', style: {} };
    const z = header ? 'z-20' : 'z-[1]';
    const bg = bgOverride ?? (header ? 'bg-[var(--table-header-bg)]' : 'bg-surface');
    return col.frozen === 'left'
      ? { cls: `sticky ${z} ${bg}`, style: { left: frozen.left[col.id] ?? 0 } }
      : { cls: `sticky ${z} ${bg}`, style: { right: frozen.right[col.id] ?? 0 } };
  };

  // Native HTML5 column reordering: drop the dragged column at the target column's position.
  const moveColumn = (targetId: string) => {
    if (!dragCol || dragCol === targetId) {
      setDragCol(null);
      return;
    }
    const current = columnOrder.length ? columnOrder : table.getAllLeafColumns().map((c) => c.id);
    const next = current.filter((id) => id !== dragCol);
    const targetIdx = next.indexOf(targetId);
    next.splice(targetIdx < 0 ? next.length : targetIdx, 0, dragCol);
    setColumnOrder(next);
    onColumnOrderChange?.(next);
    setDragCol(null);
  };

  // Collapsible groups: bucket the (sorted, filtered) rows by the group column's value.
  const groupCol = groupBy ? columns.find((c) => c.id === groupBy) : undefined;
  // The column itself, otherwise the value passed along (A2: hidden group column).
  const groupValue = groupBy ? (groupCol?.accessor ?? groupAccessor) : undefined;
  const groups =
    groupValue !== undefined
      ? (() => {
          const buckets = new Map<string, { row: (typeof rows)[number]; idx: number }[]>();
          rows.forEach((row, idx) => {
            const key = String(groupValue(row.original) ?? '');
            (buckets.get(key) ?? buckets.set(key, []).get(key)!).push({ row, idx });
          });
          return Array.from(buckets.entries()).map(([key, items]) => ({ key, items }));
        })()
      : null;
  // The label of a group stands in the group column — if it is not visible (hidden,
  // collapsed), in the first visible data column (A2), not in the expand arrow before it.
  const beschriftungsSpalte = (() => {
    if (!groups) return undefined;
    const leaves = table.getVisibleLeafColumns();
    if (leaves.some((l) => l.id === groupBy)) return groupBy;
    const daten = leaves.find((l) => columns.find((c) => c.id === l.id)?.accessor !== undefined);
    return (daten ?? leaves[0])?.id;
  })();

  // Detail panel of the columns the responsive collapse hid for this row (label → rendered cell).
  const responsiveDetail = (row: (typeof rows)[number], rowIndex: number): ReactNode => {
    if (!hasResponsiveToggle || !respExpanded.has(row.id)) return null;
    const cols = columns.filter((c) => hiddenResponsive.has(c.id));
    if (cols.length === 0) return null;
    return (
      // Two pairs side by side only where the TABLE is wide enough for them (`@container`, not the
      // window): the panel appears exactly when space is short, and a fixed two columns left the
      // values about 60 px on a tablet next to an open menu.
      <div className="@container border-b border-[var(--table-row-line)] bg-surface-sunken/60 dark:bg-surface-sunken/30">
        <div className="grid grid-cols-1 gap-x-6 gap-y-1 px-4 py-3 @md:px-8 @2xl:grid-cols-2">
          {cols.map((c) => (
            <div key={c.id} className="flex min-w-0 gap-2 text-xs">
              <span className="w-28 shrink-0 text-content-faint">{c.header}</span>
              <span className="min-w-0 break-words text-content-strong">
                {c.cell(row.original, rowIndex)}
              </span>
            </div>
          ))}
        </div>
      </div>
    );
  };

  // The row's <tr> on its own — reused by the normal (ExpandableRow) and virtualized paths.
  // `measureRef`/`dataIndex` wire the virtualizer's dynamic row measurement.
  const rowTr = (
    row: (typeof rows)[number],
    idx: number,
    measureRef?: (el: HTMLTableRowElement | null) => void,
    dataIndex?: number,
    sortable?: SortableRowProps
  ) => {
    // A row formatting with a surface (red = overdue) wins against the zebra (GL10, ADR 0501):
    // both set `background-color`, and which class applied was decided by the order in the stylesheet
    // — the zebra came later, every second red row was uncolored. Like `CardList` with the card base.
    const eigeneKlasse = rowClassName?.(row.original) ?? '';
    const eigeneFlaeche = /(^|\s)bg-/.test(eigeneKlasse);
    // Likewise the selected row (I2, ADR 0502): its accent surface lost against the zebra — every second
    // selected row stood there without a marking (with `zebra: off` as `transparent`, in every generation).
    const gewaehlt = row.getIsSelected();
    return (
      <tr
        key={row.id}
        {...(measureRef ? { ref: measureRef } : {})}
        {...(sortable ? { ref: sortable.setNodeRef, style: sortable.style } : {})}
        {...(dataIndex !== undefined ? { 'data-index': dataIndex } : {})}
        onClick={() => {
          if (selectable === true) row.toggleSelected();
          onRowClick?.(row.original);
        }}
        className={[
          'border-b border-[var(--table-row-line)] transition-colors',
          idx % 2 === 1 && !eigeneFlaeche && !gewaehlt ? 'bg-[var(--table-zebra)]' : '',
          gewaehlt ? akzent('gewaehlteZeile') : 'hover:bg-[var(--table-hover)]',
          selectable || onRowClick ? 'cursor-pointer' : '',
          eigeneKlasse,
        ]
          .filter(Boolean)
          .join(' ')}
      >
        {canReorder && (
          <td className={`w-7 px-1 ${cellPy}`} onClick={(e) => e.stopPropagation()}>
            <span
              {...(sortable?.handleProps ?? {})}
              className="cursor-grab select-none px-1 text-gray-300 dark:text-gray-600 hover:text-content-subtle active:cursor-grabbing"
              title={t('table.reorderHandle')}
              aria-label={t('table.reorderHandle')}
            >
              ⠿
            </span>
          </td>
        )}
        {hasResponsiveToggle && (
          <td className={`relative ${toggleCol} ${cellPy}`} onClick={(e) => e.stopPropagation()}>
            <RowToggle
              open={respExpanded.has(row.id)}
              onToggle={() => toggleResp(row.id)}
              touch={touch === true}
              besideCheckbox={multiSelect}
            />
          </td>
        )}
        {multiSelect && (
          <td
            className={`w-8 ${AUSWAHL_ZELLE_X} ${cellPy} ${
              frozen.checkbox ? 'sticky left-0 z-[1] bg-surface' : ''
            }`}
            onClick={(e) => e.stopPropagation()}
          >
            <input
              type="checkbox"
              checked={row.getIsSelected()}
              onChange={row.getToggleSelectedHandler()}
              className={`h-3.5 w-3.5 ${akzent('haken')}`}
            />
          </td>
        )}
        {row.getVisibleCells().map((cell, zellIndex) => {
          const col = columns.find((c) => c.id === cell.column.id);
          const alignCls = ALIGN_CLASS[col?.align ?? 'left'];
          // Last written by an AI (ADR 0618): one small mark per row, in its first cell.
          const vonKi =
            zellIndex === 0 && (row.original as { _ki?: unknown } | null | undefined)?._ki === true;
          const cellCls =
            typeof col?.cellClassName === 'function'
              ? (col.cellClassName(row.original) ?? '')
              : (col?.cellClassName ?? '');
          const fz = frozenCell(col, false);
          return (
            <td
              key={cell.id}
              // A word longer than its (fixed) column ran into the neighboring cell until here (D34).
              // `break-word` breaks only where overflow would otherwise occur, and unlike `anywhere` does not change
              // the minimum width — “browser decides” measures unchanged (ADR 0297).
              className={`px-[var(--table-cell-px,0.75rem)] ${cellPy} text-content-strong ${CELL_WRAP} ${alignCls} ${cellCls} ${fz.cls}`}
              style={fz.style}
            >
              {col
                ? col.cell(row.original, pageOffset + idx)
                : flexRender(cell.column.columnDef.cell, cell.getContext())}
              {vonKi && (
                <span
                  className="ml-1.5 inline-block rounded bg-amber-100 px-1 align-middle text-[10px] font-medium leading-4 text-amber-800 dark:bg-amber-950/40 dark:text-amber-300"
                  title={t('table.kiWritten')}
                  data-testid="row-ki"
                >
                  {t('common.kiBadge')}
                </span>
              )}
            </td>
          );
        })}
      </tr>
    );
  };

  // The draft row carries the same cells as a data row, so that the columns line up —
  // but without selection, without expanding and without row click: it is not a record yet.
  const draftTr = draftRow ? (
    <tr data-draft-row="" className={`border-b ${akzent('entwurfZeile')}`}>
      {hasResponsiveToggle && <td className={`${toggleCol} ${cellPy}`} />}
      {multiSelect && (
        <td
          className={`w-8 px-3 ${cellPy} ${
            frozen.checkbox ? `sticky left-0 z-[1] ${akzent('entwurfFest')}` : ''
          }`}
        />
      )}
      {table.getVisibleLeafColumns().map((leaf) => {
        const col = columns.find((c) => c.id === leaf.id);
        const fz = frozenCell(col, false, akzent('entwurfFest'));
        return (
          <td
            key={leaf.id}
            className={`px-[var(--table-cell-px,0.75rem)] ${cellPy} align-top text-content-strong ${CELL_WRAP} ${
              ALIGN_CLASS[col?.align ?? 'left']
            } ${fz.cls}`}
            style={fz.style}
          >
            {draftRow.cell(leaf.id)}
          </td>
        );
      })}
    </tr>
  ) : null;

  const renderRow = (row: (typeof rows)[number], idx: number) => {
    const expanded = responsiveDetail(row, pageOffset + idx) ?? renderExpanded?.(row.original);
    const rowNode = canReorder ? (
      <SortableRowSlot
        key={row.id}
        id={row.id}
        render={(sortable) => rowTr(row, idx, undefined, undefined, sortable)}
      />
    ) : (
      rowTr(row, idx)
    );
    return <ExpandableRow key={row.id} expanded={expanded} colCount={colCount} rowNode={rowNode} />;
  };

  /**
   * What this **one** element says differently (ADR 0092). Only what is explicitly set is written
   * — “not set” means inherit, and on exactly that depends whether an app-wide default
   * reaches the existing tables at all.
   */
  const elementVars: Record<string, string> = {};
  if (compact === true) elementVars['--table-row-py'] = '0.25rem';
  if (compact === false) elementVars['--table-row-py'] = '0.5rem';
  if (striped === true) elementVars['--table-zebra'] = 'var(--table-zebra-on)';
  if (striped === false) elementVars['--table-zebra'] = 'transparent';
  if (abschnitt) {
    // Inline, so that it beats the class of an appearance on the same element (`grid` sets a border).
    elementVars['--table-frame'] = 'none';
    elementVars['--table-radius'] = '0px';
    elementVars['--table-shadow'] = 'none';
  }

  return (
    <div
      className={`flex flex-col ${className ?? 'h-full'} ${tableLookClass(look)}`.trim()}
      style={Object.keys(elementVars).length > 0 ? (elementVars as CSSProperties) : undefined}
    >
      {(toolbar || toolbarStart || filterKnopf) && (
        <div
          data-table-bar="top"
          className={
            abschnitt
              ? `flex items-center justify-between gap-2 shrink-0 ${ABSCHNITT_KOPF}`
              : 'flex items-center justify-between gap-2 mb-1.5 shrink-0'
          }
        >
          <div data-bar-end="start" className="flex flex-wrap items-center gap-1.5">
            {toolbarStart}
          </div>
          <div data-bar-end="end" className="flex flex-wrap items-center justify-end gap-1.5">
            {filterKnopf && (
              <button
                type="button"
                data-testid="table-filter-toggle"
                aria-expanded={hasFilterRow}
                aria-label={
                  aktiveFilter > 0
                    ? t('table.filterToggleActive', { count: aktiveFilter })
                    : t('table.filterToggle')
                }
                onClick={() => setFilterOffen((offen) => !offen)}
                className={`${FILTER_KNOPF_CLS} ${touch ? FILTER_KNOPF_TOUCH_CLS : FILTER_KNOPF_TABLET_CLS} ${
                  aktiveFilter > 0
                    ? akzent('zweitKnopf')
                    : 'border-edge text-content-subtle hover:text-content-strong'
                } ${hasFilterRow ? 'bg-[var(--table-hover)]' : ''}`}
              >
                <ListFilter className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                <span>{t('table.filterToggle')}</span>
                {aktiveFilter > 0 && (
                  <span
                    data-testid="table-filter-count"
                    className="min-w-4 rounded-full px-1 text-center text-[10px] font-semibold leading-4 ring-1 ring-current"
                  >
                    {aktiveFilter}
                  </span>
                )}
              </button>
            )}
            {toolbar}
          </div>
        </div>
      )}

      {/* With a fixed column the whole surface carries the opaque base of the fixed cells — otherwise
              the action column stood as a white block on the gray page background (ADR 0197). */}
      {/* Border, rounding, shadow and base come from the appearance (ADR 0202); without it all
              four are “nothing” — the previous state. */}
      <div
        ref={scrollRef}
        className={`flex-1 overflow-auto [border:var(--table-frame,none)] rounded-[var(--table-radius,0px)] [box-shadow:var(--table-shadow,none)] ${hatFesteSpalte(frozen) ? 'bg-surface' : 'bg-[var(--table-bg,transparent)]'}`}
      >
        <DndContext
          sensors={dndSensors}
          accessibility={dndAccessibility}
          collisionDetection={closestCenter}
          onDragEnd={handleDragEnd}
        >
          {/* `table-fixed` is the core of the fix: without it the browser derives the column widths
                  continuously from the content, and every header filter makes the whole table
                  jump. With it the widths that were determined once apply. In the measuring pass of
                  “From the content” the browser calculates by itself once (ADR 0263); filter and
                  draft row are hidden then — their input fields would have a default width of their own
                  and make every column at least that wide. */}
          <table
            ref={tableRef}
            {...(eingeklappteKoepfe ? { 'data-eingeklappt': eingeklappteKoepfe } : {})}
            className={`text-[length:var(--table-font-size,0.875rem)] leading-[var(--table-line-height,1.25rem)] border-collapse [font-variant-numeric:var(--table-num-font,normal)] [&_th:not(:last-child)]:[box-shadow:var(--table-col-shadow,none)] [&_td:not(:last-child)]:[box-shadow:var(--table-col-shadow,none)] ${tableLayoutClass(mode, contentWidths.measuring, fitDataWidth)}`}
            style={fitDataWidth !== undefined ? { width: fitDataWidth } : undefined}
          >
            {/* With column groups a row with merged cells stands above the headers. With
                    `table-fixed` the **first** row determines the widths, though — so the columns carry them
                    themselves then. Without groups everything stays as it was (ADR 0203). */}
            {colGroups.length > 0 && (
              <colgroup>
                {canReorder && <col className="w-7" />}
                {hasResponsiveToggle && <col className={touch ? 'w-12' : 'w-8'} />}
                {multiSelect && <col className="w-8" />}
                {table.getVisibleLeafColumns().map((leaf) => (
                  <col key={leaf.id} style={{ width: columnWidth(leaf) }} />
                ))}
              </colgroup>
            )}
            <thead className="sticky top-0 bg-surface z-10">
              {colGroups.length > 0 && (
                <tr data-column-groups="">
                  {leadCount > 0 && (
                    <th
                      colSpan={leadCount}
                      className="border-b border-[color:var(--table-header-line,var(--edge))] bg-[var(--table-header-bg)]"
                    />
                  )}
                  {groupRuns(
                    table.getVisibleLeafColumns().map((leaf) => leaf.id),
                    colGroups
                  ).map((run, i) => {
                    const g = run.groupId ? colGroups.find((x) => x.id === run.groupId) : undefined;
                    if (!g) {
                      return (
                        <th
                          key={i}
                          colSpan={run.span}
                          className="border-b border-[color:var(--table-header-line,var(--edge))] bg-[var(--table-header-bg)]"
                        />
                      );
                    }
                    const zu = collapsedGroups.has(g.id);
                    const verborgen = g.columns.length - g.keep.length;
                    if (columnGroupLook === 'centered') {
                      const hinweis = zu
                        ? `${t('table.groupExpand')}${verborgen > 0 ? ` (+${verborgen})` : ''}`
                        : t('table.groupCollapse');
                      return (
                        <th
                          key={i}
                          colSpan={run.span}
                          data-column-group={g.id}
                          className="px-[var(--table-cell-px,0.75rem)] py-[var(--table-header-py,0.5rem)] border-b border-x border-[color:var(--table-header-line,var(--edge))] bg-[var(--table-header-bg)] text-center [font-weight:var(--table-header-weight,500)] text-[color:var(--table-header-fg,var(--content-muted))] text-[length:var(--table-header-size,inherit)] [text-transform:var(--table-header-case,none)] [letter-spacing:var(--table-header-tracking,normal)] whitespace-nowrap"
                        >
                          <span className="inline-flex items-center justify-center gap-1.5">
                            {g.title}
                            <button
                              type="button"
                              onClick={() => toggleGroup(g.id)}
                              aria-expanded={!zu}
                              aria-label={hinweis}
                              title={hinweis}
                              className="inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-sm border border-edge-strong bg-surface text-content-muted hover:bg-surface-muted hover:text-content-strong"
                            >
                              {zu ? (
                                <Plus className="h-3 w-3" aria-hidden="true" />
                              ) : (
                                <Minus className="h-3 w-3" aria-hidden="true" />
                              )}
                            </button>
                          </span>
                        </th>
                      );
                    }
                    return (
                      <th
                        key={i}
                        colSpan={run.span}
                        data-column-group={g.id}
                        className="px-[var(--table-cell-px,0.75rem)] py-1 border-b border-x border-[color:var(--table-header-line,var(--edge))] bg-[var(--table-header-bg)] text-left text-xs font-medium text-[color:var(--table-header-fg,var(--content-muted))] whitespace-nowrap"
                      >
                        <button
                          type="button"
                          onClick={() => toggleGroup(g.id)}
                          aria-expanded={!zu}
                          title={zu ? t('table.groupExpand') : t('table.groupCollapse')}
                          className="inline-flex items-center gap-1 hover:opacity-80"
                        >
                          <span aria-hidden="true">{zu ? '▸' : '▾'}</span>
                          {g.title}
                          {zu && verborgen > 0 && (
                            <span className="font-normal opacity-70">+{verborgen}</span>
                          )}
                        </button>
                      </th>
                    );
                  })}
                </tr>
              )}
              {table.getHeaderGroups().map((hg) => (
                <tr key={hg.id}>
                  {canReorder && (
                    <th className={`w-7 px-1 ${titleCellEdge} bg-[var(--table-header-bg)]`} />
                  )}
                  {hasResponsiveToggle && (
                    <th className={`${toggleCol} ${titleCellEdge} bg-[var(--table-header-bg)]`} />
                  )}
                  {multiSelect && (
                    <th
                      className={`w-8 ${AUSWAHL_ZELLE_X} ${titleCellEdge} bg-[var(--table-header-bg)] ${
                        frozen.checkbox ? 'sticky left-0 z-20' : ''
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={table.getIsAllRowsSelected()}
                        onChange={table.getToggleAllRowsSelectedHandler()}
                        className={`h-3.5 w-3.5 ${akzent('haken')}`}
                      />
                    </th>
                  )}
                  {hg.headers.map((header) => {
                    const col = columns.find((c) => c.id === header.column.id);
                    const alignCls = ALIGN_CLASS[col?.align ?? 'left'];
                    const fz = frozenCell(col, true);
                    return (
                      <th
                        key={header.id}
                        {...{ [MEASURE_ATTR]: header.column.id }}
                        className={`relative ${alignCls} px-[var(--table-cell-px,0.75rem)] ${titleCellEdge} bg-[var(--table-header-bg)] [font-weight:var(--table-header-weight,500)] text-[color:var(--table-header-fg,var(--content-muted))] text-[length:var(--table-header-size,inherit)] [text-transform:var(--table-header-case,none)] [letter-spacing:var(--table-header-tracking,normal)] whitespace-nowrap ${fz.cls}`}
                        style={{
                          width: columnWidth(header.column),
                          ...fz.style,
                        }}
                        onDragOver={reorderable ? (e) => e.preventDefault() : undefined}
                        onDrop={reorderable ? () => moveColumn(header.column.id) : undefined}
                        title={beschreibungen[header.column.id]}
                      >
                        <div
                          className={[
                            header.column.getCanSort()
                              ? `cursor-pointer select-none flex items-center gap-1${
                                  alignSortableHeaders
                                    ? ` ${FLEX_ALIGN_CLASS[col?.align ?? 'left']}`
                                    : ''
                                }`
                              : '',
                            reorderable ? 'cursor-grab active:cursor-grabbing' : '',
                            dragCol === header.column.id ? 'opacity-40' : '',
                          ]
                            .filter(Boolean)
                            .join(' ')}
                          onClick={header.column.getToggleSortingHandler()}
                          draggable={reorderable === true}
                          onDragStart={reorderable ? () => setDragCol(header.column.id) : undefined}
                          onDragEnd={reorderable ? () => setDragCol(null) : undefined}
                        >
                          {flexRender(header.column.columnDef.header, header.getContext())}
                          {header.column.getIsSorted() === 'asc' && (
                            <span className="text-content-faint">▲</span>
                          )}
                          {header.column.getIsSorted() === 'desc' && (
                            <span className="text-content-faint">▼</span>
                          )}
                        </div>
                        {resizable && header.column.getCanResize() && (
                          <div
                            onMouseDown={header.getResizeHandler()}
                            onTouchStart={header.getResizeHandler()}
                            onClick={(e) => e.stopPropagation()}
                            className={`absolute right-0 top-0 h-full w-1 cursor-col-resize touch-none select-none ${akzent('spaltenGriff')}`}
                            aria-label={t('table.resizeColumn')}
                          />
                        )}
                      </th>
                    );
                  })}
                </tr>
              ))}
              {/* The filters stand in a row of their own (ADR 0260): this way all headings lie
                      on one line and all filters on the next — even if only some of the
                      columns filter. In the same cell the heading without a filter slipped
                      downward (the cell is vertically centered). */}
              {/* Behind the button (ADR 0639) the fields may use the room: narrow margins and a range
                      one below the other, otherwise “from” and “to” of a date share 90 px. */}
              {hasFilterRow && (
                <tr data-header-filters="">
                  {canReorder && <th className={FILTER_ROW_CELL} />}
                  {hasResponsiveToggle && <th className={FILTER_ROW_CELL} />}
                  {multiSelect && (
                    <th
                      className={`${FILTER_ROW_CELL} ${frozen.checkbox ? 'sticky left-0 z-20' : ''}`}
                    />
                  )}
                  {table.getVisibleLeafColumns().map((leaf) => {
                    const col = columns.find((c) => c.id === leaf.id);
                    const fz = col ? frozenCell(col, true) : { cls: '', style: {} };
                    return (
                      <th
                        key={leaf.id}
                        className={`${FILTER_ROW_CELL} ${
                          filterKnopf ? 'px-1' : 'px-[var(--table-cell-px,0.75rem)]'
                        } font-normal ${fz.cls}`}
                        style={fz.style}
                      >
                        {leaf.getCanFilter() && (
                          <HeaderFilter
                            column={leaf}
                            filter={col?.filter ?? { type: 'text' }}
                            selectValues={selectOptions[leaf.id] ?? []}
                            inputClassName={`${touch ? FILTER_INPUT_TOUCH_CLS : FILTER_INPUT_CLS} ${
                              filterKnopf ? '!px-1' : ''
                            } ${akzent('fokusFilter')}`}
                            wrapRange={filterKnopf}
                          />
                        )}
                      </th>
                    );
                  })}
                </tr>
              )}
              {hasHeaderAggregate && (
                <tr>
                  {canReorder && (
                    <th className="border-b border-[color:var(--table-header-line,var(--edge))] bg-[var(--table-header-bg)]" />
                  )}
                  {hasResponsiveToggle && (
                    <th className="border-b border-[color:var(--table-header-line,var(--edge))] bg-[var(--table-header-bg)]" />
                  )}
                  {multiSelect && (
                    <th className="border-b border-[color:var(--table-header-line,var(--edge))] bg-[var(--table-header-bg)]" />
                  )}
                  {table.getVisibleLeafColumns().map((leaf) => {
                    const col = columns.find((c) => c.id === leaf.id);
                    const fz = col ? frozenCell(col, true) : { cls: '', style: {} };
                    const content =
                      col?.headerAggregate !== undefined && col.accessor !== undefined
                        ? aggregateCell(
                            col,
                            col.headerAggregate,
                            aggregateFor(col, col.headerAggregate, headerValues)
                          )
                        : null;
                    return (
                      <th
                        key={leaf.id}
                        className={`px-[var(--table-cell-px,0.75rem)] py-1 border-b border-[color:var(--table-header-line,var(--edge))] bg-[var(--table-header-bg)] text-xs font-medium text-[color:var(--table-header-fg,var(--content-muted))] ${
                          ALIGN_CLASS[col?.align ?? 'left']
                        } ${fz.cls}`}
                        style={fz.style}
                      >
                        {content}
                      </th>
                    );
                  })}
                </tr>
              )}
            </thead>
            <tbody>
              {/* With an empty stock there is no “bottom” — the draft then always stands on top. */}
              {draftTr && (draftRow?.position !== 'bottom' || rows.length === 0) && draftTr}
              {rows.length === 0 ? (
                // The draft replaces the empty message: “Keine Daten” (no data) next to an open input
                // would be a contradiction — and the empty table is the case in which you create.
                draftTr || leereFolgeseite ? null : (
                  <tr>
                    {leerSicht === null ? (
                      <td colSpan={colCount} className="px-3 py-10 text-center text-content-faint">
                        {emptyContent ?? emptyText ?? t('table.noData')}
                      </td>
                    ) : (
                      // Overwide (A6): as wide as the slice, pinned to its left edge —
                      // otherwise the text stood in the middle of the whole table, out of sight.
                      <td colSpan={colCount} className="p-0 text-content-faint">
                        <div
                          data-leer-sicht=""
                          className="sticky left-0 px-3 py-10 text-center"
                          style={{ width: leerSicht }}
                        >
                          {emptyContent ?? emptyText ?? t('table.noData')}
                        </div>
                      </td>
                    )}
                  </tr>
                )
              ) : canVirtualize ? (
                <>
                  {virtualPadTop > 0 && (
                    <tr style={{ height: virtualPadTop }}>
                      <td colSpan={colCount} className="p-0" />
                    </tr>
                  )}
                  {virtualRows.map((vi) =>
                    rowTr(rows[vi.index]!, vi.index, rowVirtualizer.measureElement, vi.index)
                  )}
                  {virtualPadBottom > 0 && (
                    <tr style={{ height: virtualPadBottom }}>
                      <td colSpan={colCount} className="p-0" />
                    </tr>
                  )}
                </>
              ) : groups ? (
                groups.map(({ key, items }) => {
                  const open = (groupStartOpen !== false) !== toggledGroups.has(key);
                  return (
                    <Fragment key={key}>
                      <tr
                        onClick={() =>
                          setToggledGroups((prev) => {
                            const next = new Set(prev);
                            if (next.has(key)) next.delete(key);
                            else next.add(key);
                            return next;
                          })
                        }
                        className="bg-[var(--table-group-bg,var(--table-header-bg))] border-b border-edge cursor-pointer hover:bg-surface-muted transition-colors"
                      >
                        {hasResponsiveToggle && <td />}
                        {multiSelect && <td />}
                        {table.getVisibleLeafColumns().map((leaf) => {
                          const col = columns.find((c) => c.id === leaf.id);
                          const traegtBeschriftung = leaf.id === beschriftungsSpalte;
                          if (!col)
                            return (
                              <td
                                key={leaf.id}
                                className="px-[var(--table-cell-px,0.75rem)] py-1.5"
                              />
                            );
                          const alignCls = ALIGN_CLASS[col.align ?? 'left'];
                          const fz = frozenCell(
                            col,
                            true,
                            'bg-[var(--table-group-bg,var(--table-header-bg))]'
                          );
                          let content: ReactNode = null;
                          if (traegtBeschriftung) {
                            content = (
                              <span className="inline-flex items-center gap-1.5 font-medium text-content-strong">
                                <span className="text-content-faint">{open ? '▾' : '▸'}</span>
                                {key === '' ? '—' : key}
                                <span className="text-xs font-normal text-content-faint">
                                  ({items.length})
                                </span>
                              </span>
                            );
                          } else if (col.footer !== undefined && col.accessor !== undefined) {
                            const value = aggregate(
                              items.map(({ row }) => col.accessor!(row.original)),
                              col.footer
                            );
                            content = col.footerCell
                              ? col.footerCell(value)
                              : value === null
                                ? ''
                                : value.toLocaleString(locale, {
                                    maximumFractionDigits: col.footer === 'count' ? 0 : 2,
                                  });
                          }
                          return (
                            <td
                              key={col.id}
                              className={`px-[var(--table-cell-px,0.75rem)] py-1.5 text-content-muted ${alignCls} ${fz.cls}`}
                              style={fz.style}
                            >
                              {content}
                            </td>
                          );
                        })}
                      </tr>
                      {open && items.map(({ row, idx }) => renderRow(row, idx))}
                    </Fragment>
                  );
                })
              ) : canReorder ? (
                <SortableContext
                  items={rows.map((r) => r.id)}
                  strategy={verticalListSortingStrategy}
                >
                  {rows.map((row, idx) => renderRow(row, idx))}
                </SortableContext>
              ) : (
                rows.map((row, idx) => renderRow(row, idx))
              )}
              {draftTr && draftRow?.position === 'bottom' && rows.length > 0 && draftTr}
            </tbody>
            {hasFooter && (
              <tfoot>
                <tr>
                  {canReorder && (
                    <td className="border-t border-[color:var(--table-header-line,var(--edge))] bg-[var(--table-header-bg)]" />
                  )}
                  {hasResponsiveToggle && (
                    <td className="border-t border-[color:var(--table-header-line,var(--edge))] bg-[var(--table-header-bg)]" />
                  )}
                  {multiSelect && (
                    <td className="border-t border-[color:var(--table-header-line,var(--edge))] bg-[var(--table-header-bg)]" />
                  )}
                  {table.getVisibleLeafColumns().map((leaf) => {
                    const col = columns.find((c) => c.id === leaf.id);
                    if (!col)
                      return (
                        <td
                          key={leaf.id}
                          className="border-t border-[color:var(--table-header-line,var(--edge))] bg-[var(--table-header-bg)]"
                        />
                      );
                    const alignCls = ALIGN_CLASS[col.align ?? 'left'];
                    const fz = frozenCell(col, true);
                    let content: ReactNode = null;
                    if (col.footer !== undefined && col.accessor !== undefined) {
                      content = aggregateCell(
                        col,
                        col.footer,
                        aggregateFor(col, col.footer, footerValues)
                      );
                    }
                    return (
                      <td
                        key={col.id}
                        className={`px-[var(--table-cell-px,0.75rem)] py-1.5 border-t border-[color:var(--table-header-line,var(--edge))] bg-[var(--table-header-bg)] font-medium text-[color:var(--table-header-fg,var(--content-muted))] ${alignCls} ${fz.cls}`}
                        style={fz.style}
                      >
                        {content}
                      </td>
                    );
                  })}
                </tr>
              </tfoot>
            )}
          </table>
        </DndContext>
      </div>

      {(hasPager || footerStart || footerEnd) && (
        <div
          data-table-bar="bottom"
          className={`flex flex-wrap items-center justify-between gap-2 ${abschnitt ? 'px-[var(--table-cell-px,0.75rem)]' : 'px-3'} py-2 border-t border-[var(--table-row-line)] text-xs text-content-subtle shrink-0`}
        >
          <div data-bar-end="start" className="flex flex-wrap items-center gap-2">
            {footerStart}
            {hasPager && (
              <span>
                {manualServer && filteredCount < 0
                  ? // Unknown total (B3): range without a grand total — not “3–2” on an empty
                    // following page that immediately leads back to the last page with data.
                    leereFolgeseite
                    ? ''
                    : t('table.rangeUnknown', {
                        from: pageOffset + 1,
                        to: pageOffset + data.length,
                      })
                  : filteredCount === 0
                    ? t('table.entriesZero')
                    : t('table.range', {
                        from:
                          table.getState().pagination.pageIndex *
                            table.getState().pagination.pageSize +
                          1,
                        to: Math.min(
                          (table.getState().pagination.pageIndex + 1) *
                            table.getState().pagination.pageSize,
                          filteredCount
                        ),
                        total: filteredCount,
                      })}
              </span>
            )}
          </div>
          <div data-bar-end="end" className="flex flex-wrap items-center justify-end gap-1.5">
            {footerEnd}
            {hasPager && (
              <div className={`flex ${touch ? 'gap-2' : 'gap-1'}`}>
                <button
                  type="button"
                  data-testid="table-page-prev"
                  aria-label={t('table.previousPage')}
                  onClick={() => table.previousPage()}
                  disabled={!table.getCanPreviousPage()}
                  className={`${touch ? 'min-h-11 min-w-11 px-3' : 'px-2 py-1'} border border-edge rounded hover:bg-[var(--table-hover)] disabled:opacity-40`}
                >
                  ‹
                </button>
                <button
                  type="button"
                  data-testid="table-page-next"
                  aria-label={t('table.nextPage')}
                  onClick={() => table.nextPage()}
                  disabled={!table.getCanNextPage()}
                  className={`${touch ? 'min-h-11 min-w-11 px-3' : 'px-2 py-1'} border border-edge rounded hover:bg-[var(--table-hover)] disabled:opacity-40`}
                >
                  ›
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}

/**
 * One base for **all** filter fields (ADR 0260). Before, the choice filters carried `bg-surface`
 * and the input fields (text, range) a transparent base — on the tinted header there were then
 * two different surfaces side by side. An appearance can set the base via the token.
 */
const FILTER_INPUT_CLS =
  'w-full h-6 px-2 py-0 text-xs border border-edge rounded font-normal bg-[var(--table-filter-bg,var(--surface))] focus:outline-none focus:ring-1';

/**
 * The same filter fields in finger size (ADR 0410, physio demo PH9): with `options.touch` they stayed
 * 24 px high while buttons and arrows of the table grew. 44 px, as in the card view.
 */
const FILTER_INPUT_TOUCH_CLS =
  'w-full h-11 px-2 py-0 text-sm border border-edge rounded font-normal bg-[var(--table-filter-bg,var(--surface))] focus:outline-none focus:ring-2';

/**
 * The “Filter” button of the collapsed filter row (ADR 0476) — shape like the other buttons of the
 * bar. On the tablet (under 1024 px or operated by finger) at least 44 × 44 px, even without
 * `touch`: otherwise the one way to the filters would be a too-small target (view finding `kleines_ziel`).
 */
// The filter button exists only from generation 2 on (ADR 0476); it rounds like every control
// (`--bedienelement-rundung`, “weich” (soft) 10 px — ADR 0488). Without a set token 4 px like `rounded`.
const FILTER_KNOPF_CLS =
  'inline-flex items-center justify-center gap-1 rounded-[var(--bedienelement-rundung,4px)] border px-2 py-1 text-xs transition-colors';
const FILTER_KNOPF_TABLET_CLS =
  'max-lg:min-h-11 max-lg:min-w-11 max-lg:px-3 pointer-coarse:min-h-11 pointer-coarse:min-w-11 pointer-coarse:px-3';
const FILTER_KNOPF_TOUCH_CLS = 'min-h-11 min-w-11 px-3 text-sm';

/**
 * Side padding of the selection column (32 px, `leadWidth`). On the tablet `index.css` draws the checkbox
 * as a 20 px box in a 44 px target (BA13); with 6 px instead of 12 px it stands centered in the unchanged column.
 */
const AUSWAHL_ZELLE_X = 'px-3 max-lg:px-1.5 pointer-coarse:px-1.5';

/** Cell of the filter row: no spacing on top (that stands under the heading), line at the bottom. */
const FILTER_ROW_CELL =
  'pt-0 pb-[var(--table-header-py,0.5rem)] align-top border-b border-[color:var(--table-header-line,var(--edge))] bg-[var(--table-header-bg)]';

/** What a draggable row needs from dnd-kit — as a render prop, because hooks must not go in loops. */
interface SortableRowProps {
  setNodeRef: (el: HTMLElement | null) => void;
  style: CSSProperties;
  handleProps: Record<string, unknown>;
  isDragging: boolean;
}

/**
 * Wraps a table row in `useSortable`. The movement is restricted to the **Y axis**
 * by taking over only `translateY`: dragging a table row sideways makes no
 * sense, and taking on another dependency (`@dnd-kit/modifiers`) for it would be disproportionate for this one
 * line of code — every new library costs license review and maintenance.
 */
function SortableRowSlot({
  id,
  render,
}: {
  id: string;
  render: (props: SortableRowProps) => ReactNode;
}) {
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id,
  });
  const style: CSSProperties = {
    transform: transform ? `translate3d(0, ${transform.y}px, 0)` : undefined,
    transition,
    ...(isDragging ? { position: 'relative', zIndex: 2, opacity: 0.85 } : {}),
  };
  return (
    <>{render({ setNodeRef, style, handleProps: { ...attributes, ...listeners }, isDragging })}</>
  );
}

/**
 * From which width on a field of a range filter shows its whole value — measured in Chromium at both
 * font sizes, native picker included. Never wider than its place, so that nothing leaves a narrow column.
 */
const RANGE_FIELD_MIN = {
  number: 'min-w-[min(100%,5rem)]',
  time: 'min-w-[min(100%,6rem)]',
  date: 'min-w-[min(100%,7.5rem)]',
  datetime: 'min-w-[min(100%,12rem)]',
} as const;

/**
 * Typed header filter: free text, select (distinct/static values), number or date range.
 * The card view (ADR 0397) presents the same filters above the cards — with its own field class in
 * finger size instead of the 24 px of the table header.
 */
export function HeaderFilter<T>({
  column,
  filter,
  selectValues,
  inputClassName,
  wrapRange = false,
}: {
  column: Column<T, unknown>;
  filter: DataTableColumnFilter;
  selectValues: DataTableFilterOption[];
  /** Without it the filter field of the table header including focus in the accent (ADR 0475). */
  inputClassName?: string;
  /**
   * The two fields of a range stand below each other where they do not fit side by side (ADR 0639). Off
   * in a filter row that is always there: it would make every table header taller for good.
   */
  wrapRange?: boolean;
}) {
  const { t } = useTranslation();
  const akzent = useAkzent();
  const feldKlasse = inputClassName ?? `${FILTER_INPUT_CLS} ${akzent('fokusFilter')}`;

  switch (filter.type) {
    case 'select': {
      const current = (column.getFilterValue() as string | undefined) ?? '';
      if (filter.searchable) {
        return (
          <SearchableSelect
            options={selectValues}
            value={current}
            onChange={(v) => column.setFilterValue(v === '' ? undefined : v)}
            className={feldKlasse}
            allowEmpty
            emptyLabel={t('table.filterAll')}
            placeholder={t('table.filterAll')}
          />
        );
      }
      return (
        <select
          value={current}
          onChange={(e) =>
            column.setFilterValue(e.target.value === '' ? undefined : e.target.value)
          }
          className={feldKlasse}
        >
          <option value="">{t('table.filterAll')}</option>
          {selectValues.map((o) => (
            <option key={o.value} value={o.value}>
              {o.label}
            </option>
          ))}
        </select>
      );
    }

    case 'boolean': {
      const current = (column.getFilterValue() as string | undefined) ?? '';
      return (
        <select
          value={current}
          onChange={(e) =>
            column.setFilterValue(e.target.value === '' ? undefined : e.target.value)
          }
          className={feldKlasse}
        >
          <option value="">{t('table.filterAll')}</option>
          <option value="true">{t('table.filterYes')}</option>
          <option value="false">{t('table.filterNo')}</option>
        </select>
      );
    }

    case 'multiselect': {
      // A drop-down with check marks (ADR 0260) instead of the native multi list: that one stood with
      // two to four visible rows in the header and made it as tall as no other filter.
      const chosen = (column.getFilterValue() as string[] | undefined) ?? [];
      return (
        <MultiSelectFilter
          options={selectValues}
          value={chosen}
          onChange={(next) => column.setFilterValue(next.length === 0 ? undefined : next)}
          className={feldKlasse}
        />
      );
    }

    case 'number':
    case 'date':
    case 'datetime':
    case 'time': {
      const inputType =
        filter.type === 'number'
          ? 'number'
          : filter.type === 'datetime'
            ? 'datetime-local'
            : filter.type === 'time'
              ? 'time'
              : 'date';
      const value = (column.getFilterValue() as RangeValue | undefined) ?? [undefined, undefined];
      const fieldWidth = wrapRange ? `flex-1 ${RANGE_FIELD_MIN[filter.type]}` : 'min-w-0';
      return (
        <div className={wrapRange ? 'flex flex-wrap gap-1' : 'flex gap-1'}>
          <input
            type={inputType}
            value={value[0] ?? ''}
            onChange={(e) => setRangeBound(column, 0, e.target.value)}
            placeholder={t('table.filterFrom')}
            className={`${feldKlasse} ${fieldWidth}`}
          />
          <input
            type={inputType}
            value={value[1] ?? ''}
            onChange={(e) => setRangeBound(column, 1, e.target.value)}
            placeholder={t('table.filterTo')}
            className={`${feldKlasse} ${fieldWidth}`}
          />
        </div>
      );
    }

    default:
      return (
        <input
          value={(column.getFilterValue() as string | undefined) ?? ''}
          onChange={(e) => column.setFilterValue(e.target.value)}
          placeholder={t('table.filter')}
          className={feldKlasse}
        />
      );
  }
}

/** A data row plus its optional expanded sub-row (renders nothing extra when collapsed). */
function ExpandableRow({
  rowNode,
  expanded,
  colCount,
}: {
  rowNode: ReactNode;
  expanded: ReactNode;
  colCount: number;
}) {
  return (
    <>
      {rowNode}
      {expanded ? (
        <tr>
          <td colSpan={colCount} className="p-0">
            {expanded}
          </td>
        </tr>
      ) : null}
    </>
  );
}

/**
 * Layout classes of the table per mode (ADR 0081, 0263). The classes stand literally here, so that
 * Tailwind finds them at build time.
 */
/** Same columns with the same widths — then the old state stays and nothing recalculates. */
function gleicheBreiten(a: Record<string, number>, b: Record<string, number>): boolean {
  const ka = Object.keys(a);
  return ka.length === Object.keys(b).length && ka.every((k) => a[k] === b[k]);
}

export function tableLayoutClass(
  mode: TableLayoutMode,
  measuring: boolean,
  fitDataWidth: number | undefined
): string {
  if (mode === 'auto') return 'w-full';
  if (mode === 'fitColumns') return 'w-full table-fixed';
  // `fitData` and `fill` (ADR 0457) both measure; afterwards the table carries its width inline.
  if (measuring) {
    return 'w-max table-auto [&_tr[data-header-filters]]:hidden [&_tr[data-draft-row]]:hidden';
  }
  // Measured, but a width is missing (e.g. a header cell could not be found): automatic.
  return fitDataWidth !== undefined ? 'table-fixed' : 'w-full';
}

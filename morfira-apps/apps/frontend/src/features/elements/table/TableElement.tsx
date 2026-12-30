import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useNavigate } from '@tanstack/react-router';
import { useTranslation } from 'react-i18next';
import {
  addRowInputs,
  impliedAddRowValues,
  planAddRow,
  type AddRowMode,
  type EditInputType,
  type RowPersonRule,
  type SchemaFieldRef,
} from '@morfira/builder-shared';
import { useFormatLocale } from '../../../lib/format-locale.js';
import Icon from '../../icons/Icon.js';
import { api } from '../../../lib/api-client.js';
import { apiErrorLine } from '../../../lib/api-error-text.js';
import { useNotificationsStore } from '../../notifications/notifications-store.js';
import { usePageContext } from '../../page-context/use-page-context.js';
import { usePageValuesVersion, useResolvedTemplate } from '../../page-context/use-element-value.js';
import { useReloadContext } from '../../page-viewer/reload-context.js';
import ConfirmDialog from '../../shared/ConfirmDialog.js';
import { executeElementAction, runElementServerActionDetailed } from '../element-action.js';
import type { ElementProps } from '../registry.js';
import AddRowModal from './AddRowModal.js';
import CardList, { cardSlots } from './CardList.js';
import type { AggregateKind } from './aggregates.js';
import {
  canRunBuiltin,
  getBuiltinTableAction,
  isBuiltinTarget,
  tableWriteCollection,
  type BuiltinActionInput,
} from './builtin-actions.js';
import './builtin-actions-record.js';
import { computeValue, type ComputedExpr } from './computed.js';
import DataTable, {
  type DataTableColumn,
  type DataTableColumnFilter,
  type DataTableFilterOption,
  type ServerTableState,
} from './DataTable.js';
import { createCellEditSession } from './cell-edit-session.js';
import EditableCell from './EditableCell.js';
import {
  cellText,
  formatCell,
  formatDatetime,
  formatMoney,
  type FormatterDef,
} from './formatters.js';
import { matchRowFormat, type RowFormatRule } from './row-format.js';
import ElementTitle from '../ElementTitle.js';
import ElementGearSlot from '../ElementGearSlot.js';
import { Abschnittskarte, useAbschnittskarte, useAufKarteMitInnenabstand } from '../abschnitt.js';
import EmptyState, { emptyReason } from '../EmptyState.js';
import EditInput from './EditInput.js';
import RowToggle from './RowToggle.js';
import {
  actionPresentation,
  normalizeConfirm,
  resolveActionForRow,
  resolveHeaderParams,
  resolveConfirmForRow,
  rulesPass,
  rulesPassAll,
  splitByPlacement,
  withOwnReload,
  type ConfirmTexts,
  type TableActionDef,
} from './table-actions.js';
import {
  buildRowParams,
  ereignisVorbelegung,
  initialCreateValues,
  isCellEditable,
  isCreateField,
  isSelectLike,
  lacksOwnOptions,
  optionsFromValue,
  presetCreateValues,
  typedEditValue,
  validateEditValue,
  withSchemaOptions,
  withSchemaReferences,
  writtenField,
  type AddRowField,
  type OptionsSourceDef,
  type RuntimeEdit,
  type SaveOutcome,
} from './table-edit.js';
import { saveFailureLine } from './cell-save-problem.js';
import {
  actionsColumnWidth,
  bleibtSchmal,
  naturalWidth,
  type ActionButtonShape,
} from './column-layout.js';
import { computeReorderWrites } from './row-reorder.js';
import { columnGroupLook, resolveColumnGroups, type ColumnGroupDef } from './column-groups.js';
import { buildTableCsv } from './table-csv.js';
import { clearTableLayout, saveTableLayout, type TableLayout } from './table-layout.js';
import { useServerFilterValues } from './use-server-filter-values.js';
import {
  quellenBezug,
  quellenElemente,
  toServerFilters,
  useSeitenNachNachladen,
  useServerRows,
} from './use-server-rows.js';
import { useSseRows } from './use-sse-rows.js';
import { recordKeyRowId } from './row-identity.js';
import { ergaenzendeRangfolge, vorgabeRangfolge } from './responsive-columns.js';
import { akzentStelle, useAkzent } from '../akzent.js';
import { useOptikGeneration } from '../../shell/optik-generation.js';

type Row = Record<string, unknown>;

interface ColumnDef {
  field: string;
  title: string;
  width?: number;
  align?: 'left' | 'right' | 'center';
  visible?: boolean;
  sortable?: boolean;
  /** Legacy shorthand for `filter: { type: 'text' }`. */
  headerFilter?: boolean;
  filter?: ColumnFilterDef;
  footer?: AggregateKind;
  /** Header aggregate (E3) — the same calculation as `footer`, only above the table. */
  headerAggregate?: AggregateKind;
  /** Declarative computed column — the value is derived from other row fields. */
  computed?: ComputedExpr;
  formatter?: FormatterDef;
  /** Inline-edit config; active only together with `options.editing.saveActionId`. */
  edit?: RuntimeEdit;
  /** Conditional cell styling — rules evaluated against the row set the cell's classes. */
  cellFormat?: RowFormatRule[];
  /** Freeze this column to the left/right edge while the table scrolls horizontally. */
  frozen?: 'left' | 'right';
  /** Responsive collapse candidate — higher value collapses first when the table is too narrow. */
  responsivePriority?: number;
  /** Explanation of the column as a tooltip on the header — for terms that a heading cannot capture. */
  description?: string;
}

/**
 * The column filter of the configuration. Compared with the building-block type, `optionsSource` is added:
 * the choice values of a `select` filter from **another page element**, in the same form
 * as the choice values of an input field (`edit.optionsSource`).
 *
 * Without it there were only two ways, and both are unsuitable for maintained master data: a value list
 * typed into the editor that is outdated at the next new status — or the derivation from the
 * loaded rows, which in server-side operation knows only the values of the current page and then
 * offers exactly the choice that is already visible anyway.
 */
interface ColumnFilterDef extends DataTableColumnFilter {
  optionsSource?: OptionsSourceDef;
}

interface RowClickDef {
  type: 'navigate' | 'emit_event';
  url?: string;
  eventName?: string;
  params?: Record<string, string>;
}

/**
 * How a new row is captured. Three ways, because “create an entry” can be three different
 * operations:
 *
 * - `dialog` (default, the previous behavior): a window with the create columns one below the other —
 *   the calm normal case, good for many fields and long labels.
 * - `inline`: a draft row in the table itself — fast successive capture, without a
 *   window covering the existing data the input is compared with.
 * - `page`: the table navigates to a **page of its own**, on which the builder assembles the capture from
 *   arbitrary elements. For everything that needs more than field-per-column
 *   (explanatory texts, sections, previews, several collections in one step).
 *
 * What the first two ask for beyond the columns, `planAddRow` says (ADR 0641): a required field of
 * the data model that nobody configured is asked for as well — in the window, because the draft row
 * has no cell for it.
 */
interface AddRowConfig {
  mode?: AddRowMode;
  /** dialog/inline: the target that writes the record (own action or standard action). */
  actionId?: number;
  builtin?: string;
  /** dialog: title of the window. */
  title?: string;
  /** page: target address, token-capable (`/${app.APP_SLUG}/erfassen?kunde=${params.KUNDE}`). */
  url?: string;
  /** inline: where the draft row appears (default: top). */
  position?: 'top' | 'bottom';
  /** Label of the button in the toolbar (default: “Neue Zeile” (new row)). */
  label?: string;
  /**
   * Remote control (ADR 0494, A7): a `custom` event of this name on the bus opens the
   * capture like the own button — sent by the main action of the page header, a button or
   * a UI rule (`emit_event`). Fields of the payload sent along prefill create fields of the
   * same name.
   */
  openEvent?: string;
  /** `false`: no own button in the bar — only the event opens the capture (A7). */
  showButton?: boolean;
}

interface TableOptions {
  pagination?: boolean;
  pageSize?: number;
  exportCsv?: boolean;
  striped?: boolean;
  compact?: boolean;
  /** For tablet (ADR 0390): big row buttons, at least 44 px high. */
  touch?: boolean;
  /** Rows as cards (ADR 0392) — title, badges, fields, big buttons; for counter and tablet. */
  cards?: boolean;
  /** Column for the card title; without it the first column. */
  cardTitle?: string;
  /** Columns as badges at the top right (status, due date). */
  cardBadges?: string[];
  /** Columns as “label: value” on the card; without it all remaining ones. */
  cardFields?: string[];
  /** `'multi'` shows a checkbox column; truthy values select on row click. */
  selectable?: boolean | 'highlight' | 'single' | 'multi';
  initialSort?: { column: string; dir?: 'asc' | 'desc' }[];
  /** Per-row action buttons, rendered in a trailing actions column. */
  rowActions?: TableActionDef[];
  /** Freeze the trailing row-actions column to the right edge while scrolling horizontally. */
  frozenActions?: boolean;
  /** Toolbar action buttons; `bulk: true` requires a row selection. */
  headerActions?: TableActionDef[];
  /** Overrides the default row-click behaviour (selection). */
  onRowClick?: RowClickDef;
  /**
   * The table never writes by itself (ADR 0013): saving a cell and “Neue Zeile” (new row) run via a
   * **chosen** action — either a self-built one (`…ActionId`) or a standard action
   * (`…Builtin`, actionless record store path as with the `record-form` element). If both are set,
   * the standard action wins (`isBuiltinTarget`).
   */
  editing?: {
    saveActionId?: number;
    saveBuiltin?: string;
    addRow?: AddRowConfig;
    /**
     * Write target of the standard actions if the table does **not** read from a `record` source
     * (ADR 0228): reading is done via SQL, writing into this table of the data model. For that the rows
     * must bring their `record_key` along.
     */
    targetCollection?: string;
  };
  /** Conditional row styling — rules evaluated per row set the row's classes (e.g. overdue → red). */
  rowFormat?: RowFormatRule[];
  /** Collapsible groups by column field (disables pagination). */
  groupBy?: string;
  groupStartOpen?: boolean;
  /** Row fields shown in an expandable detail panel (leading ▸ column). */
  detailFields?: string[];
  /** JSON export button; CSV/JSON share `exportFormatted` and `exportFileName`. */
  exportJson?: boolean;
  /** XLSX export (E4) — generated server-side, because the library lives there. */
  exportXlsx?: boolean;
  /** Export money/datetime columns formatted instead of raw. */
  exportFormatted?: boolean;
  /** Export file name without extension; supports `${...}` page tokens. */
  exportFileName?: string;
  /** One of the ten appearances (ADR 0202) — token assignment on the wrapper, `striped`/`compact` win. */
  look?: string;
  /** Column groups with a collapse button (ADR 0203) — title, columns, “stays visible”, initially closed. */
  columnGroups?: ColumnGroupDef[];
  /** Shape of the group row (ADR 0263): `compact` (default) or `centered`. */
  columnGroupLook?: string;
  /** Choice filters offer only values that occur under the other filters (ADR 0260). */
  dependentFilters?: boolean;
  /** Persist user layout (sorting, hidden columns, widths, order) in localStorage per element. */
  layoutPersist?: boolean;
  /** Let users resize columns by dragging the border (widths persist with layoutPersist). */
  resizableColumns?: boolean;
  /** Let users reorder columns by dragging the header (order persists with layoutPersist). */
  reorderableColumns?: boolean;
  /** Collapse low-priority columns into an expandable detail row when the table is too narrow. */
  responsive?: boolean;
  /** Virtualize rows for large datasets (renders only the visible window; no pagination/grouping). */
  virtualized?: boolean;
  /**
   * How the column widths are determined (ADR 0081, `fill` ADR 0457). Without it: `fitData`, from
   * appearance generation 2 on `fill` (ADR 0476).
   */
  layoutMode?: 'fitData' | 'fill' | 'fitColumns' | 'auto';
  /**
   * The filter row in the header (ADR 0476): `open` is always there, `collapsed` behind the “Filter” button.
   * Without it: generation 1 `open`, from generation 2 `collapsed`.
   */
  filterRow?: 'open' | 'collapsed';
  /**
   * Paging bar even if all rows fit on one page (ADR 0476). From generation 2 on it is otherwise
   * omitted then; in generation 1 it is always there anyway.
   */
  pagerAlways?: boolean;
  /**
   * Reorder rows by dragging (ADR 0074). `field` is the column that holds the position;
   * writing is done via a standard action on the record store — here too the table does not
   * write by itself (ADR 0013).
   */
  rowReorder?: { field?: string; builtin?: string; actionId?: number };
  /** Server-side paging/sorting/filtering for large local-SQL data sources (opt-in). */
  serverMode?: boolean;
  /** Tokens that must resolve before the table loads meaningfully, e.g. ["params.SITE"]. */
  pendingParams?: string[];
  /** Message shown while `pendingParams` are unresolved. */
  pendingParamsMessage?: string;
  /**
   * Custom text if the source has **returned nothing**.
   *
   * The empty state is the moment when someone needs an explanation: an empty table
   * does not say what would stand here and how it gets there. The default text explains the
   * mechanics (“queried, nothing returned”), not the matter — “Noch kein Budget. Ein Budget
   * begrenzt die Kosten je Tag; ‚Neues Budget' legt eines an.” (No budget yet. A budget
   * limits the costs per day; “New budget” creates one.) explains it.
   *
   * Deliberately applies ONLY to `no-rows`: if the data source is missing, that is a build error, and a
   * friendly domain text would cover it up.
   */
  emptyText?: string;
}

interface TableConfig {
  /**
   * Heading in the element (O12).
   *
   * The field stood in eight configurations of the console bundle and was **never rendered** — whoever
   * wanted a heading put a `markdown` element next to it. That is one more element in the
   * layout, one more line of height and one more reference that can slip when reordering.
   */
  title?: string;
  columns: ColumnDef[];
  options?: TableOptions;
}

/**
 * The column filter as the table building block expects it: `optionsSource` is a setting of the
 * editor and becomes the resolved `options` here — passed through it would burden the building block with
 * a field that is none of its business.
 */
function resolveColumnFilter(
  configured: ColumnFilterDef,
  resolved: DataTableFilterOption[] | undefined
): DataTableColumnFilter {
  const base: DataTableColumnFilter = {
    type: configured.type,
    ...(configured.searchable ? { searchable: true } : {}),
    ...(configured.options ? { options: configured.options } : {}),
  };
  return resolved ? { ...base, options: resolved } : base;
}

/** Raw (pre-formatter) cell value of a column — row field or computed expression. */
function columnValue(row: Row, col: ColumnDef): unknown {
  return col.computed ? computeValue(col.computed, row, col.field) : row[col.field];
}

const ROW_ACTION_CLS: Record<string, string> = {
  default:
    'text-gray-500 dark:text-gray-400 hover:bg-gray-100 dark:hover:bg-gray-700 hover:text-gray-700 dark:hover:text-gray-200',
  // The next step (ADR 0392) — in the accent color of the app like the primary button (ADR 0395).
  primary: 'bg-[var(--app-accent,#2563eb)] text-[var(--accent-contrast,#fff)] hover:opacity-90',
  danger: 'text-red-600 dark:text-red-400 hover:bg-red-50 dark:hover:bg-red-950/40',
};

const HEADER_ACTION_CLS: Record<string, string> = {
  default:
    'text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 border-gray-200 dark:border-gray-700',
  // primary: surface with its own border per generation — role `kopfAktion` in `akzent.ts` (ADR 0543).
  danger:
    'text-red-600 dark:text-red-400 hover:text-red-700 dark:hover:text-red-300 border-red-200 dark:border-red-900',
};

/** Columns whose cell is already a badge itself — the card puts no second one around it. */
function ownBadgeFields(cols: readonly ColumnDef[]): Set<string> {
  return new Set(
    cols
      .filter((c) => c.formatter?.type === 'badge' || c.formatter?.type === 'traffic')
      .map((c) => c.field)
  );
}

/** Stable empty fallbacks so `?? []` doesn't invalidate the columns memo every render. */
const NO_ACTIONS: TableActionDef[] = [];
const NO_FIELDS: string[] = [];

/**
 * Wait time between the last selection change and reloading dependent elements. When clicking
 * through a multi-select, every check mark would otherwise start a load of its own; short
 * enough that a single click takes effect immediately.
 */
const SELECTION_RELOAD_DEBOUNCE_MS = 250;

export default function TableElement({
  element,
  initialData,
  appId,
  pageId,
  layout,
}: ElementProps) {
  const { t } = useTranslation();
  // Accent of the app from appearance generation 2 on (ADR 0475): bar “Neue Zeile”, draft row, column menu,
  // and the formatters of the cells (link, progress) via `FormatCtx.generation`.
  const akzent = useAkzent();
  const optikGeneration = useOptikGeneration();
  // Table defaults from appearance generation 2 on (ADR 0476): fill width, an empty table no wider
  // than its element, paging bar only with more than one page, filter row behind a button,
  // extra width on text columns, action column at least as wide as its heading. Every
  // default yields to an explicit setting on the element.
  const generationZwei = optikGeneration >= 2;
  /**
   * The section card (ADR 0479): from generation 2 on the table stands on a card, the bar
   * above it is its header row. Not as a card list (`options.cards`) and not on a surface.
   */
  const karte = useAbschnittskarte(element);
  // In the tab (from generation 2) the table already stands on its card — the appearance `card` would get
  // a second frame in the card there (ADR 0483).
  const aufKarteMitInnenabstand = useAufKarteMitInnenabstand();
  const { locale } = useFormatLocale();
  const ctx = usePageContext();
  const navigate = useNavigate();
  const config = element.config as unknown as TableConfig;
  const refName = element.ref_name;
  const opts = config.options ?? {};
  const pageSize = opts.pageSize ?? 25;
  const rowActions = opts.rowActions ?? NO_ACTIONS;
  const headerActions = opts.headerActions ?? NO_ACTIONS;

  // ── Server mode (T6): the table fetches its own page slice (local SQL only) instead of using
  // the page-loaded initialData; sorting/filtering/pagination are pushed to the backend. ──
  const serverMode = opts.serverMode === true;
  const [serverState, setServerState] = useState<ServerTableState>({
    pageIndex: 0,
    pageSize,
    sorting: [],
    columnFilters: [],
  });
  const handleServerState = useCallback((s: ServerTableState) => setServerState(s), []);
  const serverContextTree = ctx.getTree();
  const serverEnabled = serverMode && Number.isFinite(appId) && Number.isFinite(pageId);

  /**
   * Footer aggregates and filter choice values are **calculated** by the server-side operation, instead of
   * deriving them from the loaded page: otherwise both would yield a statement about 25 rows that looks like
   * a statement about the whole stock.
   */
  const serverAggregateSpecs = useMemo(() => {
    // Header and footer in **one** request: the key is `<field>:<kind>`, so the same kind at
    // both ends yields the same value — having it calculated twice would be a waste.
    const seen = new Set<string>();
    const specs: { field: string; kind: AggregateKind }[] = [];
    for (const col of config.columns ?? []) {
      for (const kind of [col.footer, col.headerAggregate]) {
        if (kind === undefined) continue;
        const key = `${col.field}:${kind}`;
        if (seen.has(key)) continue;
        seen.add(key);
        specs.push({ field: col.field, kind });
      }
    }
    return specs;
  }, [config.columns]);
  const serverFilterFields = useMemo(
    () =>
      (config.columns ?? [])
        .filter((c) => c.filter?.type === 'select' && !c.filter.options && !c.filter.optionsSource)
        .map((c) => c.field),
    [config.columns]
  );
  // Dependent filters (ADR 0260): the server calculates the pool over the set filters.
  const dependentFilters = opts.dependentFilters === true;
  const serverActiveFilters = useMemo(
    () => (dependentFilters ? toServerFilters(serverState.columnFilters) : undefined),
    [dependentFilters, serverState.columnFilters]
  );

  // The elements the source depends on — only their values travel to the paging route (B5).
  const serverRefs = useMemo(
    () => quellenElemente(element.data_source, refName),
    [element.data_source, refName]
  );
  // If the source depends on a value that changes (filter element, parameter), the table starts
  // on page 1 — in the same pass, so that no request goes out with the old page number.
  const serverBezug = serverMode
    ? quellenBezug(element.data_source, serverContextTree, refName)
    : '';
  const [gesehenerBezug, setGesehenerBezug] = useState(serverBezug);
  if (gesehenerBezug !== serverBezug) {
    setGesehenerBezug(serverBezug);
    if (serverState.pageIndex !== 0) setServerState((s) => ({ ...s, pageIndex: 0 }));
  }

  const serverRows = useServerRows({
    appId,
    pageId,
    elementId: element.id,
    state: serverState,
    context: {
      params: serverContextTree.params,
      flow: serverContextTree.flow,
      elements: serverContextTree.page.elements,
    },
    aggregates: serverAggregateSpecs,
    enabled: serverEnabled,
    refs: serverRefs,
  });
  // After reloading no stale pages (see `useSeitenNachNachladen`).
  useSeitenNachNachladen({
    enabled: serverMode,
    imNachladen: useReloadContext().reloadingIds.has(element.id),
    bezug: serverRows.bezug,
    holt: serverRows.isLoading,
    geholtAm: serverRows.geholtAm,
    queryKey: ['table-server-page', appId, pageId, element.id],
  });

  const serverFilterValues = useServerFilterValues({
    appId,
    pageId,
    elementId: element.id,
    fields: serverFilterFields,
    context: { params: serverContextTree.params, flow: serverContextTree.flow },
    ...(serverActiveFilters ? { filters: serverActiveFilters } : {}),
    enabled: serverEnabled,
  });

  // ── SSE mode (B6): an `sse` data source pushes rows live via the stream-proxy; the table replaces
  // its rows on each frame (`rootPath` selects the array in the payload). ──
  const sseMode = element.data_source?.type === 'sse';
  const sseRows = useSseRows({
    appId,
    pageId,
    elementId: element.id,
    rootPath: element.data_source?.rootPath,
    enabled: sseMode && Number.isFinite(appId) && Number.isFinite(pageId),
  });

  const data = (sseMode ? sseRows.rows : serverMode ? serverRows.rows : initialData) as Row[];
  // The loaded stock is registered as well (not only the selection), so that other elements can
  // read it — the note editor draws from it e.g. the titles for its `[[` suggestions.
  const dataRef = useRef<Row[]>(data);
  dataRef.current = data;
  // Identifier per row: the record key where it is unique — otherwise the selection would hang on
  // the position and jump to a foreign row after a reload (ADR 0261).
  const getRowId = useMemo(() => recordKeyRowId(data), [data]);

  /**
   * Selection that another part of the page reads (ADR 0494, A8): if a form or a
   * second list reads `${page.elements.<ref>.value…}`, and the table carries **no** setting for
   * `selectable` and no row click of its own, a click selects a row — otherwise the
   * binding stayed dead, and the form next to it empty (Arch: four pages, already in generation 1). An
   * explicit setting (`false`, empty) continues to apply.
   */
  const { triggerReload, auswahlGelesen } = useReloadContext();
  const auswahlVonAussen =
    opts.selectable === undefined &&
    !opts.onRowClick &&
    !!refName &&
    auswahlGelesen?.has(refName) === true;
  const selectMode =
    opts.selectable === 'multi'
      ? 'multi'
      : opts.selectable || auswahlVonAussen
        ? 'single'
        : ('none' as const);

  const [selectedRows, setSelectedRows] = useState<Row[]>([]);
  // Latest-ref so action callbacks stay referentially stable across selection changes
  // (the columns memo depends on them; rebuilding columns per click would reset table state).
  const selectedRowsRef = useRef<Row[]>([]);

  /**
   * The row selection is a data source like an input field: whoever has
   * `${page.elements.<ref>.value.<field>}` in their data source must see the matching data after a click
   * — that is the master-detail case. The dependency graph of the page renderer has been able to do that
   * for a long time; the table just never triggered it, because it registered its selection but
   * nobody listens to `element:value-changed`. So master-detail so far worked only via a
   * UI rule or via `reload_data`, which reloads the **whole** page.
   *
   * `onSelectionChange` fires only on real selection interaction (not on a data change), a
   * cycle in the graph is excluded by the visited set in `getAffectedRefNames`.
   */
  const selectionReloadTimer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  const scheduleSelectionReload = useCallback(() => {
    if (!refName) return;
    if (selectionReloadTimer.current) clearTimeout(selectionReloadTimer.current);
    selectionReloadTimer.current = setTimeout(() => {
      triggerReload(refName, ctx.getTree().page.elements);
    }, SELECTION_RELOAD_DEBOUNCE_MS);
  }, [ctx, refName, triggerReload]);
  useEffect(
    () => () => {
      if (selectionReloadTimer.current) clearTimeout(selectionReloadTimer.current);
    },
    []
  );

  // Publish the stock as soon as data is there — not only on the first click. Otherwise a
  // dependent element (e.g. the note editor with its `[[` suggestions) could never see the content of a
  // table in which nothing has been selected yet. The selection is kept in the process.
  useEffect(() => {
    if (!refName) return;
    ctx.register(refName, {
      value: selectedRowsRef.current[0] ?? null,
      _type: 'table',
      selectedRows: selectedRowsRef.current,
      rows: data,
    });
  }, [refName, data, ctx]);

  /**
   * Failed row/header action (delete, duplicate …): until now it went only into the
   * diagnostic trace — a locked record (ADR 0320) or one that is still referenced
   * stayed in place without anyone learning why. Inline saving shows it on the cell.
   */
  const [aktionsFehler, setAktionsFehler] = useState<unknown>(null);
  const [pendingConfirm, setPendingConfirm] = useState<{
    action: TableActionDef;
    confirm: ConfirmTexts;
    row?: Row;
  } | null>(null);

  // ── Standard actions: the target of the record actions is the table of the `record` data source, for
  // an SQL source the chosen target table (ADR 0228). Without either they lack the target — they
  // are then not rendered at all. ──
  const collection = tableWriteCollection(element.data_source, opts.editing);

  /**
   * Runs a standard action and reloads on success. Errors travel via the same bus event
   * as a failed action run (`action:failed`) — for the page both are the same case.
   */
  const runBuiltin = useCallback(
    async (
      key: string,
      input: Omit<BuiltinActionInput, 'appId' | 'collection'>
    ): Promise<SaveOutcome> => {
      const builtin = getBuiltinTableAction(key);
      if (!builtin || !canRunBuiltin(key, collection)) return { ok: false };
      try {
        await builtin.run({ appId, collection, ...input });
        ctx.bus.emit('custom', { name: 'reload' });
        return { ok: true };
      } catch (err) {
        ctx.bus.emit('action:failed', {
          actionId: `builtin:${key}`,
          error: err instanceof Error ? err : new Error('Builtin table action failed'),
        });
        // The error itself goes to the caller: it carries field, code and allowed values (ADR 0266).
        return { ok: false, error: err };
      }
    },
    [appId, collection, ctx]
  );

  // Executes a table action through the shared element-action path. Row actions
  // resolve ${row.*} templates first; bulk/header actions act on the registered
  // selection (it travels to the action engine via the page elements anyway).
  const runTableAction = useCallback(
    (action: TableActionDef, row?: Row) => {
      if (isBuiltinTarget(action)) {
        // Row action: the clicked row. Header action: the selection (`bulk`).
        setAktionsFehler(null);
        void runBuiltin(action.builtin!, { rows: row ? [row] : selectedRowsRef.current }).then(
          (r) => {
            if (!r.ok && r.error !== undefined) setAktionsFehler(r.error);
          }
        );
        return;
      }
      const sourceDep = refName ? { source: refName } : {};
      const resolvePage = (template: string) => ctx.resolve(template);
      // What the table triggers itself, it reloads itself afterwards (demo findings L6/A7).
      const ownReload = withOwnReload(action, refName);
      if (row) {
        const { action: resolved, extraParams } = resolveActionForRow(ownReload, row, resolvePage);
        void executeElementAction(resolved, {
          ctx,
          navigate: (o) => navigate(o as never),
          ...sourceDep,
          extraParams,
          payload: row,
        });
      } else {
        // Header actions so far did not send their `params` along at all.
        const extraParams = resolveHeaderParams(action, resolvePage);
        void executeElementAction(ownReload, {
          ctx,
          navigate: (o) => navigate(o as never),
          ...sourceDep,
          ...(Object.keys(extraParams).length > 0 ? { extraParams } : {}),
          ...(action.bulk ? { payload: selectedRowsRef.current } : {}),
        });
      }
    },
    [ctx, navigate, refName, runBuiltin]
  );

  /**
   * Label, icon and style of a standard action are **prefilled**: whoever chooses “Löschen” (delete)
   * gets a red trash can without filling three more fields. The builder's own settings beat
   * the default.
   */
  const withBuiltinDefaults = useCallback(
    (action: TableActionDef): TableActionDef => {
      const builtin = isBuiltinTarget(action) ? getBuiltinTableAction(action.builtin!) : undefined;
      if (!builtin) return action;
      return {
        ...action,
        label: action.label || t(builtin.labelKey),
        ...(action.icon ? {} : builtin.icon ? { icon: builtin.icon } : {}),
        ...(action.variant ? {} : builtin.variant ? { variant: builtin.variant } : {}),
      };
    },
    [t]
  );

  /**
   * The follow-up question of a deleting standard action is set **out of the box** (rule 19d) — nobody
   * should have to remember it. It is created only on triggering: its text names the number of
   * affected rows, and reading them from the state would mean rebuilding the columns on every selection
   * (which resets sorting/page of the table).
   */
  const builtinConfirm = useCallback(
    (action: TableActionDef, row?: Row): ConfirmTexts | undefined => {
      const count = row ? 1 : selectedRowsRef.current.length;
      const builtin = isBuiltinTarget(action) ? getBuiltinTableAction(action.builtin!) : undefined;
      const builtinTexts = builtin?.confirmKeys
        ? { title: t(builtin.confirmKeys.title), text: t(builtin.confirmKeys.text, { count }) }
        : undefined;
      // Own texts win; where they are missing, the standard action speaks first (“Datensatz
      // löschen?” (delete record?)), otherwise the general question with the label of the action.
      const own = normalizeConfirm(
        action.confirm,
        builtinTexts ?? {
          title: action.label
            ? t('table.confirmDefaultTitle', { label: action.label })
            : t('table.confirmDefaultTitleNoLabel'),
          text: row
            ? t('table.confirmDefaultText')
            : t('table.confirmDefaultTextSelection', { count }),
        }
      );
      return own ?? builtinTexts;
    },
    [t]
  );

  const handleAction = useCallback(
    (rawAction: TableActionDef, row?: Row) => {
      const action = withBuiltinDefaults(rawAction);
      const confirm = builtinConfirm(action, row);
      if (confirm) {
        setPendingConfirm({ action, confirm, ...(row ? { row } : {}) });
      } else {
        runTableAction(action, row);
      }
    },
    [runTableAction, withBuiltinDefaults, builtinConfirm]
  );

  /** A standard action without its target is not shown — a button that never works is none. */
  const isRunnable = useCallback(
    (action: TableActionDef) =>
      !isBuiltinTarget(action) || canRunBuiltin(action.builtin!, collection),
    [collection]
  );

  const shownRowActions = useMemo(
    () => rowActions.filter(isRunnable).map(withBuiltinDefaults),
    [rowActions, isRunnable, withBuiltinDefaults]
  );
  const shownHeaderActions = useMemo(
    () => headerActions.filter(isRunnable).map(withBuiltinDefaults),
    [headerActions, isRunnable, withBuiltinDefaults]
  );
  /**
   * Header actions have no row of their own: their conditions apply to **every** marked row.
   * Without a selection they stay unevaluated — otherwise a button would vanish solely because nobody
   * has marked anything yet; for forcing a selection there is `bulk`.
   */
  const visibleHeaderActions = useMemo(
    () => shownHeaderActions.filter((action) => rulesPassAll(action.visibleIf, selectedRows)),
    [shownHeaderActions, selectedRows]
  );

  const saveActionId = opts.editing?.saveActionId;
  const saveBuiltin = opts.editing?.saveBuiltin;
  // Inline edit is armed as soon as a save target is chosen **and** executable.
  const canSaveCell = saveBuiltin
    ? canRunBuiltin(saveBuiltin, collection)
    : typeof saveActionId === 'number' && saveActionId > 0;

  /**
   * Choice values from the data model of the write table (ADR 0265): a choice column without its own
   * values offers those of the field — the same ones the record store checks against when saving.
   * Loaded only if such a column is there; the key is that of the form element,
   * so two elements over the same table share one request.
   */
  /** At most one cell open (ADR 0265) — one session per table, across all render runs. */
  const [cellSession] = useState(createCellEditSession);

  // ── New row: three capture paths over the same write target ──
  const addRowConfig = opts.editing?.addRow;
  const configuredMode: AddRowMode = addRowConfig?.mode ?? 'dialog';
  /**
   * The data model of the write table: allowed values of a choice (ADR 0265), target of a relation
   * and the required fields the create form asks for by itself (ADR 0641). A table that neither
   * edits nor creates never asks for it.
   */
  const wantsSchema =
    collection !== '' &&
    ((config.columns ?? []).some(
      (c) => lacksOwnOptions(c.edit) || c.edit?.inputType === 'reference'
    ) ||
      (!!addRowConfig?.builtin &&
        configuredMode !== 'page' &&
        (config.columns ?? []).some((c) => isCreateField(c.edit))));
  const { data: writeSchema } = useQuery({
    queryKey: ['record-schema', appId, collection],
    queryFn: () =>
      api.get<{ data: { fields?: SchemaFieldRef[]; rowAccess?: RowPersonRule } }>(
        `/api/apps/${appId}/records/${encodeURIComponent(collection)}/schema`
      ),
    select: (r) => r.data,
    enabled: wantsSchema,
    staleTime: 60_000,
  });
  const modelFields = writeSchema?.fields;
  const tableColumns = useMemo(
    () => withSchemaReferences(withSchemaOptions(config.columns ?? [], modelFields), modelFields),
    [config.columns, modelFields]
  );

  /** The values of the open capture — draft row or window; `null` = none open. */
  const [draftValues, setDraftValues] = useState<Record<string, string> | null>(null);
  const [draftErrors, setDraftErrors] = useState<Record<string, string>>({});
  const [draftError, setDraftError] = useState<string | null>(null);
  const [draftSaving, setDraftSaving] = useState(false);

  // ── Personal layout (ADR 0075): per user on the server, delivered with the page load ──
  const layoutPersist = opts.layoutPersist === true;
  // The stored state arrives as a prop and is there on the first render — so the
  // initialization stays synchronous as before; only the source has changed.
  const storedLayout = layoutPersist ? ((layout ?? null) as TableLayout | null) : null;
  const layoutTarget = useMemo(
    () => ({ appId, pageId, elementId: element.id }),
    [appId, pageId, element.id]
  );
  const [hiddenFields, setHiddenFields] = useState<string[]>(storedLayout?.hiddenFields ?? []);
  const [showColumnsMenu, setShowColumnsMenu] = useState(false);

  const toggleHidden = (field: string) => {
    setHiddenFields((prev) => {
      const next = prev.includes(field) ? prev.filter((f) => f !== field) : [...prev, field];
      saveTableLayout(layoutTarget, { hiddenFields: next }, storedLayout);
      return next;
    });
  };

  const resetLayout = () => {
    clearTableLayout(layoutTarget);
    setHiddenFields([]);
    setShowColumnsMenu(false);
  };

  // ── Expandable row details (T5) ──
  const detailFields = opts.detailFields ?? NO_FIELDS;
  const [expandedRows, setExpandedRows] = useState<Set<Row>>(new Set());
  const expandedRowsRef = useRef<Set<Row>>(expandedRows);
  const toggleExpand = useCallback((row: Row) => {
    setExpandedRows((prev) => {
      const next = new Set(prev);
      if (next.has(row)) next.delete(row);
      else next.add(row);
      expandedRowsRef.current = next;
      return next;
    });
  }, []);

  // ── pendingParams (T5): show a hint until all required tokens resolve ──
  // Resolved reactively; an empty or unreplaced token counts as missing.
  const pendingTokens = opts.pendingParams ?? [];
  const pendingProbe = useResolvedTemplate(pendingTokens.map((p) => `\${${p}}`).join('\u001f'));
  const pendingMissing =
    pendingTokens.length > 0 &&
    pendingProbe.split('\u001f').some((v) => v.trim() === '' || v.includes('${'));

  /**
   * Writing via a built action (cell, new row): reload on success; a failure
   * brings the error text of the run along, instead of just `false` (ADR 0266).
   */
  const runSaveAction = useCallback(
    async (actionId: number | undefined, extraParams: Record<string, string>) => {
      const outcome = await runElementServerActionDetailed(actionId, {
        ctx,
        navigate: (o) => navigate(o as never),
        ...(refName ? { source: refName } : {}),
        extraParams,
        showsFailure: true, // under the cell or in the window that was filled in
      });
      if (outcome.ok) {
        ctx.bus.emit('custom', { name: 'reload' });
        return { ok: true } as const;
      }
      return { ok: false, ...(outcome.error ? { error: new Error(outcome.error) } : {}) } as const;
    },
    [ctx, navigate, refName]
  );

  // Cell save: the write action receives the row (`row_<field>`), the edited
  // field and the new value as params; on success the page data reloads.
  // Standard action: the same occasion, but the actionless record path — there the value travels
  // typed (`typedEditValue`), not as a token string.
  // Written is the field behind the column: a relation shows `kunde_label` and stores `kunde`.
  const saveCell = useCallback(
    async (row: Row, col: ColumnDef, value: string): Promise<SaveOutcome> => {
      const field = writtenField(col, modelFields);
      if (saveBuiltin) {
        return runBuiltin(saveBuiltin, {
          rows: [row],
          field,
          values: { [field]: typedEditValue(value, col.edit?.inputType) },
        });
      }
      return runSaveAction(saveActionId, {
        ...buildRowParams(row),
        field,
        value,
      });
    },
    [saveActionId, saveBuiltin, runBuiltin, runSaveAction, modelFields]
  );

  /** Writes a new row — shared by window and draft row, they differ only in the capture. */
  const submitAddRow = async (entered: Record<string, string>): Promise<SaveOutcome> => {
    if (!addRowConfig) return { ok: false };
    // Silent prefills (`scope: 'preset'`, ADR 0258) lie under what was entered — resolved on
    // submitting, so that `${sys.NOW}` carries the time of saving.
    const values = {
      ...presetCreateValues(config.columns ?? [], (tpl) => ctx.resolve(tpl), modelFields),
      ...entered,
    };
    if (addRowConfig.builtin) {
      // The type stands on the column — for a field the data model added, on the field itself. A
      // second column that only shows the field says nothing about its type.
      const types = new Map<string, EditInputType>();
      for (const [field, edit] of [
        ...addRowFields.map((f) => [f.field, f.edit] as const),
        ...(config.columns ?? []).map((c) => [writtenField(c, modelFields), c.edit] as const),
      ]) {
        if (edit?.inputType && !types.has(field)) types.set(field, edit.inputType);
      }
      const typed: Record<string, unknown> = {};
      for (const [field, value] of Object.entries({
        ...impliedAddRowValues(addRowFields, writeModel),
        ...values,
      })) {
        typed[field] = typedEditValue(value, types.get(field));
      }
      return runBuiltin(addRowConfig.builtin, { rows: [], values: typed });
    }
    return runSaveAction(addRowConfig.actionId, values);
  };

  const visibleCols = useMemo(() => {
    const configured = tableColumns.filter(
      (c) => c.visible !== false && !hiddenFields.includes(c.field)
    );
    if (configured.length > 0) return configured;
    // Auto columns: if no column is configured, they are derived from the data keys
    // (no-code convenience — a table with a data source but without columns shows nothing otherwise).
    const first = data[0];
    if (!first) return configured;
    return Object.keys(first)
      .filter((k) => !hiddenFields.includes(k))
      .map((k): ColumnDef => ({ field: k, title: k }));
  }, [tableColumns, hiddenFields, data]);

  /**
   * Grouping by a column that is not shown (ADR 0494, A2): `visible: false` or hidden by the
   * user. The table knows only the shown columns — without this value the grouping silently
   * fell away. Grouping is done by the raw value, as with a shown column.
   */
  const groupAccessor = useMemo(() => {
    const feld = opts.groupBy;
    if (!feld || visibleCols.some((c) => c.field === feld)) return undefined;
    const spalte = tableColumns.find((c) => c.field === feld);
    return (row: Row) => (spalte ? columnValue(row, spalte) : row[feld]);
  }, [opts.groupBy, visibleCols, tableColumns]);

  /**
   * The column groups over the **shown** columns (ADR 0203): a hidden column belongs to
   * no group, and a group without a shown column is dropped — a heading over nothing
   * would be a button without effect.
   */
  const columnGroups = useMemo(
    () =>
      resolveColumnGroups(
        opts.columnGroups,
        visibleCols.map((c) => c.field)
      ),
    [opts.columnGroups, visibleCols]
  );

  /**
   * What the capture asks for, and in which form (ADR 0641).
   *
   * **The window is not tied to the column list.** A mandatory field of the data model must be
   * capturable even if it has no business in the list: a hidden column with “only on create” is a
   * capture field, not a table column — and what no column captures at all, the window adds itself.
   *
   * The **draft row** cannot do that: it has only the cells of the visible columns. If one is
   * missing for a required field, the window opens instead of a row that can never be saved.
   */
  const writeModel = useMemo(
    () =>
      modelFields && modelFields.length > 0
        ? { fields: modelFields, rowAccess: writeSchema?.rowAccess }
        : undefined,
    [modelFields, writeSchema]
  );
  const addRowPlan = useMemo(
    () =>
      planAddRow({
        // A column the user has hidden has no cell either.
        columns: tableColumns.map((c) =>
          hiddenFields.includes(c.field) ? { ...c, visible: false } : c
        ),
        mode: configuredMode,
        builtin: addRowConfig?.builtin,
        schema: writeModel,
      }),
    [tableColumns, hiddenFields, configuredMode, addRowConfig?.builtin, writeModel]
  );
  const addRowMode = addRowPlan.mode;
  const addRowFields = useMemo<readonly AddRowField[]>(
    // Auto columns (none configured) never carry edit defaults — for them both are empty.
    () =>
      withSchemaReferences(
        addRowInputs(addRowMode === 'inline' ? visibleCols : tableColumns, addRowPlan, writeModel),
        modelFields
      ),
    [visibleCols, tableColumns, addRowMode, addRowPlan, writeModel, modelFields]
  );

  /** What the event that opened the capture passed along — for fields that are added later, too. */
  const passedValues = useRef<unknown>(undefined);
  const seedValues = (fields: readonly AddRowField[]): Record<string, string> => ({
    ...initialCreateValues(fields, (tpl) => ctx.resolve(tpl)),
    ...ereignisVorbelegung(passedValues.current, fields),
  });

  // A click can come before the data model: the fields it adds get their values when they appear.
  // What has been typed stays.
  useEffect(() => {
    setDraftValues((prev) => {
      if (prev === null) return prev;
      const late = Object.entries(seedValues(addRowFields)).filter(([field]) => !(field in prev));
      return late.length > 0 ? { ...prev, ...Object.fromEntries(late) } : prev;
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [addRowFields]);

  // Opens the capture in the configured mode. `page` leaves the page — there the
  // builder captures with their own elements and writes by themselves; the table only brings you there.
  const startAddRow = (vorbelegung?: unknown) => {
    if (addRowMode === 'page') {
      void executeElementAction(
        { type: 'navigate', url: addRowConfig?.url ?? '/' },
        { ctx, navigate: (o) => navigate(o as never), ...(refName ? { source: refName } : {}) }
      );
      return;
    }
    setDraftError(null);
    setDraftErrors({});
    passedValues.current = vorbelegung;
    setDraftValues(seedValues(addRowFields));
  };

  const cancelDraft = () => {
    setDraftValues(null);
    setDraftErrors({});
    setDraftError(null);
  };

  /** Adopts the draft row: first check completely, then write. */
  const commitDraft = async () => {
    if (!draftValues || draftSaving) return;
    const errors: Record<string, string> = {};
    for (const f of addRowFields) {
      const invalid = validateEditValue(f.edit, draftValues[f.field] ?? '');
      if (invalid) errors[f.field] = t(`table.edit.${invalid}`);
    }
    setDraftErrors(errors);
    if (Object.keys(errors).length > 0) return;

    setDraftSaving(true);
    setDraftError(null);
    const outcome = await submitAddRow(draftValues);
    setDraftSaving(false);
    // Success makes the row disappear — it comes back as a real record (reload).
    if (outcome.ok) cancelDraft();
    else setDraftError(saveFailureLine(outcome.error, t));
  };

  /**
   * Choice values of the `select` filters that get their values from another element. One hook
   * for all columns (not one per column): which elements are asked is only in the
   * configuration, and hooks must not be created in a loop. `valuesVersion` is the
   * dependency that makes this derivation recalculate after a change of the source.
   */
  const valuesVersion = usePageValuesVersion();
  const filterOptions = useMemo<Record<string, DataTableFilterOption[]>>(() => {
    const out: Record<string, DataTableFilterOption[]> = {};
    for (const col of config.columns ?? []) {
      const src = col.filter?.optionsSource;
      if (src?.ref && src.valueField) {
        out[col.field] = optionsFromValue(ctx.getTree().page.elements[src.ref], src);
        continue;
      }
      // Loaded server-side and without a source of its own: the value pool comes from the database,
      // not from the 25 rows of the current page.
      const fromServer = serverFilterValues[col.field];
      if (!fromServer) continue;
      // With dependent filtering the chosen value can drop out of the pool (another filter
      // excludes it) — it stays selectable anyway, otherwise the choice would stand empty.
      const own = serverActiveFilters?.find((f) => f.field === col.field)?.value;
      const values =
        own !== undefined && !fromServer.includes(own) ? [own, ...fromServer] : fromServer;
      out[col.field] = values.map((v) => ({ value: v, label: v }));
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [config.columns, ctx, valuesVersion, serverFilterValues, serverActiveFilters]);

  /**
   * The footer values of the server response re-keyed to column ids. If a value is missing (aggregate
   * over a non-numeric column), the column stays unnamed here and the footer calculates
   * by itself again — visibly incomplete is better than invisibly wrong.
   */
  const serverAggregateValues = useCallback(
    (pick: (col: ColumnDef) => AggregateKind | undefined): Record<string, number | null> => {
      const out: Record<string, number | null> = {};
      for (const col of config.columns ?? []) {
        const kind = pick(col);
        if (kind === undefined) continue;
        const value = serverRows.aggregates[`${col.field}:${kind}`];
        if (value !== undefined) out[col.field] = value;
      }
      return out;
    },
    [config.columns, serverRows.aggregates]
  );
  const serverFooterValues = useMemo(
    () => serverAggregateValues((c) => c.footer),
    [serverAggregateValues]
  );
  const serverHeaderValues = useMemo(
    () => serverAggregateValues((c) => c.headerAggregate),
    [serverAggregateValues]
  );

  /**
   * Columns yield to a detail row on a narrow screen (ADR 0494, A9). From generation 2 on that is
   * the default (`options.responsive: false` turns it off; not alongside `virtualized` and cards),
   * and if no column carries a rank of its own, it comes from the column type (`vorgabeRangfolge`).
   */
  const responsiv =
    opts.responsive === true ||
    (generationZwei &&
      opts.responsive === undefined &&
      opts.virtualized !== true &&
      opts.cards !== true);
  // If some columns carry a rank of their own, the others yield only after them (GL11, ADR 0501) —
  // before, a column without a rank never yielded, and the list ran off sideways on the tablet.
  const rangVorgabe = useMemo(
    () =>
      generationZwei && responsiv
        ? visibleCols.some((c) => c.responsivePriority !== undefined)
          ? ergaenzendeRangfolge(visibleCols)
          : vorgabeRangfolge(visibleCols)
        : null,
    [generationZwei, responsiv, visibleCols]
  );

  const columns = useMemo<DataTableColumn<Row>[]>(() => {
    const cols: DataTableColumn<Row>[] = visibleCols.map((col) => {
      const configured = col.filter ?? (col.headerFilter ? { type: 'text' as const } : undefined);
      // `optionsSource` is an editor setting, not a building-block field: it is resolved here into `options`
      // and must not be passed through to the table.
      const filter = configured
        ? resolveColumnFilter(configured, filterOptions[col.field])
        : undefined;
      return {
        id: col.field,
        header: col.title,
        ...(col.description ? { description: col.description } : {}),
        accessor: (row) => columnValue(row, col),
        cell: (row, rowIndex) => {
          const display = formatCell(columnValue(row, col), col.formatter, {
            locale,
            row,
            rowIndex,
            generation: optikGeneration,
          });
          const edit = col.edit;
          if (edit && isCellEditable(edit) && canSaveCell) {
            const field = writtenField(col, modelFields);
            return (
              <EditableCell
                appId={appId}
                display={display}
                field={field}
                value={field === col.field ? columnValue(row, col) : row[field]}
                {...(field === col.field ? {} : { valueLabel: cellText(columnValue(row, col)) })}
                edit={edit}
                onSave={(value) => saveCell(row, col, value)}
                session={cellSession}
              />
            );
          }
          return display;
        },
        sortable: col.sortable ?? true,
        ...(filter ? { filter } : {}),
        ...(col.headerAggregate !== undefined ? { headerAggregate: col.headerAggregate } : {}),
        ...(col.footer !== undefined || col.headerAggregate !== undefined
          ? {
              ...(col.footer !== undefined ? { footer: col.footer } : {}),
              // money columns format their aggregate like their cells (sum of € stays €).
              // `count` is left out — showing a count in euros would simply be wrong;
              // since header and footer share the same cell, that must apply to **both** kinds.
              ...(col.formatter?.type === 'money' &&
              col.footer !== 'count' &&
              col.headerAggregate !== 'count'
                ? {
                    footerCell: (value: number | null) =>
                      value === null ? '' : formatMoney(value, col.formatter?.params, locale),
                  }
                : {}),
            }
          : {}),
        ...(col.width !== undefined ? { width: col.width } : {}),
        ...(col.align !== undefined ? { align: col.align } : {}),
        ...(col.cellFormat && col.cellFormat.length > 0
          ? { cellClassName: (row: Row) => matchRowFormat(row, col.cellFormat, optikGeneration) }
          : {}),
        ...(col.frozen ? { frozen: col.frozen } : {}),
        ...(col.responsivePriority !== undefined
          ? { responsivePriority: col.responsivePriority }
          : rangVorgabe?.[col.field] !== undefined
            ? { responsivePriority: rangVorgabe[col.field] }
            : {}),
        ...(generationZwei && bleibtSchmal(col) ? { grow: false } : {}),
      };
    });

    if (detailFields.length > 0) {
      cols.unshift({
        id: '__expand',
        header: '',
        width: 32,
        cellClassName: 'relative',
        cell: (row) => (
          <RowToggle open={expandedRowsRef.current.has(row)} onToggle={() => toggleExpand(row)} />
        ),
      });
    }

    // From generation 2 on no “Aktionen” (actions) column in which no row shows a button (I4, ADR 0502):
    // with `visibleIf` there would otherwise be a heading over empty cells — on the tablet it cost room
    // that a data column needed. Without data it stays (the empty table shows its structure).
    const keineZeileMitAktion =
      generationZwei &&
      data.length > 0 &&
      !data.some((row) => shownRowActions.some((a) => rulesPass(a.visibleIf, row)));
    if (shownRowActions.length > 0 && !keineZeileMitAktion) {
      // Per row the buttons that appear there; without data all of them (ADR 0189 addendum).
      const knopf = (a: TableActionDef): ActionButtonShape => {
        // What is measured is what appears — a pure icon button is narrow (ADR 0266).
        const hasIcon = Boolean(a.icon || a.iconMap);
        return {
          ...(a.label && !(a.iconOnly && hasIcon) ? { label: a.label } : {}),
          icon: hasIcon,
        };
      };
      // Cards are built for the finger: their buttons are always big (ADR 0392).
      const touch = opts.touch === true || opts.cards === true;
      const proZeile =
        data.length > 0
          ? data
              .slice(0, 100)
              .map((row) => shownRowActions.filter((a) => rulesPass(a.visibleIf, row)).map(knopf))
          : [shownRowActions.map(knopf)];
      const knopfBreite = actionsColumnWidth(proZeile, touch);
      cols.push({
        id: '__actions',
        header: t('table.actions'),
        // From generation 2 on at least as wide as the heading (ADR 0476): a single
        // icon button gave 68 px, “Aktionen” needs 71 with padding — the heading ran
        // 3 px over the table edge, and the table scrolled sideways (spike V1, G6).
        width: generationZwei
          ? Math.max(knopfBreite, naturalWidth({ id: '__actions', title: t('table.actions') }, []))
          : knopfBreite,
        align: 'right',
        ...(opts.frozenActions ? { frozen: 'right' as const } : {}),
        cell: (row) => (
          <span
            className={`inline-flex items-center justify-end ${touch ? 'gap-2 py-1' : 'gap-1'}`}
          >
            {/* The conditions are evaluated per row — so here and not in `shownRowActions`,
                    which only decides whether the action has a reachable target at all. */}
            {shownRowActions
              .filter((action) => rulesPass(action.visibleIf, row))
              .map((action, i) => {
                const shown = actionPresentation(action, row);
                return (
                  <button
                    key={i}
                    onClick={(e) => {
                      e.stopPropagation();
                      handleAction(action, row);
                    }}
                    disabled={!rulesPass(action.disabledIf, row)}
                    {...(shown.tooltip ? { title: shown.tooltip } : {})}
                    {...(shown.ariaLabel ? { 'aria-label': shown.ariaLabel } : {})}
                    className={`inline-flex items-center gap-1 rounded transition-colors disabled:opacity-40 disabled:cursor-not-allowed ${
                      // Finger size (ADR 0390): at least 44 px high, recognizable as a button with a border.
                      touch
                        ? 'min-h-11 min-w-11 justify-center border border-current/30 px-3 py-2 text-sm font-medium'
                        : 'px-1.5 py-0.5 text-xs'
                    } ${ROW_ACTION_CLS[action.variant ?? 'default'] ?? ROW_ACTION_CLS['default']}`}
                  >
                    {shown.icon && <Icon value={shown.icon} className="h-3.5 w-3.5" />}
                    {shown.text}
                  </button>
                );
              })}
          </span>
        ),
      });
    }
    return cols;
  }, [
    visibleCols,
    filterOptions,
    locale,
    shownRowActions,
    t,
    handleAction,
    canSaveCell,
    cellSession,
    saveCell,
    appId,
    modelFields,
    detailFields,
    toggleExpand,
    opts.frozenActions,
    opts.touch,
    opts.cards,
    data,
    optikGeneration,
    generationZwei,
    rangVorgabe,
  ]);

  /**
   * The cells of the draft row. Only create columns carry an input field; all others stay
   * empty, so that the row keeps its columns and the eye does not jump. Enter adopts,
   * Escape discards — the same keys as in the cell editor.
   */
  const draftRow = useMemo(() => {
    if (draftValues === null) return null;
    const byColumn = new Map(addRowFields.map((f) => [f.column, f]));
    return {
      ...(addRowConfig?.position ? { position: addRowConfig.position } : {}),
      cell: (columnId: string) => {
        const field = byColumn.get(columnId);
        if (!field) return null;
        const error = draftErrors[field.field];
        const cls = `w-full rounded border px-1.5 py-0.5 text-xs focus:outline-none focus:ring-1 ${
          error ? 'border-red-400 focus:ring-red-400' : akzent('entwurfFeld')
        }${isSelectLike(field.edit) ? ' bg-white dark:bg-gray-800' : ''}`;
        return (
          <span className="block">
            <EditInput
              appId={appId}
              edit={field.edit}
              value={draftValues[field.field] ?? ''}
              onChange={(v) => setDraftValues((prev) => ({ ...(prev ?? {}), [field.field]: v }))}
              onCommit={() => void commitDraft()}
              commitOnLeave={false}
              onCancel={cancelDraft}
              className={cls}
              disabled={draftSaving}
              autoFocus={addRowFields[0] === field}
              {...(field.edit.placeholder !== undefined
                ? { placeholder: field.edit.placeholder }
                : {})}
            />
            {error && (
              <span className="mt-0.5 block text-[10px] text-red-600 dark:text-red-400">
                {error}
              </span>
            )}
          </span>
        );
      },
    };
    // `commitDraft`/`cancelDraft` are render closures over the same state — referencing them here
    // would rebuild the memo on every keystroke without gaining anything.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [draftValues, draftErrors, draftSaving, addRowFields, addRowConfig?.position, akzent, appId]);

  // Stored user sorting (layout persistence) wins over the configured initial sort.
  const initialSorting = useMemo(
    () =>
      storedLayout?.sorting ??
      (opts.initialSort ?? [])
        .filter((s) => s.column)
        .map((s) => ({ id: s.column, desc: s.dir === 'desc' })),
    [opts.initialSort, storedLayout]
  );

  // ── Export (T5): CSV/JSON with optional formatted values and tokenized file name ──
  const exportValue = (row: Row, col: ColumnDef): unknown => {
    const raw = columnValue(row, col);
    if (opts.exportFormatted && col.formatter) {
      if (col.formatter.type === 'money') return formatMoney(raw, col.formatter.params, locale);
      if (col.formatter.type === 'datetime') {
        return formatDatetime(raw, col.formatter.params, locale);
      }
    }
    return raw;
  };

  const downloadBlob = (content: string, mime: string, ext: string) => {
    const name = ctx.resolve(opts.exportFileName ?? 'export') || 'export';
    const blob = new Blob([content], { type: mime });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `${name}.${ext}`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const exportCsv = () => {
    const csv = buildTableCsv(
      visibleCols.map((c) => c.title),
      data.map((row) => visibleCols.map((c) => exportValue(row, c)))
    );
    downloadBlob(csv, 'text/csv;charset=utf-8;', 'csv');
  };

  const exportJson = () => {
    const rows = data.map((row) =>
      Object.fromEntries(visibleCols.map((c) => [c.field, exportValue(row, c)]))
    );
    downloadBlob(JSON.stringify(rows, null, 2), 'application/json', 'json');
  };

  /**
   * XLSX via the server (E4): the browser writes CSV and JSON itself, for a spreadsheet
   * it would need a library of its own in the bundle. The **displayed** rows and
   * columns are sent — what the user sees is exported, not what the data source could provide.
   */
  const exportXlsx = async () => {
    const name = ctx.resolve(opts.exportFileName ?? 'export') || 'export';
    try {
      const blob = await api.postBlob(`/api/apps/${appId}/export/xlsx`, {
        columns: visibleCols.map((c) => ({ key: c.field, header: c.title })),
        rows: data.map((row) =>
          Object.fromEntries(visibleCols.map((c) => [c.field, exportValue(row, c)]))
        ),
        sheetName: name,
        filename: name,
      });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `${name}.xlsx`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      ctx.bus.emit('action:failed', {
        actionId: 'export:xlsx',
        error: new Error('xlsx export failed'),
      });
      useNotificationsStore
        .getState()
        .reportFailure({ title: t('notifications.exportFailed'), detail: apiErrorLine(err, t) });
    }
  };

  const allConfigCols = (config.columns ?? []).filter((c) => c.visible !== false);

  // “Neue Zeile” (new row) needs a reachable target. The page variant writes by itself and therefore needs
  // neither a write action nor create columns — only an address.
  const kannAnlegen =
    !!addRowConfig &&
    (addRowMode === 'page'
      ? !!addRowConfig.url
      : addRowFields.length > 0 &&
        (addRowConfig.builtin
          ? canRunBuiltin(addRowConfig.builtin, collection)
          : !!addRowConfig.actionId));
  const draftOpen = draftValues !== null && addRowMode === 'inline';
  // Without a button of its own (A7) the control of an open draft still stands in the bar —
  // otherwise it could be neither adopted nor discarded.
  const showAddRowButton = kannAnlegen && (addRowConfig?.showButton !== false || draftOpen);

  /**
   * Remote control via the bus (A7, ADR 0011): the table receives its `openEvent` like a dialog
   * its own, including a click from before it was loaded (ADR 0641). The ref holds the latest version of
   * `startAddRow`, without re-registering on every render.
   */
  const anlegeEreignis = addRowConfig?.openEvent?.trim() || undefined;
  const startAddRowRef = useRef(startAddRow);
  startAddRowRef.current = startAddRow;
  useEffect(() => {
    if (!anlegeEreignis || !kannAnlegen) return;
    return ctx.bus.receive(anlegeEreignis, (evt) => startAddRowRef.current(evt.payload));
  }, [ctx.bus, anlegeEreignis, kannAnlegen]);

  /**
   * Row reordering (ADR 0074). The table only calculates **what** has to be written
   * (`computeReorderWrites`, pure and tested) — writing is done via the standard action on
   * the audited record path, as with delete, create and cell saving.
   *
   * Dragging is offered only with a reachable target: a sort field **and** an executable
   * standard action. A handle that saves nothing would be worse than none — it would promise
   * an order that does not survive the next page load.
   */
  const reorderConfig = opts.rowReorder;
  const reorderField = reorderConfig?.field ?? '';
  const canReorderRows =
    reorderField !== '' &&
    !!reorderConfig?.builtin &&
    canRunBuiltin(reorderConfig.builtin, collection);

  const handleReorder = useCallback(
    (from: number, to: number) => {
      const writes = computeReorderWrites(dataRef.current, from, to, reorderField);
      if (writes.length === 0) return;
      void runBuiltin(reorderConfig!.builtin!, {
        rows: [],
        reorder: { field: reorderField, writes },
      });
    },
    [reorderConfig, reorderField, runBuiltin]
  );

  /**
   * The bar actions by their position (ADR 0201): header or footer, left or right. Without a setting
   * they stand on the right in the header — where header actions always stood.
   */
  const placed = splitByPlacement(visibleHeaderActions);
  /**
   * The buttons above the table grow with `options.touch` (or `cards`) — “Für Tablet (große
   * Knöpfe)” (for tablet (big buttons)) applied until then only to the rows, and “+ Neue Zeile” measured 86 × 26 px on the tablet (view in
   * demo run 910; the assistant had set `touch` and considered it done).
   */
  const leisteFinger = opts.touch === true || opts.cards === true ? ' min-h-11 px-3' : '';
  // The buttons of the header row round from generation 2 on like every control (`--bedienelement-rundung`,
  // “weich” (soft) 10 px — ADR 0488); generation 1 keeps `rounded` literally.
  const knopfRund = generationZwei ? 'rounded-[var(--bedienelement-rundung,4px)]' : 'rounded';
  // Likewise the button “Spalten ▾” (columns) and the rows of its menu (physio demo, addendum to ADR 0410).
  const menueFinger = opts.touch === true || opts.cards === true ? ' min-h-11' : '';

  const barAction = (action: TableActionDef, i: number) => {
    const shown = actionPresentation(action);
    return (
      <button
        key={i}
        onClick={() => handleAction(action)}
        disabled={
          (!!action.bulk && selectedRows.length === 0) ||
          !rulesPassAll(action.disabledIf, selectedRows)
        }
        {...(shown.tooltip ? { title: shown.tooltip } : {})}
        {...(shown.ariaLabel ? { 'aria-label': shown.ariaLabel } : {})}
        className={`inline-flex items-center gap-1 text-xs border ${knopfRund} px-2 py-1 transition-colors disabled:opacity-40 disabled:cursor-not-allowed${leisteFinger} ${
          action.variant === 'primary'
            ? akzentStelle('kopfAktion', generationZwei ? 2 : 1)
            : (HEADER_ACTION_CLS[action.variant ?? 'default'] ?? HEADER_ACTION_CLS['default'])
        }`}
      >
        {shown.icon && <Icon value={shown.icon} className="h-3.5 w-3.5" />}
        {shown.text}
        {action.bulk && selectedRows.length > 0 ? ` (${selectedRows.length})` : ''}
      </button>
    );
  };

  /**
   * Export stood at the bottom right (ADR 0201) — it concerns what the table shows, not its header. From
   * generation 2 on it stands in the header row next to “Filter” and “Neue Zeile” (ADR 0479): one bar
   * instead of two, and the footer bar is dropped if nothing else stands in it (ADR 0476).
   */
  const hasExport = !!(opts.exportCsv || opts.exportJson || opts.exportXlsx);
  const exportOben = hasExport && generationZwei;
  const exportKnopf = `text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 border border-gray-200 dark:border-gray-700 ${knopfRund} px-2 py-1 transition-colors`;
  const exportKnoepfe = (extra = '') => (
    <>
      {opts.exportCsv && (
        <button onClick={exportCsv} className={`${exportKnopf}${extra}`}>
          {t('table.csvExport')}
        </button>
      )}
      {opts.exportJson && (
        <button onClick={exportJson} className={`${exportKnopf}${extra}`}>
          {t('table.jsonExport')}
        </button>
      )}
      {opts.exportXlsx && (
        <button onClick={() => void exportXlsx()} className={`${exportKnopf}${extra}`}>
          {t('table.xlsxExport')}
        </button>
      )}
    </>
  );

  /**
   * Heading, buttons and inspection gear stand on **one** level (ADR 0337): on the left the
   * title with the actions “top left”, on the right the remaining buttons and last the place of the
   * gear. Before, the title stood in a row of its own above the bar.
   */
  const hasTopBar =
    !!config.title ||
    placed['top-left'].length > 0 ||
    placed['top-right'].length > 0 ||
    showAddRowButton ||
    layoutPersist ||
    exportOben;
  const toolbar = hasTopBar ? (
    <span className="flex items-center gap-1.5">
      {exportOben && (
        <span data-testid="table-export-oben" className="flex items-center gap-1.5">
          {exportKnoepfe(leisteFinger)}
        </span>
      )}
      {showAddRowButton &&
        (draftOpen ? (
          // As long as a draft is open, its control stands here: the button that opened it
          // would otherwise be the only visible way — and it would only open it again.
          <>
            <button
              onClick={() => void commitDraft()}
              disabled={draftSaving}
              className={`${knopfRund} border ${akzent('knopfMitRand')} px-2 py-1 text-xs transition-colors disabled:opacity-50${leisteFinger}`}
            >
              {draftSaving ? t('common.saving') : t('table.draftCommit')}
            </button>
            <button
              onClick={cancelDraft}
              disabled={draftSaving}
              className={`${knopfRund} border border-gray-200 dark:border-gray-700 px-2 py-1 text-xs text-gray-600 dark:text-gray-300 transition-colors hover:text-gray-800 dark:hover:text-gray-100 disabled:opacity-50${leisteFinger}`}
            >
              {t('common.cancel')}
            </button>
            {draftError && (
              <span className="text-xs text-red-600 dark:text-red-400">{draftError}</span>
            )}
          </>
        ) : (
          <button
            onClick={() => startAddRow()}
            data-testid="table-add-row"
            className={`text-xs ${akzent('zweitKnopf')} border ${knopfRund} px-2 py-1 transition-colors${leisteFinger}`}
          >
            {addRowConfig?.label || t('table.addRow')}
          </button>
        ))}
      {placed['top-right'].map(barAction)}
      {layoutPersist && (
        <span className="relative">
          <button
            onClick={() => setShowColumnsMenu((v) => !v)}
            data-testid="table-columns-menu"
            className={`text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200 border border-gray-200 dark:border-gray-700 ${knopfRund} px-2 py-1 transition-colors${leisteFinger}`}
          >
            {t('table.columnsMenu')} ▾
          </button>
          {showColumnsMenu && (
            <>
              <span className="fixed inset-0 z-40" onClick={() => setShowColumnsMenu(false)} />
              <span className="absolute right-0 top-full mt-1 z-50 block w-44 rounded-lg border border-gray-200 dark:border-gray-700 bg-white dark:bg-gray-800 p-2 shadow-xl">
                {allConfigCols.map((c) => (
                  <label
                    key={c.field}
                    // The 44 px target of the box (tablet) ends at its own entry, not in the next one (BA45).
                    className={`flex cursor-pointer items-center gap-2 overflow-y-clip rounded px-1.5 py-1 text-xs text-gray-700 dark:text-gray-200 hover:bg-gray-50 dark:hover:bg-gray-700${menueFinger}`}
                  >
                    <input
                      type="checkbox"
                      checked={!hiddenFields.includes(c.field)}
                      onChange={() => toggleHidden(c.field)}
                      className={`rounded border-gray-300 dark:border-gray-600 ${akzent('hakenMenue')}`}
                    />
                    {c.title || c.field}
                  </label>
                ))}
                <button
                  onClick={resetLayout}
                  className={`mt-1 w-full rounded border border-gray-200 dark:border-gray-700 px-1.5 py-1 text-left text-xs text-gray-500 dark:text-gray-400 hover:text-gray-700 dark:hover:text-gray-200${menueFinger}`}
                >
                  {t('table.resetLayout')}
                </button>
              </span>
            </>
          )}
        </span>
      )}
      <ElementGearSlot />
    </span>
  ) : undefined;
  const toolbarStart =
    config.title || placed['top-left'].length > 0 ? (
      <span className="flex items-center gap-1.5">
        {config.title ? <ElementTitle inline>{config.title}</ElementTitle> : null}
        {placed['top-left'].map(barAction)}
      </span>
    ) : undefined;
  const footerStart =
    placed['bottom-left'].length > 0 ? (
      <span className="flex items-center gap-1.5">{placed['bottom-left'].map(barAction)}</span>
    ) : undefined;
  const footerEnd =
    placed['bottom-right'].length > 0 || (hasExport && !exportOben) ? (
      <span className="flex items-center gap-1.5">
        {placed['bottom-right'].map(barAction)}
        {!exportOben && exportKnoepfe()}
      </span>
    ) : undefined;

  const rowClick = opts.onRowClick;

  /**
   * Zebra and row height have been **three-valued** since ADR 0092: not set means “inherit”, not
   * “off”. The previous `?? false` would have intercepted every app-wide default at the element boundary —
   * a setting that reaches not a single existing table is none.
   */
  const stilAbweichung = {
    ...(opts.striped !== undefined ? { striped: opts.striped } : {}),
    ...(opts.compact !== undefined ? { compact: opts.compact } : {}),
  };

  const handleRowClick = rowClick
    ? (row: Row) =>
        handleAction(
          {
            type: rowClick.type,
            ...(rowClick.url !== undefined ? { url: rowClick.url } : {}),
            ...(rowClick.eventName !== undefined ? { eventName: rowClick.eventName } : {}),
            ...(rowClick.params !== undefined ? { params: rowClick.params } : {}),
          },
          row
        )
    : undefined;
  const handleSelectionChange =
    refName || shownHeaderActions.some((a) => a.bulk)
      ? (rows: Row[]) => {
          selectedRowsRef.current = rows;
          setSelectedRows(rows);
          if (refName) {
            ctx.register(refName, {
              value: rows[0] ?? null,
              _type: 'table',
              selectedRows: rows,
              rows: dataRef.current,
            });
            scheduleSelectionReload();
          }
        }
      : undefined;
  const emptyContent = (
    <EmptyState
      reason={emptyReason(element)}
      element={element}
      {...(opts.emptyText && emptyReason(element) === 'no-rows' ? { message: opts.emptyText } : {})}
    />
  );

  if (pendingMissing) {
    return (
      <Abschnittskarte karte={karte}>
        {/* `data-wartet`: the look at the page (Blick) then knows that the empty area is not a defect. */}
        <div
          data-wartet=""
          className="flex h-full items-center justify-center px-4 py-10 text-sm text-gray-400 dark:text-gray-500"
        >
          {opts.pendingParamsMessage ?? t('table.pendingParams')}
        </div>
      </Abschnittskarte>
    );
  }

  return (
    <>
      {/* Error hint and table share the height of the element: the table takes what the
              hint leaves over. With `h-full` next to it it was too high by the hint's height, and the shell
              cut off at the bottom — paging, footer actions and export disappeared (ADR 0201). The
              title has stood in the header bar of the table since ADR 0337. */}
      <Abschnittskarte karte={karte}>
        <div className="flex h-full min-h-0 flex-col">
          {aktionsFehler !== null && (
            <div
              role="alert"
              data-testid="table-action-error"
              className={`mb-2 flex items-start gap-2 rounded border border-red-300 bg-red-50 px-3 py-2 text-sm text-red-800 dark:border-red-700 dark:bg-red-900/20 dark:text-red-300${karte.aktiv ? ' mx-[var(--table-cell-px,0.75rem)] mt-3' : ''}`}
            >
              <span className="min-w-0 flex-1">{saveFailureLine(aktionsFehler, t)}</span>
              <button
                type="button"
                aria-label={t('common.close')}
                className="shrink-0 rounded px-1 hover:bg-red-100 dark:hover:bg-red-900/40"
                onClick={() => setAktionsFehler(null)}
              >
                ×
              </button>
            </div>
          )}
          {opts.cards ? (
            <CardList
              data={data}
              columns={columns}
              slots={cardSlots(
                visibleCols.map((c) => c.field),
                opts
              )}
              ownBadge={ownBadgeFields(visibleCols)}
              {...(getRowId ? { getRowId } : {})}
              {...(opts.rowFormat && opts.rowFormat.length > 0
                ? {
                    rowClassName: (row: Row) =>
                      matchRowFormat(row, opts.rowFormat!, optikGeneration),
                  }
                : {})}
              {...(initialSorting.length > 0 ? { initialSorting } : {})}
              {...(opts.pagination !== false ? { step: pageSize } : {})}
              selectable={selectMode === 'none' ? false : selectMode}
              {...(handleRowClick ? { onRowClick: handleRowClick } : {})}
              {...(handleSelectionChange ? { onSelectionChange: handleSelectionChange } : {})}
              emptyContent={emptyContent}
              {...(toolbar ? { toolbar } : {})}
              {...(toolbarStart ? { toolbarStart } : {})}
              {...(footerStart ? { footerStart } : {})}
              {...(footerEnd ? { footerEnd } : {})}
              filters={!serverMode}
              {...(layoutPersist && storedLayout?.filters
                ? { initialColumnFilters: storedLayout.filters }
                : {})}
              {...(layoutPersist
                ? {
                    onColumnFiltersChange: (filters: Record<string, unknown>) =>
                      saveTableLayout(layoutTarget, { filters }, storedLayout),
                  }
                : {})}
            />
          ) : (
            <DataTable
              className="min-h-0 flex-1"
              data={data}
              columns={columns}
              {...(getRowId ? { getRowId } : {})}
              emptyContent={emptyContent}
              pagination={opts.pagination !== false}
              pageSize={pageSize}
              touch={opts.touch === true}
              {...stilAbweichung}
              // In the section card the appearance `card` is fulfilled — the card is already there. Its
              // remaining tokens (white header) would otherwise displace the table style of the app (spike G1).
              {...(opts.look && !((karte.aktiv || aufKarteMitInnenabstand) && opts.look === 'card')
                ? { look: opts.look }
                : {})}
              {...(karte.aktiv ? { abschnitt: true } : {})}
              {...(columnGroups.length > 0
                ? { columnGroups, columnGroupLook: columnGroupLook(opts.columnGroupLook) }
                : {})}
              {...(layoutPersist && storedLayout?.collapsedGroups
                ? { initialCollapsedGroups: storedLayout.collapsedGroups }
                : {})}
              {...(layoutPersist && columnGroups.length > 0
                ? {
                    onCollapsedGroupsChange: (collapsedGroups: string[]) =>
                      saveTableLayout(layoutTarget, { collapsedGroups }, storedLayout),
                  }
                : {})}
              selectable={selectMode === 'multi' ? 'multi' : selectMode === 'single'}
              {...(opts.rowFormat && opts.rowFormat.length > 0
                ? {
                    rowClassName: (row: Row) =>
                      matchRowFormat(row, opts.rowFormat!, optikGeneration),
                  }
                : {})}
              {...(initialSorting.length > 0 ? { initialSorting } : {})}
              {...(canReorderRows ? { rowReorder: { onReorder: handleReorder } } : {})}
              {...(opts.resizableColumns ? { resizable: true } : {})}
              {...(opts.reorderableColumns ? { reorderable: true } : {})}
              {...(responsiv ? { responsive: true } : {})}
              {...(opts.virtualized ? { virtualized: true } : {})}
              {...(opts.layoutMode
                ? { layoutMode: opts.layoutMode }
                : generationZwei
                  ? { layoutMode: 'fill' as const }
                  : {})}
              {...(generationZwei
                ? {
                    emptyFillsWidth: true,
                    pagerOnlyWhenNeeded: opts.pagerAlways !== true,
                    alignSortableHeaders: true,
                  }
                : {})}
              {...(opts.filterRow
                ? { filterRow: opts.filterRow }
                : generationZwei
                  ? { filterRow: 'collapsed' as const }
                  : {})}
              {...(serverMode
                ? {
                    manualServer: true,
                    serverTotal: serverRows.total,
                    serverLoading: serverRows.isLoading,
                    serverPageResetKey: serverBezug,
                    onServerStateChange: handleServerState,
                    // Header and footer show the number over the filtered total, not over the page.
                    footerValues: serverFooterValues,
                    headerValues: serverHeaderValues,
                  }
                : {})}
              {...(layoutPersist && storedLayout?.columnWidths
                ? { initialColumnSizing: storedLayout.columnWidths }
                : {})}
              {...(layoutPersist && storedLayout?.columnOrder
                ? { initialColumnOrder: storedLayout.columnOrder }
                : {})}
              {...(layoutPersist && storedLayout?.filters
                ? { initialColumnFilters: storedLayout.filters }
                : {})}
              {...(layoutPersist
                ? {
                    onSortingChange: (sorting: { id: string; desc: boolean }[]) =>
                      saveTableLayout(layoutTarget, { sorting }, storedLayout),
                    onColumnSizingChange: (columnWidths: Record<string, number>) =>
                      saveTableLayout(layoutTarget, { columnWidths }, storedLayout),
                    onColumnOrderChange: (columnOrder: string[]) =>
                      saveTableLayout(layoutTarget, { columnOrder }, storedLayout),
                    onColumnFiltersChange: (filters: Record<string, unknown>) =>
                      saveTableLayout(layoutTarget, { filters }, storedLayout),
                  }
                : {})}
              {...(dependentFilters ? { dependentFilters: true } : {})}
              {...(opts.groupBy ? { groupBy: opts.groupBy } : {})}
              {...(groupAccessor ? { groupAccessor } : {})}
              {...(opts.groupStartOpen !== undefined
                ? { groupStartOpen: opts.groupStartOpen }
                : {})}
              {...(detailFields.length > 0
                ? {
                    renderExpanded: (row: Row) =>
                      expandedRows.has(row) ? (
                        <div className="grid grid-cols-2 gap-x-6 gap-y-1 border-b border-gray-100 dark:border-gray-700 bg-gray-50/60 px-8 py-3">
                          {detailFields.map((f) => {
                            const col = (config.columns ?? []).find((c) => c.field === f);
                            return (
                              <div key={f} className="flex gap-2 text-xs">
                                <span className="min-w-28 shrink-0 text-gray-400 dark:text-gray-500">
                                  {col?.title ?? f}
                                </span>
                                <span className="text-gray-700 dark:text-gray-200">
                                  {col
                                    ? formatCell(columnValue(row, col), col.formatter, {
                                        locale,
                                        row,
                                        rowIndex: 0,
                                        generation: optikGeneration,
                                      })
                                    : cellText(row[f])}
                                </span>
                              </div>
                            );
                          })}
                        </div>
                      ) : null,
                  }
                : {})}
              {...(handleRowClick ? { onRowClick: handleRowClick } : {})}
              {...(handleSelectionChange ? { onSelectionChange: handleSelectionChange } : {})}
              {...(draftOpen && draftRow ? { draftRow } : {})}
              {...(toolbar ? { toolbar } : {})}
              {...(toolbarStart ? { toolbarStart } : {})}
              {...(footerStart ? { footerStart } : {})}
              {...(footerEnd ? { footerEnd } : {})}
            />
          )}
        </div>
      </Abschnittskarte>

      {draftValues !== null && addRowMode === 'dialog' && addRowConfig && (
        <AddRowModal
          appId={appId}
          title={addRowConfig.title ?? addRowConfig.label ?? t('table.addRow')}
          fields={addRowFields}
          initialValues={draftValues}
          onSubmit={submitAddRow}
          onClose={cancelDraft}
        />
      )}

      {pendingConfirm &&
        (() => {
          const confirm = resolveConfirmForRow(pendingConfirm.confirm, pendingConfirm.row);
          return (
            <ConfirmDialog
              title={confirm.title}
              text={confirm.text}
              onConfirm={() => {
                runTableAction(pendingConfirm.action, pendingConfirm.row);
                setPendingConfirm(null);
              }}
              onCancel={() => setPendingConfirm(null)}
            />
          );
        })()}
    </>
  );
}

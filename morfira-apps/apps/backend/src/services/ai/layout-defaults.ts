/**
 * Element-type-aware layout defaults for the agent build path. Pure and unit-tested: given the
 * existing layout items and an element type, compute
 * the grid slot for the next element — full-width rows for data-heavy elements, small metric
 * tiles that pack side by side within a row, centered columns for forms. Replaces the former
 * hardcoded `{ w: 6, h: 4 }` append in `add_element`; the manual page editor is untouched.
 */

/** The page grid (layout v3): 12 columns, rowHeight 60px — see application_page_layout. */
export const GRID_COLS = 12;

export interface SlotSize {
  w: number;
  h: number;
  /** Center the element horizontally when it starts a new row (forms). */
  centered?: boolean;
}

/** Unknown element types (runtime manifests, skill elements) keep the historical default. */
const FALLBACK_SIZE: SlotSize = { w: 6, h: 4 };

/**
 * Default slot per shipped element type. Data, not code — a new/absent type simply falls back.
 * Groups: full-width rows (tables, boards, embeds), half-width blocks (charts, cards), quarter
 * tiles (KPI-like metrics — these pack side by side), inputs (filter bars) and centered forms.
 */
const SIZE_BY_TYPE: Record<string, SlotSize> = {
  // Page header / text content — full width, low. The page header (ADR 0482) measures its height at
  // runtime from the content; a row is only the space in the grid, not a measure.
  'page-header': { w: 12, h: 1 },
  text: { w: 12, h: 2 },
  markdown: { w: 12, h: 3 },
  html: { w: 12, h: 4 },

  // Metric tiles — quarter width, pack side by side (3–4 per row).
  kpi: { w: 3, h: 2 },
  sparkline: { w: 3, h: 2 },
  status: { w: 3, h: 2 },
  progress: { w: 3, h: 2 },
  computed: { w: 3, h: 2 },
  gauge: { w: 3, h: 3 },
  comparison: { w: 4, h: 3 },
  'metric-group': { w: 12, h: 3 },

  // Filter-bar inputs and small actions. `input`/`number-input`/`toggle` fell back, until the
  // demo runs, to the fallback size 6×4 — in the section `full` a search field of a good 260 px height,
  // whose empty space no linter saw (demo finding L8/A9).
  input: { w: 4, h: 2 },
  'number-input': { w: 3, h: 2 },
  toggle: { w: 3, h: 1 },
  datepicker: { w: 3, h: 2 },
  dropdown: { w: 3, h: 2 },
  multiselect: { w: 3, h: 2 },
  'date-range': { w: 4, h: 2 },
  search: { w: 4, h: 2 },
  'workflow-trigger': { w: 4, h: 2 },
  button: { w: 3, h: 1 },
  // A closed dialog draws nothing (ADR 0308) — with the fallback size 6×4 it left
  // an empty area of a good 260 px on the page. One row suffices for it to be in the layout.
  dialog: { w: 12, h: 1 },
  link: { w: 3, h: 1 },
  'saved-views': { w: 12, h: 1 },

  // Main content — full-width rows.
  table: { w: 12, h: 6 },
  spreadsheet: { w: 12, h: 6 },
  'pivot-table': { w: 12, h: 6 },
  kanban: { w: 12, h: 6 },
  // Taller than the table (ADR 0308): the month has six week rows with bar tracks, the
  // resource view one row per column — at h 6 (400 px) hardly anything of it was visible.
  calendar: { w: 12, h: 8 },
  swimlane: { w: 12, h: 5 },
  timeline: { w: 12, h: 5 },
  sankey: { w: 12, h: 5 },
  'approval-inbox': { w: 12, h: 5 },
  'workflow-interaction': { w: 12, h: 5 },
  'sql-editor': { w: 12, h: 6 },
  'sql-builder': { w: 12, h: 6 },
  container: { w: 12, h: 6 },
  tabs: { w: 12, h: 6 },
  iframe: { w: 12, h: 6 },
  'pdf-preview': { w: 12, h: 8 },

  // Half-width blocks — two per row.
  chart: { w: 6, h: 5 },
  tree: { w: 6, h: 6 },
  json: { w: 6, h: 5 },
  image: { w: 6, h: 4 },
  'record-history': { w: 6, h: 5 },
  'knowledge-context': { w: 4, h: 6 },
  notebook: { w: 12, h: 16 },
  'knowledge-coverage': { w: 12, h: 8 },
  'knowledge-interview': { w: 12, h: 10 },
  'agent-overview': { w: 12, h: 5 },
  'transfer-list': { w: 6, h: 5 },
  'file-upload': { w: 6, h: 3 },
  'workflow-status': { w: 6, h: 4 },
  'ai-chat': { w: 6, h: 7 },
  knowledge: { w: 6, h: 6 },
  'ai-summary': { w: 6, h: 4 },
  'detail-card': { w: 4, h: 5 },

  // Forms — centered column, never full width.
  'record-form': { w: 8, h: 7, centered: true },
  form: { w: 8, h: 6, centered: true },
};

export function defaultSlotSize(elementType: string): SlotSize {
  return SIZE_BY_TYPE[elementType] ?? FALLBACK_SIZE;
}

export interface SizeConstraints {
  minW: number;
  maxW: number;
  minH: number;
  /**
   * Minimum width in the **detail column** next to a list (`main` + `side`, finding D13). If missing,
   * `minW` applies. A form is in its intended place there — the column scrolls, and
   * `generate_crud_page` builds the same shape (8 + 4) —, but otherwise never narrower than 6.
   */
  sideMinW?: number;
}

const DEFAULT_CONSTRAINTS: SizeConstraints = { minW: 2, maxW: GRID_COLS, minH: 1 };

/**
 * Hard per-type bounds (Phase 1) — data, not code. The composer clamps every computed slot to
 * these, so a table can never be squeezed to half width and a KPI tile never stretches across
 * the page. Types without an entry get the permissive defaults.
 */
const CONSTRAINTS_BY_TYPE: Record<string, Partial<SizeConstraints>> = {
  // Data-heavy elements need room — never narrower than 8 of 12 columns.
  table: { minW: 8, minH: 4 },
  spreadsheet: { minW: 8, minH: 4 },
  'pivot-table': { minW: 8, minH: 4 },
  kanban: { minW: 8, minH: 4 },
  calendar: { minW: 8, minH: 4 },
  'approval-inbox': { minW: 8, minH: 3 },
  'workflow-interaction': { minW: 8, minH: 3 },
  swimlane: { minW: 8, minH: 3 },
  timeline: { minW: 6, minH: 3 },
  chart: { minW: 4, minH: 3 },

  // Metric tiles stay tiles — half width at most.
  kpi: { maxW: 6, minH: 2 },
  sparkline: { maxW: 6, minH: 2 },
  status: { maxW: 6, minH: 2 },
  progress: { maxW: 6, minH: 2 },
  computed: { maxW: 6, minH: 2 },
  gauge: { maxW: 6, minH: 2 },

  // Forms live in a readable centered column — neither cramped nor page-wide.
  // minH 2: a form with one field row needs 2 rows (EL7); the height comes from the fields.
  'record-form': { minW: 6, maxW: 10, minH: 2, sideMinW: 4 },
  form: { minW: 6, maxW: 10, minH: 4, sideMinW: 4 },
};

export function sizeConstraints(elementType: string): SizeConstraints {
  return { ...DEFAULT_CONSTRAINTS, ...CONSTRAINTS_BY_TYPE[elementType] };
}

/** Does an element fit into a detail column of width `w` (`main` + `side`)? */
export function fitsSideColumn(elementType: string, w: number): boolean {
  const c = sizeConstraints(elementType);
  return (c.sideMinW ?? c.minW) <= w;
}

/** Clamp a proposed slot to the type's hard bounds (width additionally to the grid). */
export function clampToConstraints(
  elementType: string,
  w: number,
  h: number
): { w: number; h: number } {
  const c = sizeConstraints(elementType);
  return {
    w: Math.min(GRID_COLS, Math.max(c.minW, Math.min(c.maxW, w))),
    h: Math.max(c.minH, h),
  };
}

interface NormalizedItem {
  x: number;
  y: number;
  w: number;
  h: number;
}

/**
 * Compute the slot for the next element: pack it into the current (last) row when it has the
 * same height and enough free columns — consecutive KPI tiles form one row — otherwise start a
 * new row below everything (centered for forms). Deterministic; never overlaps existing items.
 */
export function placeElement(
  items: ReadonlyArray<Record<string, unknown>>,
  elementType: string
): { x: number; y: number; w: number; h: number } {
  const size = defaultSlotSize(elementType);
  const norm: NormalizedItem[] = items.map((it) => ({
    x: Number(it['x']) || 0,
    y: Number(it['y']) || 0,
    w: Number(it['w']) || 0,
    h: Number(it['h']) || 0,
  }));
  const nextY = norm.reduce((m, it) => Math.max(m, it.y + it.h), 0);

  if (norm.length > 0 && !size.centered) {
    // The "current row" = all items sharing the highest top edge. Pack only height-equal
    // elements (uniform rows read as designed, mixed heights as accidental).
    const lastRowY = Math.max(...norm.map((it) => it.y));
    const row = norm.filter((it) => it.y === lastRowY);
    const rowEnd = Math.max(...row.map((it) => it.x + it.w));
    const rowHeight = Math.max(...row.map((it) => it.h));
    if (rowHeight === size.h && rowEnd + size.w <= GRID_COLS) {
      return { x: rowEnd, y: lastRowY, w: size.w, h: size.h };
    }
  }

  const x = size.centered ? Math.floor((GRID_COLS - size.w) / 2) : 0;
  return { x, y: nextY, w: size.w, h: size.h };
}

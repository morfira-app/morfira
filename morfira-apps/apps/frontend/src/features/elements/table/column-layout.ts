/**
 * Column widths of the table (ADR 0081).
 *
 * **The problem:** the table renders `<table class="w-full">` without `table-layout: fixed`, so the
 * browser continuously calculates the widths from the **content**. If someone sets a header filter,
 * the content changes — and all columns jump to new widths. On every keystroke in the
 * filter field. That is not a cosmetic flaw: you lose the spot you are aiming at.
 *
 * **The solution** is not to guess the widths, but to determine them **once** and then
 * hold them. Measuring is done on the data, not on the DOM: a character estimate is deterministic,
 * purely testable and needs no render pass — and it is exactly as accurate as a
 * column width needs to be.
 */

/**
 * How the table determines its column widths.
 *
 * - `fitData` — measured on the content, the table is as wide as its columns (ADR 0263).
 * - `fill` — measured like `fitData`, but at least as wide as the element: a surplus stretches the
 *   columns, too little room **never** squeezes, the table then scrolls sideways (ADR 0457).
 * - `fitColumns` — estimated and stretched to the element width **or squeezed** (ADR 0081).
 * - `auto` — the browser calculates continuously.
 */
export type TableLayoutMode = 'fitData' | 'fill' | 'fitColumns' | 'auto';

export interface LayoutColumn {
  id: string;
  /** Explicitly configured width in px — it always wins. */
  width?: number;
  /** Heading; it is the lower bound, because a truncated title helps nobody. */
  title?: string;
}

/** Average character width at `text-sm` (14 px) in a sans-serif font. */
const CHAR_PX = 7.2;
/** Cell padding left + right (`px-3` = 12 px per side) plus a buffer for sort arrows. */
const CELL_PADDING = 34;
/** Lower bound — below it a column is no longer usable, even if it is empty. */
const MIN_WIDTH = 64;
/**
 * Upper bound per column. A free-text field with 400 characters must not blow up the table; whoever needs the
 * full text expands the row or drags the column wider.
 */
const MAX_WIDTH = 420;
/**
 * This many rows enter the estimate. More costs time and changes little in the result —
 * the longest values, experience shows, do not first begin at row 200.
 */
const SAMPLE_ROWS = 100;

/** Visible length of a cell value. `null`/`undefined` count as empty, not as “null”. */
function valueLength(value: unknown): number {
  if (value === null || value === undefined) return 0;
  if (typeof value === 'string') return value.length;
  if (typeof value === 'number' || typeof value === 'boolean') return String(value).length;
  // Objects/arrays end up in the cell as JSON via `cellText` — the length there is uselessly
  // large, hence a fixed, moderate contribution.
  return 24;
}

function clamp(px: number): number {
  return Math.max(MIN_WIDTH, Math.min(MAX_WIDTH, Math.round(px)));
}

/**
 * Lower bound of a **measured** column (ADR 0263). Smaller than with the estimate: measured is
 * measured — a column “Nr” with single-digit values needs no 64 px, and exactly the inflating
 * of narrow columns was noticed in the estimate.
 */
const MIN_MEASURED = 40;

/** Bring a measured content width into the bounds — the same capping as estimated above. */
export function clampContentWidth(px: number): number {
  return Math.max(MIN_MEASURED, Math.min(MAX_WIDTH, Math.round(px)));
}

/**
 * The natural width of a column: the longer of heading and longest value.
 *
 * Deliberately over **all** rows passed in and not over the filtered ones — otherwise exactly what is to be
 * fixed would be back.
 */
export function naturalWidth(
  column: LayoutColumn,
  rows: readonly Record<string, unknown>[]
): number {
  if (column.width !== undefined) return column.width;

  let longest = (column.title ?? column.id).length;
  const limit = Math.min(rows.length, SAMPLE_ROWS);
  for (let i = 0; i < limit; i += 1) {
    const length = valueLength(rows[i]?.[column.id]);
    if (length > longest) longest = length;
  }
  return clamp(longest * CHAR_PX + CELL_PADDING);
}

/**
 * Widths per column id for the chosen mode.
 *
 * `auto` deliberately returns **nothing**: there the browser is meant to calculate as before (and, as before,
 * jump when filtering) — whoever chooses that explicitly has a reason.
 *
 * `fitColumns` distributes the available width **proportionally to the natural width**, instead of
 * dividing it evenly: a date column does not need as much room as a label, and
 * equally wide columns look tidy, but read worse.
 */
export function computeColumnWidths(
  columns: readonly LayoutColumn[],
  rows: readonly Record<string, unknown>[],
  mode: TableLayoutMode,
  availableWidth?: number
): Record<string, number> {
  if (mode === 'auto' || columns.length === 0) return {};

  const natural = new Map(columns.map((c) => [c.id, naturalWidth(c, rows)]));
  if (mode === 'fitData') return Object.fromEntries(natural);

  // fitColumns: stretch or squeeze the free columns to the room that the fixed ones leave over.
  // An explicitly configured width stays what it is — it was a decision. That is why
  // it does not count into the factor either: calculated over all columns but applied only to the free
  // ones, the sum was above the available width when squeezing, and the table scrolled
  // sideways (roofing demo, “Material nachbestellen” (reorder material): 595 instead of 580 px).
  const fest = columns.reduce((sum, c) => sum + (c.width ?? 0), 0);
  const frei = columns.reduce(
    (sum, c) => (c.width === undefined ? sum + (natural.get(c.id) ?? MIN_WIDTH) : sum),
    0
  );
  if (!availableWidth || availableWidth <= 0 || frei === 0) return Object.fromEntries(natural);

  const factor = Math.max(0, availableWidth - fest) / frei;
  const out: Record<string, number> = {};
  for (const column of columns) {
    // Downward the minimum width stays (better to scroll sideways than unreadable); no capping upward
    // — the upper bound caps the estimate, not the room that is to be filled.
    out[column.id] =
      column.width ??
      Math.max(MIN_WIDTH, Math.round((natural.get(column.id) ?? MIN_WIDTH) * factor));
  }
  return out;
}

/**
 * The widths, **held stable**.
 *
 * Two cases, one behavior: in client operation the table gets the whole list, there filtering does not change
 * the data basis anyway. In **server operation**, however, only the filtered page comes — and then the jumping
 * would return through the back door. Therefore the first
 * reliable calculation is held and discarded only when the columns themselves change.
 *
 * Deliberately a ref and not state: a state change would re-render and thereby trigger the same jump
 * that the calculation is meant to prevent.
 */
export function stableColumnWidths(
  cache: { key: string; widths: Record<string, number> } | null,
  columns: readonly LayoutColumn[],
  rows: readonly Record<string, unknown>[],
  mode: TableLayoutMode,
  availableWidth?: number
): { key: string; widths: Record<string, number> } | null {
  if (mode === 'auto' || columns.length === 0) return null;

  // The key reflects what justifies a recalculation: the columns and the target width.
  // The rows are deliberately NOT in it — they are the reason for the freezing.
  const key = `${mode}|${columns.map((c) => `${c.id}:${c.width ?? ''}`).join(',')}|${availableWidth ?? ''}`;
  if (cache && cache.key === key) return cache;

  // Without rows the calculation carries only the headings — that is a poor basis.
  // Better to keep the old state and recalculate on the next record.
  if (rows.length === 0 && cache) return cache;

  return { key, widths: computeColumnWidths(columns, rows, mode, availableWidth) };
}

/** A column for “Fill full width, never squeeze”: fixed width or measured. */
export interface FillColumn {
  id: string;
  /** Dragged or configured — a decision that the stretching does not touch. */
  fixed?: number;
  /** Measured content width (ADR 0263); if it is missing, nothing can be calculated. */
  measured?: number;
  /**
   * `false`: the column gets nothing of the surplus as long as another can take it — a
   * number, a date or a badge does not become more readable through width, a label does
   * (ADR 0476). Without it as before: proportional.
   */
  grow?: boolean;
}

/**
 * “Fill full width, never squeeze” (ADR 0457): width per column and of the table.
 *
 * `fitColumns` squeezes down to the minimum width — then values wrap character by character (“wisse|ns-|gaert|
 * ner” on the phone). Here the **measured** width is the lower bound of every column: if the room suffices
 * (`available`, the width of the element without leading columns), the measured columns are stretched
 * proportionally until the table fills the element; if it does not, every column stays at its
 * measurement, and the table is wider than the element — it scrolls sideways within its frame.
 *
 * Fixed widths (dragged, configured) stay what they are. `null` as long as a column has no
 * width yet (measuring pass) — then the browser calculates.
 *
 * If some columns carry `grow: false` (number, date, badge — ADR 0476, from appearance generation 2 on),
 * the surplus goes only to the others; without such settings the function calculates as before.
 */
export function fillColumnWidths(
  columns: readonly FillColumn[],
  available: number | undefined
): { widths: Record<string, number>; total: number } | null {
  let fest = 0;
  let gemessen = 0;
  for (const c of columns) {
    if (c.fixed !== undefined) fest += c.fixed;
    else if (c.measured !== undefined) gemessen += c.measured;
    else return null;
  }
  const raum = available !== undefined && available > 0 ? Math.floor(available) : 0;
  const frei = columns.filter((c) => c.fixed === undefined);
  // Who takes the surplus (ADR 0476): the columns without `grow: false` — if there are none, all. The
  // others stay at their measurement and count like fixed widths.
  const nehmer =
    frei.some((c) => c.grow === false) && frei.some((c) => c.grow !== false)
      ? frei.filter((c) => c.grow !== false)
      : frei;
  const starr = frei.reduce((s, c) => (nehmer.includes(c) ? s : s + (c.measured ?? 0)), 0);
  const basis = gemessen - starr;
  // Only stretch, never squeeze: the factor is at least 1.
  const faktor = basis > 0 && raum > fest + gemessen ? (raum - fest - starr) / basis : 1;
  const widths: Record<string, number> = {};
  let total = 0;
  let rest = faktor > 1 ? raum - fest - starr : 0;
  for (const c of columns) {
    let w: number;
    if (c.fixed !== undefined) w = c.fixed;
    else if (faktor > 1 && nehmer.includes(c)) {
      // The last stretching column takes the rounding remainder, so that the sum is exactly the element width
      // — one pixel too much would produce a sideways scroll without content.
      w = c === nehmer[nehmer.length - 1] ? rest : Math.floor((c.measured ?? 0) * faktor);
      rest -= w;
    } else w = c.measured ?? 0;
    widths[c.id] = w;
    total += w;
  }
  return { widths, total };
}

/**
 * The visible columns in display order — as TanStack orders them (`orderColumns`): first those
 * named in `columnOrder`, then the others in their order; hidden ones drop out.
 * Needed before the table exists: the start width when dragging (`size` of the column definition)
 * depends on the calculation of `fill`, and that needs the order (the rounding remainder goes to the
 * last column).
 */
export function sichtbareSpalten(
  ids: readonly string[],
  columnOrder: readonly string[],
  visibility: Readonly<Record<string, boolean>>
): string[] {
  const rest = [...ids];
  const geordnet: string[] = [];
  for (const id of columnOrder) {
    const i = rest.indexOf(id);
    if (i > -1) geordnet.push(...rest.splice(i, 1));
  }
  return [...geordnet, ...rest].filter((id) => visibility[id] !== false);
}

/**
 * **The displayed width of a column** as long as nobody has dragged it: configured → (`fill`)
 * stretched → measured (`fitData`, `fill` before the calculation) or estimated (`fitColumns`).
 *
 * The same width is the **start width when dragging** (ADR 0459, addendum to ADR 0457): TanStack
 * starts at `size` of the column definition. If the measurement stood there, a stretched
 * `fill` column jumped back to its measurement on the first grab (and a `fitColumns` column to
 * TanStack's default of 150 px).
 */
export function angezeigteBreite(
  mode: TableLayoutMode,
  quellen: {
    konfiguriert?: number | undefined;
    gestreckt?: number | undefined;
    gemessen?: number | undefined;
    geschaetzt?: number | undefined;
  }
): number | undefined {
  if (quellen.konfiguriert !== undefined) return quellen.konfiguriert;
  if (mode === 'fill') return quellen.gestreckt ?? quellen.gemessen;
  if (mode === 'fitData') return quellen.gemessen;
  return quellen.geschaetzt;
}

/**
 * Formats that do not become more readable through additional width (ADR 0476): number, money, date, badge,
 * traffic light … When filling the width, the surplus goes to the other columns from appearance generation 2 on.
 */
const SCHMALE_FORMATE: ReadonlySet<string> = new Set([
  'money',
  'datetime',
  'number',
  'percent',
  'bytes',
  'duration',
  'relativeTime',
  'shortId',
  'tickCross',
  'badge',
  'traffic',
  'star',
  'image',
  'color',
  'rownum',
]);

/** Whether a column needs nothing of the surplus when filling — format or alignment say so. */
export function bleibtSchmal(col: {
  formatter?: { type: string } | undefined;
  align?: string | undefined;
}): boolean {
  if (col.align === 'right' || col.align === 'center') return true;
  return col.formatter !== undefined && SCHMALE_FORMATE.has(col.formatter.type);
}

/** Character width at `text-xs` (12 px), the font size of the row buttons. */
const ACTION_CHAR_PX = 6.6;
/** Per button: padding (`px-1.5`) plus spacing to the neighbor (`gap-1`). */
const ACTION_BUTTON_PAD = 16;
/** Symbol in the button (`h-3.5 w-3.5`) plus its spacing to the text. */
const ACTION_ICON_PX = 18;

/** Big buttons (ADR 0390): `text-sm` instead of `text-xs`, `px-3` plus gap to the neighbor. */
const TOUCH_CHAR_PX = 8.5;
const TOUCH_BUTTON_PAD = 32;

/** A button as it appears in a row — only what determines its width. */
export interface ActionButtonShape {
  label?: string;
  icon?: boolean;
}

/**
 * Width of the action column: the widest row, measured on the buttons that **appear** there.
 *
 * Until now the column was measured like any other on its heading (“Aktionen” (actions)) — 92 px.
 * With more than one labeled action it overflowed, and the rear buttons were
 * cut off; in the note list of the Knowledge app “Teilen” (share), “Nur für mich” (only for me) and “Löschen” (delete). It is measured
 * per row, because actions with a condition (`visibleIf`) do not appear everywhere — two that
 * exclude each other should not both get room.
 */
export function actionsColumnWidth(
  rows: readonly (readonly ActionButtonShape[])[],
  /** Big buttons (`options.touch`, ADR 0390): larger font, more padding, gap in between. */
  touch = false
): number {
  const zeichen = touch ? TOUCH_CHAR_PX : ACTION_CHAR_PX;
  const polster = touch ? TOUCH_BUTTON_PAD : ACTION_BUTTON_PAD;
  let widest = 0;
  for (const buttons of rows) {
    const width = buttons.reduce(
      (sum, b) => sum + (b.label ?? '').length * zeichen + polster + (b.icon ? ACTION_ICON_PX : 0),
      0
    );
    if (width > widest) widest = width;
  }
  // The heading is the lower bound — as with every column; no capping upward, because a
  // truncated button is none.
  return Math.max(MIN_WIDTH, Math.round(widest + CELL_PADDING));
}

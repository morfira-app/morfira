/**
 * Preparation of a single cell value for the SQL result table (shared by the DB console and the
 * runtime SQL elements). JSONB columns arrive as a JS object/array and would become
 * `[object Object]` with `String()` — instead we deliver a compact preview plus a switch for
 * whether a detail pop-up with the complete, formatted output makes sense. Pure functions (tested).
 */

/** Maximum length of the single-line in-cell preview before it is truncated. */
const PREVIEW_MAX = 80;

export interface CellValueView {
  /** Compact, single-line presentation in the table cell. */
  preview: string;
  /** True if the full value is richer than the preview (object/array or long/multi-line text). */
  expandable: boolean;
}

/** `JSON.stringify` that never throws (cyclic structures → `String(value)` fallback). */
function safeJson(value: unknown, indent?: number): string {
  try {
    return JSON.stringify(value, null, indent);
  } catch {
    return String(value);
  }
}

/**
 * Complete, formatted presentation for the detail pop-up: prettily indented JSON for
 * objects/arrays, the raw text (incl. line breaks) for everything else.
 */
export function formatCellFull(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return safeJson(value, 2);
  return String(value);
}

/**
 * Sort/filter value for the DataTable `accessor`: primitives stay **raw** (so that numbers sort
 * numerically and ISO timestamps chronologically), objects/arrays become single-line JSON,
 * so that header filters hit their content instead of just `[object Object]`.
 */
export function cellSortValue(value: unknown): unknown {
  if (value !== null && typeof value === 'object') return safeJson(value);
  return value;
}

/** Compact cell preview + whether a detail pop-up adds anything. */
export function cellValueView(value: unknown): CellValueView {
  if (value === null || value === undefined) return { preview: '', expandable: false };

  // Objects/arrays (JSONB): always expandable — single-line JSON as preview, pretty JSON in the
  // pop-up.
  if (typeof value === 'object') {
    const json = safeJson(value);
    return {
      preview: json.length > PREVIEW_MAX ? `${json.slice(0, PREVIEW_MAX)}…` : json,
      expandable: true,
    };
  }

  const str = String(value);
  const newline = str.indexOf('\n');
  const multiline = newline !== -1;
  if (multiline || str.length > PREVIEW_MAX) {
    const firstLine = multiline ? str.slice(0, newline) : str;
    return { preview: `${firstLine.slice(0, PREVIEW_MAX)}…`, expandable: true };
  }
  return { preview: str, expandable: false };
}

import { currentCurrency, currentFormatLocale } from '../../../lib/format-locale.js';
import type { SheetState, SpreadsheetColumn } from './spreadsheet-model.js';

/**
 * Formats, cell styles, conditional formatting and column validation of the `spreadsheet` element
 * (ADR 0050, expansion stage B) — pure and framework-free. Display formatting runs via `Intl`
 * (language-aware); styles are a thin matrix over the cell grid (`styles[cellKey]`), colors
 * exclusively as curated, dark-mode-capable tones (Tailwind pairs in `toneClasses`) instead of
 * free color values. Validation marks (Excel-style), it never blocks input.
 */
export type ColumnFormat = 'text' | 'number' | 'currency' | 'percent' | 'date';
export type ColumnType = 'text' | 'number' | 'date' | 'select';
export type CellTone = 'red' | 'green' | 'amber' | 'blue';
export type CellAlign = 'left' | 'center' | 'right';

export interface CellStyle {
  bold?: boolean;
  italic?: boolean;
  align?: CellAlign;
  tone?: CellTone;
}

export interface ConditionalFormat {
  /** Column key; without it the rule applies to all columns. */
  column?: string;
  op: 'gt' | 'lt' | 'eq' | 'contains' | 'empty' | 'notEmpty';
  value?: string | number;
  tone: CellTone;
}

/** Cell key of the style matrix (`r:c`) — deliberately index-based like the grid itself. */
export function styleKey(row: number, col: number): string {
  return `${row}:${col}`;
}

/** Sets/merges a style onto a range (immutable); `null` fields remove the property. */
export function setRangeStyle(
  styles: Record<string, CellStyle>,
  range: { r1: number; c1: number; r2: number; c2: number },
  patch: Partial<Record<keyof CellStyle, CellStyle[keyof CellStyle] | null>>
): Record<string, CellStyle> {
  const next = { ...styles };
  for (let r = range.r1; r <= range.r2; r++) {
    for (let c = range.c1; c <= range.c2; c++) {
      const key = styleKey(r, c);
      const merged: CellStyle = { ...next[key] };
      for (const [k, v] of Object.entries(patch)) {
        if (v === null) delete merged[k as keyof CellStyle];
        else (merged as Record<string, unknown>)[k] = v;
      }
      if (Object.keys(merged).length === 0) delete next[key];
      else next[key] = merged;
    }
  }
  return next;
}

/** Reads a style value of the cursor cell (for toolbar toggle states). */
export function styleAt(
  styles: Record<string, CellStyle> | undefined,
  row: number,
  col: number
): CellStyle {
  return styles?.[styleKey(row, col)] ?? {};
}

/** Curated tone pairs (light background + dark variant) — the only cell colors. */
export const toneClasses: Record<CellTone, string> = {
  red: 'bg-red-100 dark:bg-red-900/40',
  green: 'bg-green-100 dark:bg-green-900/40',
  amber: 'bg-amber-100 dark:bg-amber-900/40',
  blue: 'bg-blue-100 dark:bg-blue-900/40',
};

/** Tailwind classes of a cell style (without tone — it competes with the selection coloring). */
export function styleClasses(style: CellStyle): string {
  const out: string[] = [];
  if (style.bold) out.push('font-semibold');
  if (style.italic) out.push('italic');
  if (style.align === 'center') out.push('text-center');
  if (style.align === 'right') out.push('text-right');
  return out.join(' ');
}

const ISO_DATE_RE = /^\d{4}-\d{2}-\d{2}/;

function asNumber(value: string): number | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const n = Number(trimmed);
  return Number.isFinite(n) ? n : null;
}

/**
 * Formats a (already calculated) display value according to column format and language.
 * Values that cannot be formatted (text in a number column, error values `#…`) stay unchanged.
 */
export function formatCellDisplay(
  value: string,
  format: ColumnFormat | undefined,
  locale: string = currentFormatLocale()
): string {
  if (!format || format === 'text' || value === '' || value.startsWith('#')) return value;
  if (format === 'date') {
    if (!ISO_DATE_RE.test(value.trim())) return value;
    const d = new Date(value.trim());
    return Number.isNaN(d.getTime()) ? value : new Intl.DateTimeFormat(locale).format(d);
  }
  const n = asNumber(value);
  if (n === null) return value;
  if (format === 'currency') {
    return new Intl.NumberFormat(locale, { style: 'currency', currency: currentCurrency() }).format(
      n
    );
  }
  if (format === 'percent') {
    return new Intl.NumberFormat(locale, { style: 'percent', maximumFractionDigits: 2 }).format(n);
  }
  return new Intl.NumberFormat(locale, { maximumFractionDigits: 10 }).format(n);
}

/**
 * Checks a cell value against the column type (empty is always valid — mandatory fields are
 * form domain). Deliberately the same semantics as the record schema coercion of the backend.
 */
export function validateCell(value: string, column: SpreadsheetColumn): boolean {
  const trimmed = value.trim();
  if (trimmed === '' || trimmed.startsWith('=')) return true;
  switch (column.type) {
    case 'number':
      return asNumber(trimmed) !== null;
    case 'date':
      return ISO_DATE_RE.test(trimmed) && !Number.isNaN(Date.parse(trimmed));
    case 'select':
      return !column.options || column.options.length === 0 || column.options.includes(trimmed);
    default:
      return true;
  }
}

/** The first matching conditional rule yields the tone (order = priority). */
export function conditionalTone(
  value: string,
  columnKey: string,
  rules: ConditionalFormat[] | undefined
): CellTone | null {
  if (!rules || rules.length === 0) return null;
  const trimmed = value.trim();
  const numeric = asNumber(trimmed);
  for (const rule of rules) {
    if (rule.column && rule.column !== columnKey) continue;
    switch (rule.op) {
      case 'empty':
        if (trimmed === '') return rule.tone;
        break;
      case 'notEmpty':
        if (trimmed !== '') return rule.tone;
        break;
      case 'contains':
        if (
          rule.value !== undefined &&
          trimmed.toLowerCase().includes(String(rule.value).toLowerCase())
        )
          return rule.tone;
        break;
      case 'eq':
        if (
          rule.value !== undefined &&
          (numeric !== null && typeof rule.value === 'number'
            ? numeric === rule.value
            : trimmed.toLowerCase() === String(rule.value).toLowerCase())
        )
          return rule.tone;
        break;
      case 'gt':
        if (numeric !== null && typeof rule.value === 'number' && numeric > rule.value)
          return rule.tone;
        break;
      case 'lt':
        if (numeric !== null && typeof rule.value === 'number' && numeric < rule.value)
          return rule.tone;
        break;
    }
  }
  return null;
}

/** Sets the display format of a column (immutable); `text` removes the format. */
export function setColumnFormat(
  sheet: SheetState,
  colIndex: number,
  format: ColumnFormat
): SheetState {
  return {
    ...sheet,
    columns: sheet.columns.map((c, i) => {
      if (i !== colIndex) return c;
      const next = { ...c };
      delete next.format;
      return format === 'text' ? next : { ...next, format };
    }),
  };
}

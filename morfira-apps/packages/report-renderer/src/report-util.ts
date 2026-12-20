import QRCode from 'qrcode';
import type {
  ReportCellFormat,
  ReportColumnSummary,
  ReportPage,
  ReportTableBlock,
  ReportTableColumn,
} from '@morfira/zod-schemas';
import type { ReportData } from './types.js';

/** Pure helpers for the report renderer (server + client identical, unit-tested). */

/** Map our page-size enum onto react-pdf's accepted page-size string. */
export function pdfPageSize(size: ReportPage['size']): 'A4' | 'LETTER' {
  return size === 'Letter' ? 'LETTER' : 'A4';
}

/** Resolve the rows backing a table block from the resolved data map (keyed by block id). */
export function selectRows(data: ReportData, block: { id: string }): Record<string, unknown>[] {
  const rows = data[block.id];
  return Array.isArray(rows) ? rows : [];
}

/** Effective columns for a table block: explicit columns, else inferred from the first row's keys. */
export function tableColumns(
  block: Pick<ReportTableBlock, 'columns'>,
  rows: Record<string, unknown>[]
): ReportTableColumn[] {
  if (block.columns.length > 0) return block.columns;
  const first = rows[0];
  if (!first) return [];
  return Object.keys(first).map((field) => ({
    field,
    header: field,
    align: 'left' as const,
    format: 'text' as const,
    summary: 'none' as const,
  }));
}

/** Stringify a cell value safely for PDF text (objects/arrays → JSON, null/undefined → ''). */
export function cellText(value: unknown): string {
  if (value === null || value === undefined) return '';
  if (typeof value === 'object') return JSON.stringify(value);
  return String(value);
}

/** Coerce a cell value to a finite number (accepts comma decimals), or NaN. */
function toNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  if (typeof value === 'string') return Number(value.replace(/\s/g, '').replace(',', '.'));
  return NaN;
}

/** Format a cell value per the column format (locale-aware via Intl); falls back to raw text. */
export function formatCell(
  value: unknown,
  format: ReportCellFormat = 'text',
  locale = 'de',
  // ISO 4217 (ADR 0590). Until then English meant US dollars — the language decided the currency.
  currency = 'EUR' // format-locale: ok (fallback only; the server always passes the instance currency)
): string {
  if (value === null || value === undefined || value === '') return '';
  if (format === 'text') return cellText(value);
  if (format === 'date') {
    const d = value instanceof Date ? value : new Date(value as string | number);
    return Number.isNaN(d.getTime()) ? cellText(value) : new Intl.DateTimeFormat(locale).format(d);
  }
  const num = toNumber(value);
  if (!Number.isFinite(num)) return cellText(value);
  if (format === 'currency') {
    return new Intl.NumberFormat(locale, {
      style: 'currency',
      currency,
    }).format(num);
  }
  return new Intl.NumberFormat(locale).format(num); // 'number'
}

/** Aggregate one column over the rows for the table summary row. `none` → null (no cell). */
export function aggregateColumn(
  rows: Record<string, unknown>[],
  field: string,
  summary: ReportColumnSummary
): number | null {
  if (summary === 'none') return null;
  if (summary === 'count') return rows.length;
  const nums = rows.map((r) => toNumber(r[field])).filter((n) => Number.isFinite(n));
  if (nums.length === 0) return 0;
  const sum = nums.reduce((a, b) => a + b, 0);
  return summary === 'avg' ? sum / nums.length : sum;
}

/** True if any column requests a summary aggregate (drives whether a summary row is drawn). */
export function hasSummary(block: Pick<ReportTableBlock, 'showSummary' | 'columns'>): boolean {
  return block.showSummary && block.columns.some((c) => c.summary && c.summary !== 'none');
}

// ── Chart geometry (pure; the renderer turns these into react-pdf <Svg> primitives) ─────────────

export interface ChartPoint {
  label: string;
  value: number;
}

/** Map rows → chart points using the configured label/value fields (non-numeric values → 0). */
export function chartPoints(
  rows: Record<string, unknown>[],
  labelField: string,
  valueField: string
): ChartPoint[] {
  return rows.map((r) => {
    const n = toNumber(r[valueField]);
    return { label: cellText(r[labelField]), value: Number.isFinite(n) ? n : 0 };
  });
}

/** A "nice" upper bound for the value axis (rounded to a 1/2/5 × 10ⁿ step ≥ max). */
export function niceMax(max: number): number {
  if (max <= 0) return 1;
  const pow = Math.pow(10, Math.floor(Math.log10(max)));
  for (const step of [1, 2, 5, 10]) {
    if (step * pow >= max) return step * pow;
  }
  return 10 * pow;
}

// ── QR code (pure; modules → run-length-merged rectangles in module units) ───────────────────────

export interface QrLayout {
  /** Module count per side (0 = could not encode). */
  size: number;
  /** Dark rectangles in module coordinates (x,y,w,h), merged horizontally per row. */
  rects: { x: number; y: number; w: number; h: number }[];
}

/** Encode `value` to a QR module layout. Empty/too-long input → an empty layout (size 0). */
export function qrLayout(value: string): QrLayout {
  try {
    const qr = QRCode.create(value || ' ', { errorCorrectionLevel: 'M' });
    const size = qr.modules.size;
    const data = qr.modules.data;
    const rects: QrLayout['rects'] = [];
    for (let row = 0; row < size; row++) {
      let runStart = -1;
      for (let col = 0; col <= size; col++) {
        const dark = col < size && data[row * size + col] === 1;
        if (dark && runStart < 0) runStart = col;
        else if (!dark && runStart >= 0) {
          rects.push({ x: runStart, y: row, w: col - runStart, h: 1 });
          runStart = -1;
        }
      }
    }
    return { size, rects };
  } catch {
    return { size: 0, rects: [] };
  }
}

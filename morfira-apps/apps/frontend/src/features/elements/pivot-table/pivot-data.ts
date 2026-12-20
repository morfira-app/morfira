/**
 * Pure pivot aggregation used by the `pivot-table` element. Kept separate from the
 * component so the (correctness-critical) aggregation can be unit-tested.
 */

export type PivotAgg = 'sum' | 'count' | 'avg' | 'min' | 'max';

export interface PivotInput {
  rows: Record<string, unknown>[];
  rowField: string;
  colField: string;
  valueField?: string;
  agg?: PivotAgg;
}

export interface PivotResult {
  /** Distinct column-header values, in first-seen order. */
  columns: string[];
  /** One entry per distinct row-field value, with a cell per column + a total. */
  data: Array<{ row: string; cells: Record<string, number>; total: number }>;
}

function toNumber(value: unknown): number {
  if (typeof value === 'number') return value;
  const n = parseFloat(String(value ?? ''));
  return Number.isFinite(n) ? n : 0;
}

function aggregate(values: number[], agg: PivotAgg): number {
  if (values.length === 0) return 0;
  switch (agg) {
    case 'count':
      return values.length;
    case 'avg':
      return values.reduce((a, b) => a + b, 0) / values.length;
    case 'min':
      return Math.min(...values);
    case 'max':
      return Math.max(...values);
    case 'sum':
    default:
      return values.reduce((a, b) => a + b, 0);
  }
}

export function buildPivot(input: PivotInput): PivotResult {
  const { rows, rowField, colField, valueField, agg = 'sum' } = input;
  const columns: string[] = [];
  const colSeen = new Set<string>();
  const rowOrder: string[] = [];
  // rowKey -> colKey -> collected numbers
  const buckets = new Map<string, Map<string, number[]>>();

  for (const r of rows) {
    const rowKey = String(r[rowField] ?? '');
    const colKey = String(r[colField] ?? '');
    const num = agg === 'count' ? 1 : toNumber(valueField ? r[valueField] : 1);

    if (!colSeen.has(colKey)) {
      colSeen.add(colKey);
      columns.push(colKey);
    }
    let byCol = buckets.get(rowKey);
    if (!byCol) {
      byCol = new Map();
      buckets.set(rowKey, byCol);
      rowOrder.push(rowKey);
    }
    const list = byCol.get(colKey) ?? [];
    list.push(num);
    byCol.set(colKey, list);
  }

  const data = rowOrder.map(rowKey => {
    const byCol = buckets.get(rowKey) ?? new Map<string, number[]>();
    const cells: Record<string, number> = {};
    let total = 0;
    for (const col of columns) {
      const value = aggregate(byCol.get(col) ?? [], agg);
      cells[col] = value;
      total += value;
    }
    return { row: rowKey, cells, total };
  });

  return { columns, data };
}

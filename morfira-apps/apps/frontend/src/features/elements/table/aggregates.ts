/**
 * Pure footer aggregates for DataTable columns (T1). `count` counts all rows;
 * the numeric kinds ignore non-numeric values and return null when none remain,
 * so the footer cell degrades to empty instead of NaN.
 */
export type AggregateKind = 'sum' | 'avg' | 'min' | 'max' | 'count';

export function aggregate(values: unknown[], kind: AggregateKind): number | null {
  if (kind === 'count') return values.length;

  const nums = values
    .map((v) => (typeof v === 'number' ? v : parseFloat(String(v ?? ''))))
    .filter((n) => !Number.isNaN(n));
  if (nums.length === 0) return null;

  switch (kind) {
    case 'sum':
      return nums.reduce((a, b) => a + b, 0);
    case 'avg':
      return nums.reduce((a, b) => a + b, 0) / nums.length;
    case 'min':
      return Math.min(...nums);
    case 'max':
      return Math.max(...nums);
  }
}

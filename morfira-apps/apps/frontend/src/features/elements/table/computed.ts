/**
 * Declarative computed columns for the `table` element (T1). Deliberately a small,
 * safe operation set instead of a JS-eval — anything more
 * complex belongs in the SQL data source or a transform action step.
 */
export type ComputedOp =
  | 'add'
  | 'subtract'
  | 'multiply'
  | 'divide'
  | 'percent'
  | 'concat'
  /**
   * Stored calculation rule (ADR 0073). It is calculated **server-side on load** in the
   * QuickJS sandbox; here the value already stands as an ordinary field in the row. The client
   * therefore recalculates nothing — if it did, it would need the sandbox in the browser, and the result
   * could differ from the one that export and sorting see.
   */
  | 'function';

export interface ComputedExpr {
  op: ComputedOp;
  /** Row fields used as operands, evaluated left to right. Unused for `function`. */
  fields?: string[];
  /** `function`: name of the stored rule of this app. */
  fn?: string;
  /** concat only: separator between values (default ' '). */
  separator?: string;
  /** Numeric ops: round the result to this many decimals. */
  precision?: number;
}

function toNumber(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null;
  const n = typeof value === 'number' ? value : parseFloat(String(value));
  return Number.isNaN(n) ? null : n;
}

function round(n: number, precision: number | undefined): number {
  if (precision === undefined) return n;
  const f = 10 ** precision;
  return Math.round(n * f) / f;
}

/**
 * Evaluates a computed expression against a row. Numeric ops return null when any
 * operand is missing/non-numeric (or a divisor is 0) so the cell degrades to empty
 * instead of showing NaN.
 */
export function computeValue(
  expr: ComputedExpr,
  row: Record<string, unknown>,
  /** Field name of the column — only `function` needs it (the server value lies there). */
  field?: string
): number | string | null {
  // The value of a function column already stands in the row; there is nothing to calculate here.
  if (expr.op === 'function') {
    const value = field === undefined ? null : row[field];
    if (value === null || value === undefined) return null;
    return typeof value === 'number' ? value : String(value);
  }

  const values = (expr.fields ?? []).map((f) => row[f]);

  if (expr.op === 'concat') {
    return values
      .map((v) => String(v ?? ''))
      .filter((s) => s !== '')
      .join(expr.separator ?? ' ');
  }

  const nums = values.map(toNumber);
  if (nums.length === 0 || nums.some((n) => n === null)) return null;
  const ops = nums as number[];

  switch (expr.op) {
    case 'add':
      return round(
        ops.reduce((a, b) => a + b, 0),
        expr.precision
      );
    case 'subtract':
      return round(
        ops.reduce((a, b) => a - b),
        expr.precision
      );
    case 'multiply':
      return round(
        ops.reduce((a, b) => a * b, 1),
        expr.precision
      );
    case 'divide':
      return ops.slice(1).some((n) => n === 0)
        ? null
        : round(
            ops.reduce((a, b) => a / b),
            expr.precision
          );
    case 'percent': {
      const [part, total] = ops;
      if (part === undefined || total === undefined || total === 0) return null;
      return round((part / total) * 100, expr.precision);
    }
  }
}

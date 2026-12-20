import { isFormulaError, rechneFormel, type FormulaValue } from '@morfira/builder-shared';

/**
 * Evaluation of the `computed` element via the platform's formula language (ADR 0310, context
 * `werte`): reference names of the page are variables, functions German or English, arguments
 * with `;`, decimal comma allowed, empty stays empty. Before, `expr-eval` calculated — unmaintained and
 * with open advisories (code execution) without a fixed version.
 */

export function sanitizeKey(key: string): string {
  return key.replace(/[^a-zA-Z0-9_]/g, '_');
}

export type ComputedOutcome =
  | { kind: 'value'; value: FormulaValue }
  /** Excel-like error value (`#NAME?`, `#VALUE!` …) — the expression is readable, but does not compute. */
  | { kind: 'error'; code: string }
  /** The expression is not readable (syntax). */
  | { kind: 'invalid'; message: string };

/** Evaluates the expression; never throws. */
export function evaluateComputed(
  expr: string,
  vars: Readonly<Record<string, FormulaValue>>
): ComputedOutcome {
  const r = rechneFormel(expr, vars);
  if (!r.ok) return { kind: 'invalid', message: r.meldung };
  if (isFormulaError(r.wert)) return { kind: 'error', code: r.wert.error };
  return { kind: 'value', value: r.wert };
}

/**
 * The variables from the page's values. Numbers and number texts become numbers, empty values
 * stay empty (E3: an empty input field is not 0), truth values stay what they are.
 * Objects (a selected table row) have no formula value and count as empty.
 */
export function buildVars(
  elements: Record<string, { value?: unknown }>
): Record<string, FormulaValue> {
  const vars: Record<string, FormulaValue> = {};
  for (const [ref, el] of Object.entries(elements)) {
    vars[sanitizeKey(ref)] = formelWert(el.value);
  }
  return vars;
}

function formelWert(v: unknown): FormulaValue {
  if (v === null || v === undefined) return null;
  if (typeof v === 'number') return Number.isFinite(v) ? v : null;
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    if (v.trim() === '') return null;
    const n = Number(v);
    return Number.isFinite(n) ? n : v;
  }
  return null;
}

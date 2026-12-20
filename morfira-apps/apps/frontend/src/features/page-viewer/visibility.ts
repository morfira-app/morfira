import type { VisibilityRule } from '@morfira/types';

/**
 * Evaluate visibility rules — and **say which one** did not apply (ADR 0142).
 *
 * The check lay as an `every` expression in the `ElementWrapper` and ended in `return null`: an
 * element that a rule hid was simply gone. "Why don't I see the table" had the same answer in
 * inspection mode as in normal operation — none.
 *
 * Now the evaluation delivers the **reason** too: which rule, which actual value. "Gone" becomes
 * "hidden by `status == 'offen'` (is: `'erledigt'`)". Kept pure (rules + values in,
 * verdict out) so that exactly this explanation is testable.
 */

export interface VisibilityVerdict {
  visible: boolean;
  /** The first rule that did not apply — it is the reason. */
  failed?: { rule: VisibilityRule; actual: unknown };
}

export function evaluateVisibility(
  rules: VisibilityRule[] | undefined,
  values: Record<string, { value?: unknown } | undefined>
): VisibilityVerdict {
  if (!rules || rules.length === 0) return { visible: true };
  for (const rule of rules) {
    const actual = readSource(values, rule.sourceRef);
    if (!matches(rule, actual)) return { visible: false, failed: { rule, actual } };
  }
  return { visible: true };
}

/**
 * Value of a rule source (pure). `ref` reads the value of the element; `ref.field.subfield` a field
 * in it — such as `editor.visibility`, the field of the record that an element with a data source
 * publishes (ADR 0117/0197). A ref name with a dot wins if it exists.
 */
export function readSource(
  values: Record<string, { value?: unknown } | undefined>,
  sourceRef: string
): unknown {
  const direct = values[sourceRef];
  if (direct !== undefined || !sourceRef.includes('.')) return direct?.value;
  const [ref = '', ...path] = sourceRef.split('.');
  let cur: unknown = values[ref]?.value;
  for (const part of path) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

function matches(rule: VisibilityRule, val: unknown): boolean {
  switch (rule.operator) {
    case '==':
      return val == rule.value;
    case '!=':
      return val != rule.value;
    case '>':
      return Number(val) > Number(rule.value);
    case '<':
      return Number(val) < Number(rule.value);
    case 'in':
      return Array.isArray(rule.value) && rule.value.includes(val);
    case 'not_in':
      return Array.isArray(rule.value) && !rule.value.includes(val);
    case 'empty':
      return val === null || val === undefined || val === '';
    case 'not_empty':
      return val !== null && val !== undefined && val !== '';
    case 'contains':
      return String(val).includes(String(rule.value));
    default:
      // An unknown operator hides nothing: a rule from a newer version should not make an
      // element invisible just because this client does not know it.
      return true;
  }
}

/** The rule as a readable sentence — "`status == 'offen'` (ist: `'erledigt'`)" (is: ...). */
export function beschreibeRegel(rule: VisibilityRule, actual: unknown): string {
  const soll = Array.isArray(rule.value) ? rule.value.join(' | ') : String(rule.value ?? '');
  const ist = actual === undefined ? '—' : JSON.stringify(actual);
  return `${rule.sourceRef} ${rule.operator}${soll ? ` ${soll}` : ''} (ist: ${ist})`;
}

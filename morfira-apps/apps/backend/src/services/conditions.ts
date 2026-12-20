/**
 * Shared condition evaluation, used by both the Action-Engine (`condition` step) and the
 * Workflow-Engine. Both operands are already token-resolved strings; numeric operators coerce
 * via `Number`. Kept as a tiny pure module so the two engines don't drift.
 */
export type ConditionOperator = '==' | '!=' | '>' | '<' | '>=' | '<=' | 'empty' | 'not_empty';

export function evaluateCondition(
  left: string,
  operator: ConditionOperator,
  right: string
): boolean {
  switch (operator) {
    case '==':
      return left === right;
    case '!=':
      return left !== right;
    case '>':
      return Number(left) > Number(right);
    case '<':
      return Number(left) < Number(right);
    case '>=':
      return Number(left) >= Number(right);
    case '<=':
      return Number(left) <= Number(right);
    case 'empty':
      return left === '';
    case 'not_empty':
      return left !== '';
  }
}

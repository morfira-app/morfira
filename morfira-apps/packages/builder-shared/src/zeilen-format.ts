import type { BuilderProblem, PageProblemElement } from './builder-problems.js';

/**
 * Conditional row formatting of a table (`options.rowFormat`) — the vocabulary in one place
 * (ADR 0635). The renderer (`features/elements/table/row-format.ts`) evaluates exactly these
 * operators and styles; anything else it skips without a word. Two demo apps coloured rows with
 * `op: "eq"` and `style: "rot"` for weeks — the setting arrived, the colour never did, and neither the
 * problems panel nor `check_app` said so.
 */
export const ROW_FORMAT_OPS = [
  '==',
  '!=',
  '>',
  '<',
  '>=',
  '<=',
  'contains',
  'empty',
  'not_empty',
  'in',
  'not_in',
] as const;
export type RowFormatOp = (typeof ROW_FORMAT_OPS)[number];

export const ROW_FORMAT_STYLE_NAMES = [
  'red',
  'green',
  'yellow',
  'blue',
  'gray',
  'bold',
  'strike',
  'muted',
] as const;
export type RowFormatStyle = (typeof ROW_FORMAT_STYLE_NAMES)[number];

const obj = (v: unknown): Record<string, unknown> =>
  v && typeof v === 'object' && !Array.isArray(v) ? (v as Record<string, unknown>) : {};

/**
 * Row-format rules the renderer cannot apply: an unknown operator or an unknown style. A warning —
 * the table works, only the colouring stays off.
 */
export function collectRowFormatProblems(elements: PageProblemElement[]): BuilderProblem[] {
  const problems: BuilderProblem[] = [];
  const ops = new Set<string>(ROW_FORMAT_OPS);
  const styles = new Set<string>(ROW_FORMAT_STYLE_NAMES);
  for (const el of elements) {
    if (el.type !== 'table') continue;
    const regeln = obj(obj(el.config)['options'])['rowFormat'];
    if (!Array.isArray(regeln)) continue;
    const ref = el.ref_name ?? el.type;
    regeln.forEach((r, i) => {
      const regel = obj(r);
      const op = regel['op'];
      if (typeof op !== 'string' || !ops.has(op)) {
        problems.push({
          id: `row-format-op-${el.id}-${i}`,
          severity: 'warning',
          messageKey: 'problems.rowFormatOp',
          messageParams: { ref, op: String(op ?? ''), allowed: ROW_FORMAT_OPS.join(' ') },
          targetId: el.id,
        });
      }
      const style = regel['style'];
      if (style !== undefined && (typeof style !== 'string' || !styles.has(style))) {
        problems.push({
          id: `row-format-style-${el.id}-${i}`,
          severity: 'warning',
          messageKey: 'problems.rowFormatStyle',
          messageParams: { ref, style: String(style), allowed: ROW_FORMAT_STYLE_NAMES.join(' ') },
          targetId: el.id,
        });
      }
    });
  }
  return problems;
}

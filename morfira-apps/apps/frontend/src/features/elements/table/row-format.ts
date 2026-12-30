/**
 * Declarative conditional row/cell styling for the `table` element (T6). A rule pairs a
 * row condition (`field op value`) with a visual style; styles are a small, safe **preset**
 * map (dark-mode-aware Tailwind) — no free CSS, and since ADR 0092 no class field
 * anymore either: the “emergency exit” for free Tailwind classes worked only for the roughly 14 % of inputs
 * that the product source text itself happens to use (Tailwind generates only found classes, there is
 * no safelist). Which input hit thus depended on foreign code — re-measured in
 * spike V2. A field that silently swallows every seventh input is not in need of repair,
 * but wrongly designed. Pure + unit-tested: same row + rules ⇒ same class string. The operator set mirrors the
 * UI-rule vocabulary (`ui-rule-eval.ts`) but is row/field-scoped instead of element-scoped.
 */

import { tonKlassen } from '../ton.js';

// The vocabulary lives in `@morfira/builder-shared` (ADR 0635): the problems panel and `check_app`
// warn about anything outside it — a type here of its own would drift apart unnoticed.
import type { RowFormatOp, RowFormatStyle } from '@morfira/builder-shared';
export type { RowFormatOp, RowFormatStyle };

export interface RowFormatRule {
  /** Row field whose value is tested. */
  field: string;
  op: RowFormatOp;
  /** Comparison value; for `in`/`not_in` a comma list or array. Ignored for empty/not_empty. */
  value?: unknown;
  /** Named preset → dark-mode-aware Tailwind classes. */
  style?: RowFormatStyle;
}

/** Preset → Tailwind classes (semantic, dark-mode-aware). Extending = one entry here. */
export const ROW_FORMAT_STYLES: Record<RowFormatStyle, string> = {
  red: 'bg-red-50 dark:bg-red-950/40 text-red-700 dark:text-red-300',
  green: 'bg-emerald-50 dark:bg-emerald-950/40 text-emerald-700 dark:text-emerald-300',
  yellow: 'bg-amber-50 dark:bg-amber-950/40 text-amber-700 dark:text-amber-300',
  blue: 'bg-blue-50 dark:bg-blue-950/40 text-blue-700 dark:text-blue-300',
  gray: 'bg-gray-100 dark:bg-gray-700/50 text-gray-700 dark:text-gray-200',
  bold: 'font-semibold',
  strike: 'line-through text-gray-400 dark:text-gray-500',
  muted: 'text-gray-400 dark:text-gray-500',
};

/** Normalises an `in`/`not_in` operand to a string list (array or comma-separated). */
function toList(value: unknown): string[] {
  if (Array.isArray(value)) return value.map((v) => String(v));
  return String(value ?? '')
    .split(',')
    .map((s) => s.trim())
    .filter(Boolean);
}

/** Evaluates one rule against a row. Numeric ops coerce via Number; `==`/`!=` stay loose
 *  (so a config string `"5"` matches a DB number `5`, matching the no-code expectation). */
export function ruleMatches(row: Record<string, unknown>, rule: RowFormatRule): boolean {
  const cell = row[rule.field];
  switch (rule.op) {
    case '==':
      return cell == rule.value;
    case '!=':
      return cell != rule.value;
    case '>':
      return Number(cell) > Number(rule.value);
    case '<':
      return Number(cell) < Number(rule.value);
    case '>=':
      return Number(cell) >= Number(rule.value);
    case '<=':
      return Number(cell) <= Number(rule.value);
    case 'contains':
      return String(cell ?? '')
        .toLowerCase()
        .includes(String(rule.value ?? '').toLowerCase());
    case 'empty':
      return cell === null || cell === undefined || cell === '';
    case 'not_empty':
      return cell !== null && cell !== undefined && cell !== '';
    case 'in':
      return toList(rule.value).includes(String(cell));
    case 'not_in':
      return !toList(rule.value).includes(String(cell));
    default:
      return false;
  }
}

/**
 * The presets from appearance generation 2 on (ADR 0484): the color presets read the tone tokens (`red` →
 * `kritisch`, `yellow` → `warnung`, `green` → `gut`, `blue` → `info`, `gray` → `neutral`) — the same tones as
 * tile and badge, light and dark from one table; the gray text presets the neutral series
 * of the app. Generation 1 keeps {@link ROW_FORMAT_STYLES} literally.
 */
export const ROW_FORMAT_STYLES_GEN2: Record<RowFormatStyle, string> = {
  red: tonKlassen('kritisch').zeile,
  green: tonKlassen('gut').zeile,
  yellow: tonKlassen('warnung').zeile,
  blue: tonKlassen('info').zeile,
  gray: tonKlassen('neutral').zeile,
  bold: 'font-semibold',
  strike: 'line-through text-content-faint',
  muted: 'text-content-faint',
};

/** Resolves a rule's visual classes from its preset — from generation 2 on via the tone tokens. */
export function resolveRuleClass(rule: RowFormatRule, generation = 1): string {
  if (!rule.style) return '';
  return (generation >= 2 ? ROW_FORMAT_STYLES_GEN2 : ROW_FORMAT_STYLES)[rule.style] ?? '';
}

/**
 * Returns the combined Tailwind class string for every matching rule (later rules layer on
 * top). Empty string when nothing matches — safe to pass straight to a className slot.
 */
export function matchRowFormat(
  row: Record<string, unknown>,
  rules: RowFormatRule[] | undefined,
  generation = 1
): string {
  if (!Array.isArray(rules) || rules.length === 0) return '';
  const classes: string[] = [];
  for (const rule of rules) {
    if (rule.field && ruleMatches(row, rule)) {
      const cls = resolveRuleClass(rule, generation);
      if (cls) classes.push(cls);
    }
  }
  return classes.join(' ');
}

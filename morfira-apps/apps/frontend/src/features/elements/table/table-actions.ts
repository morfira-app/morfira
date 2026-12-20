import type { ElementActionDef } from '../element-action.js';
import { splitRefs } from '../split-refs.js';
import { resolveRowTemplate } from './formatters.js';
import { ruleMatches, type RowFormatRule } from './row-format.js';

/**
 * Where an action of the toolbars stands (ADR 0201): in the header or the footer of the table, each
 * left- or right-aligned. Without a setting on the right in the header — where header actions always stood.
 */
export const ACTION_PLACEMENTS = ['top-right', 'top-left', 'bottom-left', 'bottom-right'] as const;
export type ActionPlacement = (typeof ACTION_PLACEMENTS)[number];

/** The position of an action; unknown values fall back to the default instead of losing the button. */
export function actionPlacement(action: { placement?: string }): ActionPlacement {
  return (ACTION_PLACEMENTS as readonly string[]).includes(action.placement ?? '')
    ? (action.placement as ActionPlacement)
    : 'top-right';
}

/** Splits the actions among the four bar ends — the order per end is kept. */
export function splitByPlacement<T extends { placement?: string }>(
  actions: readonly T[]
): Record<ActionPlacement, T[]> {
  const out: Record<ActionPlacement, T[]> = {
    'top-right': [],
    'top-left': [],
    'bottom-left': [],
    'bottom-right': [],
  };
  for (const a of actions) out[actionPlacement(a)].push(a);
  return out;
}

/** Configured follow-up question of a table action — short form `true` or own texts. */
export type ActionConfirm = boolean | { title?: string; text?: string };

/** The follow-up question to show: always both texts set. */
export interface ConfirmTexts {
  title: string;
  text: string;
}

/**
 * Row/header action definitions of the `table` element (T2) plus the pure resolution
 * of `${row.*}` templates. Execution itself goes through the shared element-action
 * helper, so tables and buttons trigger page behaviour identically.
 */
export interface TableActionDef extends ElementActionDef {
  label?: string;
  /**
   * Standard action instead of a built action (`builtin-actions.ts`): it brings its target along itself
   * and does not run via the action engine, but via the actionless record store path.
   * If set, it beats an `actionId` configured at the same time.
   */
  builtin?: string;
  /** Icon value `<setId>:<name>` rendered via the icon-set registry. */
  icon?: string;
  /**
   * Show only the icon (ADR 0266). The label stays — as a hint on hover and as the
   * name for screen readers; without an icon it is shown anyway, an empty button would be none.
   */
  iconOnly?: boolean;
  /** Hint on hover (`title`); may contain `${row.<field>}`. Without it: the label. */
  hint?: string;
  /** Extra action params, values may contain `${row.<field>}` templates. */
  params?: Record<string, string>;
  /**
   * Follow-up question before running: `true` for the default question or own title/text (may
   * contain `${row.<field>}`). See `normalizeConfirm`.
   */
  confirm?: ActionConfirm;
  /** `primary` (ADR 0392): the next step — filled in the accent color of the app, on cards the big button. */
  variant?: 'default' | 'primary' | 'danger';
  /** Header actions only: requires a row selection and acts on it. */
  bulk?: boolean;
  /** Bar actions: header or footer, left or right (default `top-right`, ADR 0201). */
  placement?: ActionPlacement;
  /**
   * Conditions under which the button appears at all (`visibleIf`) or is visible but
   * locked (`disabledIf`). **All** rules must apply — the usual reading of
   * “condition”, and the common case is exactly one anyway.
   *
   * Deliberately the same grammar as the conditional formatting (`RowFormatRule`, `row-format.ts`):
   * a “Freigeben” (approve) button that also stands on already approved rows is a button whose
   * only feedback is the error message after the click. The difference between the two:
   * `visibleIf` hides (the action is none of this row's business), `disabledIf` shows it
   * locked (it is meant, but not possible now — the row stays comparable that way).
   */
  visibleIf?: RowFormatRule[];
  disabledIf?: RowFormatRule[];
  /**
   * Symbol per row value: `field` names the data column, `map` maps its values to icons.
   * No hit ⇒ the fixed `icon` of the action. Without it a status change would have to be either
   * several buttons with counter-conditions or do without any feedback.
   */
  iconMap?: { field: string; map: Record<string, string> };
}

/**
 * Evaluates the rules against a row — AND-combined, empty/missing list ⇒ satisfied.
 * Without a row (header action without a selection) there is nothing to check: the condition counts as satisfied,
 * so that a header action does not vanish because nobody has selected anything yet.
 * Rules without a field are skipped — a half-filled editor entry would otherwise silently lock.
 */
export function rulesPass(
  rules: RowFormatRule[] | undefined,
  row: Record<string, unknown> | undefined
): boolean {
  if (!Array.isArray(rules) || rules.length === 0) return true;
  if (!row) return true;
  return rules.every((rule) => !rule.field || ruleMatches(row, rule));
}

/** Like `rulesPass`, but over a set of rows: **every** row must satisfy the rules. */
export function rulesPassAll(
  rules: RowFormatRule[] | undefined,
  rows: readonly Record<string, unknown>[]
): boolean {
  if (!Array.isArray(rules) || rules.length === 0) return true;
  if (rows.length === 0) return true;
  return rows.every((row) => rulesPass(rules, row));
}

/** Symbol of this action for a concrete row (`iconMap` beats the fixed `icon`). */
export function actionIconFor(
  action: TableActionDef,
  row: Record<string, unknown> | undefined
): string | undefined {
  const mapped =
    action.iconMap && row ? action.iconMap.map[String(row[action.iconMap.field] ?? '')] : undefined;
  return mapped ?? action.icon;
}

/** How an action button appears: symbol, visible text, hint, name for screen readers. */
export interface ActionPresentation {
  icon?: string;
  /** Visible text — missing with “Nur Icon” (icon only). */
  text?: string;
  tooltip?: string;
  ariaLabel?: string;
}

/**
 * The presentation of an action button, the same for row and bar actions (ADR 0266). Until
 * now the label always stood next to the icon — and a standard action had its
 * label (“Löschen” (delete)) prefilled, so a pure icon button was not possible at all.
 */
export function actionPresentation(
  action: TableActionDef,
  row?: Record<string, unknown>
): ActionPresentation {
  const icon = actionIconFor(action, row);
  const hint = action.hint ? (row ? resolveRowTemplate(action.hint, row) : action.hint) : '';
  const label = action.label ?? '';
  const showText = label !== '' && !(action.iconOnly && icon);
  const tooltip = hint || label;
  return {
    ...(icon ? { icon } : {}),
    ...(showText ? { text: label } : {}),
    ...(tooltip ? { tooltip } : {}),
    ...(label || hint ? { ariaLabel: label || hint } : {}),
  };
}

/** The parameters of a header action — resolved with the page context as with the button. */
export function resolveHeaderParams(
  action: TableActionDef,
  resolvePage: (template: string) => string
): Record<string, string> {
  const out: Record<string, string> = {};
  for (const [key, template] of Object.entries(action.params ?? {}))
    out[key] = resolvePage(template);
  return out;
}

export interface ResolvedTableAction {
  action: ElementActionDef;
  /** Row-resolved params, merged over the page params on run_action. */
  extraParams: Record<string, string>;
}

/**
 * Resolves `${row.*}` templates in url/params against the clicked row.
 *
 * `resolvePage` first inserts the other tokens of the template (`${params.*}`, `${page.*}`,
 * `${app.*}`) — as the button does for its parameters. Without it `${params.note_id}` arrived
 * literally at the server, and that even overwrote the real page parameter (Knowledge expansion M6).
 * First the template, then the row: a cell value that looks like a token stays a value
 * (ADR 0173) — the resolver leaves `${row.*}` alone, because it does not know the scope.
 */
export function resolveActionForRow(
  action: TableActionDef,
  row: Record<string, unknown>,
  resolvePage: (template: string) => string = (t) => t
): ResolvedTableAction {
  const extraParams: Record<string, string> = {};
  for (const [key, template] of Object.entries(action.params ?? {})) {
    extraParams[key] = resolveRowTemplate(resolvePage(template), row);
  }
  return {
    action: {
      type: action.type,
      ...(action.url !== undefined ? { url: resolveRowTemplate(action.url, row) } : {}),
      ...(action.eventName !== undefined ? { eventName: action.eventName } : {}),
      ...(action.actionId !== undefined ? { actionId: action.actionId } : {}),
      ...(action.resultMappings !== undefined ? { resultMappings: action.resultMappings } : {}),
      ...(action.targetRefs !== undefined ? { targetRefs: action.targetRefs } : {}),
      ...(action.reloadRefs !== undefined ? { reloadRefs: action.reloadRefs } : {}),
      ...(action.clearRefs !== undefined ? { clearRefs: action.clearRefs } : {}),
      ...(action.focusRef !== undefined ? { focusRef: action.focusRef } : {}),
      ...(action.successUrl !== undefined
        ? { successUrl: resolveRowTemplate(action.successUrl, row) }
        : {}),
    },
    extraParams,
  };
}

/**
 * An action that the table triggers itself reloads the table afterwards — `reloadRefs` names only
 * what is to reload **additionally**. Before, nothing reloaded without a setting: twice (village shop “Abgeholt” (picked up),
 * architecture firm “Behoben” (fixed)) the action reported success, the database was changed, and the row
 * stood there unchanged (demo findings L6/A7). Applies only to `run_action` — a navigation or an
 * event changes no data, and the standard actions reload by themselves anyway.
 */
export function withOwnReload<A extends { type?: string; reloadRefs?: string[] | string }>(
  action: A,
  ownRef: string | null | undefined
): A & { reloadRefs?: string[] | string } {
  if (action.type !== 'run_action' || !ownRef) return action;
  const refs = splitRefs(action.reloadRefs);
  if (refs.includes(ownRef)) return action;
  return { ...action, reloadRefs: [ownRef, ...refs] };
}

/**
 * Turns the configured follow-up question into the one to show — `undefined` if none is wanted.
 *
 * **The short form `true` applies here too.** Workflow trigger, approval inbox and
 * workflow interaction have always known `confirm` as a switch, and the bundles of the Core console
 * and the Knowledge app wrote it that way in 27 places. The table read only `{title, text}` and
 * called `.replace` on `undefined` — the click on “Löschen” (delete) crashed the whole element
 * instead of asking. Empty or missing parts are filled by the default text: the editor creates
 * `{title: '', text: ''}` when the box is ticked, and a follow-up question without text is none.
 */
export function normalizeConfirm(
  confirm: unknown,
  fallback: ConfirmTexts
): ConfirmTexts | undefined {
  if (confirm === true) return fallback;
  if (!confirm || typeof confirm !== 'object') return undefined;
  const { title, text } = confirm as { title?: unknown; text?: unknown };
  return {
    title: typeof title === 'string' && title.trim() !== '' ? title : fallback.title,
    text: typeof text === 'string' && text.trim() !== '' ? text : fallback.text,
  };
}

/** Resolves `${row.*}` in confirm texts so dialogs can reference the clicked row. */
export function resolveConfirmForRow(
  confirm: ConfirmTexts,
  row: Record<string, unknown> | undefined
): ConfirmTexts {
  if (!row) return confirm;
  return {
    title: resolveRowTemplate(confirm.title, row),
    text: resolveRowTemplate(confirm.text, row),
  };
}

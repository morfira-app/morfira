import type { RuleCondition } from '@morfira/types';

/**
 * Environment a UI rule condition is evaluated against. Kept as a plain data object so the
 * evaluation stays a **pure, unit-tested** function (no React/context coupling) — the engine
 * builds this from the live PageContext (element values, Fachrollen der App), the auth store
 * (Gruppen der Anmeldung) and the `element:data-loaded` bus (row counts).
 */
export interface RuleEvalEnv {
  elements: Record<string, { value?: unknown }>;
  /** Groups of the login and app roles in the app (ADR 0329) — `role_is` checks both. */
  roles: string[];
  isAdmin: boolean;
  /** Latest row count per data element ref, fed from the `element:data-loaded` bus event. */
  rowCounts: Record<string, number>;
  /** The triggering `custom` bus event for `custom_event` rules — addressed via `$event.*` refs. */
  event?: { name: string; source?: string; payload?: unknown };
}

/**
 * Resolve a `$event`-prefixed sourceRef against the trigger event: `$event.name`,
 * `$event.source`, `$event.payload` or a deep path like `$event.payload.id`.
 * No event / missing path → undefined (the `empty` operator then answers true).
 */
function resolveEventRef(event: RuleEvalEnv['event'], sourceRef: string): unknown {
  if (!event) return undefined;
  let cur: unknown = event;
  for (const part of sourceRef.split('.').slice(1)) {
    if (cur === null || typeof cur !== 'object') return undefined;
    cur = (cur as Record<string, unknown>)[part];
  }
  return cur;
}

/** Evaluate one condition against the environment. Pure — same input, same output. */
export function evaluateCondition(cond: RuleCondition, env: RuleEvalEnv): boolean {
  const val = cond.sourceRef.startsWith('$event')
    ? resolveEventRef(env.event, cond.sourceRef)
    : env.elements[cond.sourceRef]?.value;
  switch (cond.operator) {
    case '==':
      return val == cond.value;
    case '!=':
      return val != cond.value;
    case '>':
      return Number(val) > Number(cond.value);
    case '<':
      return Number(val) < Number(cond.value);
    case 'in':
      return Array.isArray(cond.value) && (cond.value as unknown[]).includes(val);
    case 'not_in':
      return !(Array.isArray(cond.value) && (cond.value as unknown[]).includes(val));
    case 'empty':
      return val === null || val === undefined || val === '';
    case 'not_empty':
      return val !== null && val !== undefined && val !== '';
    case 'contains':
      return String(val).includes(String(cond.value));
    case 'matches_regex':
      // Invalid pattern → no match (never throws into the render loop).
      try {
        return new RegExp(String(cond.value)).test(String(val ?? ''));
      } catch {
        return false;
      }
    case 'role_is': {
      // Left side is implicitly the user's role set; right side is the expected role name.
      const want = String(cond.value);
      return env.roles.includes(want) || (env.isAdmin && want === 'admin');
    }
    case 'row_count':
      // Compares the source element's loaded row count to the expected number (e.g. 0 = empty).
      return (env.rowCounts[cond.sourceRef] ?? 0) === Number(cond.value);
    default:
      return false;
  }
}

/**
 * The roles `role_is` knows: the groups of the login and the app roles in the running app
 * that the page load brings in the context (`user.APP_ROLES`, ADR 0329). Hiding in the
 * browser is no boundary — the server draws that.
 */
export function rollenFuerRegeln(
  gruppen: readonly string[] | undefined,
  fachrollen: readonly string[] | undefined
): string[] {
  return [...new Set([...(gruppen ?? []), ...(fachrollen ?? [])])];
}

/** Combine all conditions with AND/OR. No conditions → always true. */
export function evaluateConditions(
  conditions: RuleCondition[],
  env: RuleEvalEnv,
  logic: 'AND' | 'OR'
): boolean {
  if (conditions.length === 0) return true;
  const results = conditions.map((c) => evaluateCondition(c, env));
  return logic === 'AND' ? results.every(Boolean) : results.some(Boolean);
}

/** Match a DOM keydown against a combo string like "ctrl+s", "shift+enter", "enter". Pure. */
export function matchesKeyCombo(
  e: Pick<KeyboardEvent, 'key' | 'ctrlKey' | 'metaKey' | 'shiftKey' | 'altKey'>,
  combo: string
): boolean {
  const parts = combo
    .toLowerCase()
    .split('+')
    .map((p) => p.trim())
    .filter(Boolean);
  const wantCtrl = parts.includes('ctrl') || parts.includes('cmd') || parts.includes('meta');
  const wantShift = parts.includes('shift');
  const wantAlt = parts.includes('alt');
  const key = parts.filter((p) => !['ctrl', 'cmd', 'meta', 'shift', 'alt'].includes(p))[0] ?? '';
  if (!key) return false;
  return (
    e.key.toLowerCase() === key &&
    (e.ctrlKey || e.metaKey) === wantCtrl &&
    e.shiftKey === wantShift &&
    e.altKey === wantAlt
  );
}

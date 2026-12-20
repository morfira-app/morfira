import type { UiRule } from '@morfira/types';

/**
 * Rename refactoring for element refs (ADR 0059): pure helpers that rewrite
 * `${page.elements.<ref>…}`-tokens in element configs/data sources and the
 * sourceRef/targetRef fields of UI rules when a ref_name changes. Token matching
 * is terminator-aware (`.` or `}` after the ref), so renaming `ref` never touches
 * `ref_2`. Kept pure and DOM-free for unit testing; the editor sidebar applies the
 * results through the store (elements) and the ui-rules PUT (rules).
 */

const REF_CHARS = /[A-Za-z0-9_-]/;

function escapeRegExp(s: string): string {
  return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

/** Replace `${page.elements.OLD.` / `${page.elements.OLD}` tokens in a text. Pure. */
export function renameRefInText(text: string, oldRef: string, newRef: string): string {
  const token = new RegExp(`(\\$\\{page\\.elements\\.)${escapeRegExp(oldRef)}(?=[.}])`, 'g');
  return text.replace(token, `$1${newRef}`);
}

/** Count token occurrences (same terminator rule) — feeds the confirm prompt. Pure. */
export function countRefInText(text: string, ref: string): number {
  const token = new RegExp(`\\$\\{page\\.elements\\.${escapeRegExp(ref)}(?=[.}])`, 'g');
  return text.match(token)?.length ?? 0;
}

export interface RenamableElement {
  id: number;
  config: Record<string, unknown>;
  data_source?: unknown;
}

export interface ElementRenamePatch {
  id: number;
  config?: Record<string, unknown>;
  dataSource?: unknown;
}

/**
 * Compute per-element patches for a ref rename via a JSON-text round-trip (tokens live in
 * arbitrarily deep strings — same reasoning as the usage search, ADR 0056). Elements without
 * a hit produce no patch. Returns the patches plus the total token count.
 */
export function renameRefInElements(
  elements: RenamableElement[],
  oldRef: string,
  newRef: string
): { patches: ElementRenamePatch[]; count: number } {
  const patches: ElementRenamePatch[] = [];
  let count = 0;
  for (const el of elements) {
    const patch: ElementRenamePatch = { id: el.id };
    const configText = JSON.stringify(el.config);
    const configHits = countRefInText(configText, oldRef);
    if (configHits > 0) {
      patch.config = JSON.parse(renameRefInText(configText, oldRef, newRef)) as Record<
        string,
        unknown
      >;
      count += configHits;
    }
    if (el.data_source !== null && el.data_source !== undefined) {
      const dsText = JSON.stringify(el.data_source);
      const dsHits = countRefInText(dsText, oldRef);
      if (dsHits > 0) {
        patch.dataSource = JSON.parse(renameRefInText(dsText, oldRef, newRef));
        count += dsHits;
      }
    }
    if (patch.config !== undefined || patch.dataSource !== undefined) patches.push(patch);
  }
  return { patches, count };
}

/**
 * Rewrite exact sourceRef/targetRef matches (conditions, actions, trigger) in UI rules —
 * structured, not textual: the fields hold the bare ref. `$event.*` refs never match.
 * Token strings inside rule params (e.g. a set_value value) are rewritten textually.
 */
export function renameRefInRules(
  rules: UiRule[],
  oldRef: string,
  newRef: string
): { rules: UiRule[]; count: number } {
  let count = 0;
  const next = rules.map((rule) => {
    const text = JSON.stringify(rule);
    let hits = countRefInText(text, oldRef);
    hits += rule.conditions.filter((c) => c.sourceRef === oldRef).length;
    hits += rule.actions.filter((a) => a.targetRef === oldRef).length;
    if (rule.trigger.sourceRef === oldRef) hits++;
    if (hits === 0) return rule;
    count += hits;

    // Textual token pass over the whole rule first (params may embed tokens), then the
    // structured pass for the exact ref fields on top.
    const rewritten = JSON.parse(renameRefInText(text, oldRef, newRef)) as UiRule;
    return {
      ...rewritten,
      trigger:
        rewritten.trigger.sourceRef === oldRef
          ? { ...rewritten.trigger, sourceRef: newRef }
          : rewritten.trigger,
      conditions: rewritten.conditions.map((c) =>
        c.sourceRef === oldRef ? { ...c, sourceRef: newRef } : c
      ),
      actions: rewritten.actions.map((a) =>
        a.targetRef === oldRef ? { ...a, targetRef: newRef } : a
      ),
    };
  });
  return { rules: next, count };
}

/** Where a UI rule names an element — trigger, condition, action target or a token in text. */
export type RuleRefRole = 'trigger' | 'condition' | 'action' | 'token';

/**
 * The places where `rule` names the element `ref` (ADR 0473). The same matching rule as
 * `renameRefInRules`: exact ref fields plus `${page.elements.<ref>…}` tokens in values and
 * parameters — whatever renaming would carry along also counts as a reference here. Empty = the rule
 * does not concern the element.
 */
export function refRolesInRule(rule: UiRule, ref: string): RuleRefRole[] {
  if (!ref) return [];
  const roles: RuleRefRole[] = [];
  if (rule.trigger.sourceRef === ref) roles.push('trigger');
  if (rule.conditions.some((c) => c.sourceRef === ref)) roles.push('condition');
  if (rule.actions.some((a) => a.targetRef === ref)) roles.push('action');
  if (countRefInText(JSON.stringify(rule), ref) > 0) roles.push('token');
  return roles;
}

/** True when a string is a usable element ref (mirrors the chars refs are built from). */
export function isValidRef(ref: string): boolean {
  return ref.length > 0 && [...ref].every((ch) => REF_CHARS.test(ch));
}

import { formelPflichtFeld, rechneFormel, type FormulaValue } from '@morfira/builder-shared';
import type { CollectionRule, CollectionTransitions } from '@morfira/zod-schemas';

/**
 * Rules and status chains of the table in the form (ADR 0405/0406, U13 part 3) — **pure**, no React.
 *
 * The database enforces them. The form only calculates them ahead of time so the user sees what applies
 * before saving: a field that a rule currently makes mandatory carries the asterisk; a violated rule
 * states its message without the server having to reject first; the choice of a status field offers only
 * the next steps. They are calculated with `rechneFormel` (context `werte`) — the same meaning that the
 * corpus checks against Postgres.
 */

interface RegelFeld {
  name: string;
  type: string;
}

/** A form value as a formula reads it: empty is `null`, numbers as numbers. */
function formelWert(feld: RegelFeld, wert: unknown): FormulaValue {
  if (wert === undefined || wert === null || wert === '') return null;
  switch (feld.type) {
    case 'number': {
      const n = typeof wert === 'number' ? wert : Number(String(wert).replace(',', '.'));
      return Number.isFinite(n) ? n : null;
    }
    case 'boolean':
      return wert === true || wert === 'true';
    case 'date': {
      // A date as a calendar day — this is how the formula calculates with it in days (ADR 0411).
      const s = String(wert);
      return /^\d{4}-\d{2}-\d{2}/.test(s) ? s.slice(0, 10) : s;
    }
    case 'multiselect':
    case 'json':
      return null;
    default:
      return String(wert);
  }
}

/** All fields as named values — a missing field is empty, not unknown. */
export function regelWerte(
  fields: readonly RegelFeld[],
  values: Readonly<Record<string, unknown>>
): Record<string, FormulaValue> {
  return Object.fromEntries(fields.map((f) => [f.name, formelWert(f, values[f.name])]));
}

/** Does the formula explicitly yield `wert`? Errors and empty do not count. */
function ergibt(text: string, werte: Record<string, FormulaValue>, wert: boolean): boolean {
  const r = rechneFormel(text, werte);
  return r.ok && r.wert === wert;
}

/** Does the rule currently apply? Without `when` always — otherwise only if `when` is explicitly true. */
function gilt(rule: CollectionRule, werte: Record<string, FormulaValue>): boolean {
  return rule.when === undefined || ergibt(rule.when, werte, true);
}

/**
 * Fields that a rule currently makes mandatory (`NICHT(ISTLEER(feld))`, optionally with `when`) — “mandatory
 * if …”: the asterisk appears as soon as the condition is met.
 */
export function regelPflicht(
  rules: readonly CollectionRule[],
  werte: Record<string, FormulaValue>
): Set<string> {
  const out = new Set<string>();
  for (const rule of rules) {
    const feld = formelPflichtFeld(rule.check);
    if (feld && gilt(rule, werte)) out.add(feld);
  }
  return out;
}

/**
 * Violated rules with their message — violated means as in the database: the rule applies, and `check`
 * explicitly yields FALSE. An empty comparison violates nothing.
 */
export function regelVerstoesse(
  rules: readonly CollectionRule[],
  werte: Record<string, FormulaValue>
): CollectionRule[] {
  return rules.filter((rule) => gilt(rule, werte) && ergibt(rule.check, werte, false));
}

/**
 * The values a choice field with a status chain may currently offer: the previous value and its next
 * steps — without a previous value the initial values (`""`), if there are none, all. Without a chain, all.
 */
export function erlaubteWerte(
  feld: { name: string; options?: string[] | undefined },
  transitions: CollectionTransitions | undefined,
  bisher: unknown
): string[] | undefined {
  const kette = transitions?.[feld.name];
  const alle = feld.options;
  if (!kette || !alle) return alle;
  const von = bisher === undefined || bisher === null ? '' : String(bisher);
  if (von === '') {
    const anfang = kette[''];
    return anfang ? alle.filter((o) => anfang.includes(o)) : alle;
  }
  const naechste = new Set([von, ...(kette[von] ?? [])]);
  return alle.filter((o) => naechste.has(o));
}

import { collectionSchemaIssues } from '@morfira/zod-schemas';
import type { CollectionSchemaInput } from '@morfira/zod-schemas';
import { RecordValidationError, type RecordFieldIssue } from './record-schema.js';
import { assertRegelnGueltig } from './regeln.js';
import { assertZaehlregelnGueltig } from './zaehlregeln.js';

/**
 * Rules a table keeps although the new state does not name them, and which cannot hold there (ADR 0642).
 *
 * “What a path does not name stays” (ADR 0405/0406) also applies when an app returns to an older version.
 * If that version is older than the rule, it lacks the rule **and** the field it reads. The rule stayed,
 * the field went, and the return ended with `field 'grenzwert' is not declared` — a 500 without a reason.
 *
 * Only inherited rules are looked at: a rule the new state names itself is checked as before.
 */

type Art = 'rule_removed' | 'transition_removed' | 'group_rule_removed';

export interface HaltloseRegel {
  kind: Art;
  /** Name of the rule; for a status chain the field it hangs on. */
  name: string;
  issues: RecordFieldIssue[];
}

type Db = Parameters<typeof assertZaehlregelnGueltig>[0];

/** The findings of a check that speaks by throwing — anything else than a finding goes on up. */
async function befunde(pruefe: () => void | Promise<void>): Promise<RecordFieldIssue[]> {
  try {
    await pruefe();
    return [];
  } catch (err) {
    if (err instanceof RecordValidationError) return err.issues;
    throw err;
  }
}

/**
 * The findings of the schema check about exactly this one rule. A status chain with a value the field no
 * longer offers is not one of them: it still works, and it has stayed until now.
 */
function schemaBefunde(schema: CollectionSchemaInput, praefix: string): RecordFieldIssue[] {
  return collectionSchemaIssues(schema)
    .filter(
      (i) =>
        i.severity === 'error' &&
        i.code.startsWith(praefix) &&
        i.code !== 'transitions_value_unknown'
    )
    .map((i) => ({ ...(i.field ? { field: i.field } : {}), code: i.code, message: i.message }));
}

/**
 * Which inherited rules have no footing in `schema`. `genannt` is the state as the caller passed it —
 * before `keepFachregeln` added what it left out.
 */
export async function haltloseRegeln(
  db: Db,
  appId: number,
  genannt: CollectionSchemaInput,
  schema: CollectionSchemaInput
): Promise<HaltloseRegel[]> {
  const { fields } = schema;
  const out: HaltloseRegel[] = [];
  if (genannt.rules === undefined) {
    for (const rule of schema.rules ?? []) {
      const probe = { fields, rules: [rule] };
      const issues = [
        ...schemaBefunde(probe, 'rule_'),
        ...(await befunde(() => assertRegelnGueltig(probe))),
      ];
      if (issues.length > 0) out.push({ kind: 'rule_removed', name: rule.name, issues });
    }
  }
  if (genannt.transitions === undefined) {
    for (const [feld, kette] of Object.entries(schema.transitions ?? {})) {
      const issues = schemaBefunde({ fields, transitions: { [feld]: kette } }, 'transitions_');
      if (issues.length > 0) out.push({ kind: 'transition_removed', name: feld, issues });
    }
  }
  if (genannt.groupRules === undefined) {
    for (const rule of schema.groupRules ?? []) {
      const probe = { fields, groupRules: [rule] };
      const issues = [
        ...schemaBefunde(probe, 'group_rule_'),
        ...(await befunde(() => assertZaehlregelnGueltig(db, appId, probe))),
      ];
      if (issues.length > 0) out.push({ kind: 'group_rule_removed', name: rule.name, issues });
    }
  }
  return out;
}

/** The schema without these rules; a list that becomes empty disappears. */
export function ohneRegeln(
  schema: CollectionSchemaInput,
  weg: readonly HaltloseRegel[]
): CollectionSchemaInput {
  if (weg.length === 0) return schema;
  const namen = (kind: Art) => new Set(weg.filter((w) => w.kind === kind).map((w) => w.name));
  const regeln = namen('rule_removed');
  const ketten = namen('transition_removed');
  const zeilen = namen('group_rule_removed');
  const { rules, transitions, groupRules, ...rest } = schema;
  const r = (rules ?? []).filter((x) => !regeln.has(x.name));
  const t = Object.entries(transitions ?? {}).filter(([feld]) => !ketten.has(feld));
  const g = (groupRules ?? []).filter((x) => !zeilen.has(x.name));
  return {
    ...rest,
    ...(r.length > 0 ? { rules: r } : {}),
    ...(t.length > 0 ? { transitions: Object.fromEntries(t) } : {}),
    ...(g.length > 0 ? { groupRules: g } : {}),
  };
}

/** The refusal for a path that must not drop a rule by itself: every one is named. */
export function haltloseRegelnFehler(weg: readonly HaltloseRegel[]): RecordValidationError {
  const issues = weg.flatMap((w) => w.issues);
  return new RecordValidationError(
    issues.map((i) => i.message),
    issues
  );
}

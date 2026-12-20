import type { ConfigSchemaField } from '@morfira/types';

/**
 * Interactions between configuration fields of an element — read from the `config_schema`,
 * not wired in code (ADR 0072).
 *
 * The exclusions have always existed: `virtualized` switches off pagination, grouping and detail
 * rows, `groupBy` pagination, `responsive` and `detailFields` together produce two expand columns.
 * They just lived in three places and in none of them authoritatively — the renderer silently
 * decided who wins, and the help explained it afterwards. Whoever set both in the editor got no
 * feedback.
 *
 * This file is the one evaluation for that: pure, without React, without network — so that editor,
 * problem list and help generator make the same statement.
 */

export type ConfigFieldIssueKind = 'conflict' | 'missingRequirement';

export interface ConfigFieldIssue {
  kind: ConfigFieldIssueKind;
  /** The field the hint hangs on (config path, e.g. `options.pagination`). */
  fieldKey: string;
  /** The counterpart (config path). */
  otherKey: string;
}

/** Reads a (also dotted) path from the config. */
function valueAt(config: unknown, path: string): unknown {
  let current = config;
  for (const part of path.split('.')) {
    if (typeof current !== 'object' || current === null) return undefined;
    current = (current as Record<string, unknown>)[part];
  }
  return current;
}

/**
 * Does a field count as “set”? Deliberately generous: an explicit `false`, an empty text and an
 * empty list are **not** set — otherwise every table would report a conflict between
 * `pagination: true` (default) and a `virtualized: false` that nobody switched on.
 */
export function isFieldSet(value: unknown): boolean {
  if (value === undefined || value === null || value === false || value === '') return false;
  if (Array.isArray(value)) return value.length > 0;
  return true;
}

/**
 * All interactions of an element config against its schema. Only what the builder can also fix is
 * reported: a conflict appears **once** (at the field named first), not twice as a mirror image.
 */
export function collectConfigFieldIssues(
  config: unknown,
  schema: readonly ConfigSchemaField[]
): ConfigFieldIssue[] {
  const issues: ConfigFieldIssue[] = [];
  const seen = new Set<string>();

  for (const field of schema) {
    const own = valueAt(config, field.field_key);
    if (!isFieldSet(own)) continue;

    for (const otherKey of field.definition.conflictsWith ?? []) {
      if (!isFieldSet(valueAt(config, otherKey))) continue;
      // Pairwise only once — the opposite direction usually also stands in the schema.
      const pair = [field.field_key, otherKey].sort().join('|');
      if (seen.has(pair)) continue;
      seen.add(pair);
      issues.push({ kind: 'conflict', fieldKey: field.field_key, otherKey });
    }

    for (const otherKey of field.definition.requires ?? []) {
      if (isFieldSet(valueAt(config, otherKey))) continue;
      issues.push({ kind: 'missingRequirement', fieldKey: field.field_key, otherKey });
    }
  }

  return issues;
}

/** A prerequisite that `ergaenzeVoraussetzungen` has spelled out. */
export interface ErgaenzteVoraussetzung {
  /** The field that requires the prerequisite (e.g. `options.pageSize`). */
  fieldKey: string;
  /** The added prerequisite (e.g. `options.pagination`), set to `true`. */
  otherKey: string;
}

/** Writes a (also dotted) path without touching the original. */
function withValueAt(config: unknown, path: string, value: unknown): Record<string, unknown> {
  const [head, ...rest] = path.split('.');
  const base =
    typeof config === 'object' && config !== null && !Array.isArray(config)
      ? (config as Record<string, unknown>)
      : {};
  if (rest.length === 0) return { ...base, [head!]: value };
  return { ...base, [head!]: withValueAt(base[head!], rest.join('.'), value) };
}

/**
 * Adds missing prerequisites that the `config_schema` makes **unambiguous** (ADR 0500, follow-up
 * G1) — for the assistant's write tools, not for editor or linter.
 *
 * In test bench case S1 the assistant set `pageSize` without `pagination` on three tables in six of
 * seven runs; `check_app` reported it, and every report cost it an `update_element`. The answer to
 * that is known by the schema itself. It is unambiguous only if
 * 1. the counter field is a switch and its **default is `true`** — the entry spells out what the
 *    renderer does anyway (`pagination !== false`), instead of switching on a capability that nobody
 *    asked for (`layoutPersist` therefore stays with the human);
 * 2. it is not explicitly `false` — then it was meant to be off;
 * 3. switched on, it would conflict with no set field (`groupBy`, `virtualized`).
 *
 * `nur` (only) restricts to fields that the call itself sets — legacy problems in existing data stay as they are.
 */
export function ergaenzeVoraussetzungen(
  config: unknown,
  schema: readonly ConfigSchemaField[],
  nur: (fieldKey: string) => boolean = () => true
): { config: unknown; ergaenzt: ErgaenzteVoraussetzung[] } {
  const byKey = new Map(schema.map((f) => [f.field_key, f]));
  const ergaenzt: ErgaenzteVoraussetzung[] = [];
  let next = config;
  for (const issue of collectConfigFieldIssues(config, schema)) {
    if (issue.kind !== 'missingRequirement' || !nur(issue.fieldKey)) continue;
    const ziel = byKey.get(issue.otherKey)?.definition;
    if (!ziel || ziel.type !== 'boolean' || ziel.defaultValue !== true) continue;
    if (valueAt(next, issue.otherKey) === false) continue;
    const gegner = new Set([
      ...(ziel.conflictsWith ?? []),
      ...schema
        .filter((f) => (f.definition.conflictsWith ?? []).includes(issue.otherKey))
        .map((f) => f.field_key),
    ]);
    if ([...gegner].some((k) => isFieldSet(valueAt(next, k)))) continue;
    next = withValueAt(next, issue.otherKey, true);
    ergaenzt.push({ fieldKey: issue.fieldKey, otherKey: issue.otherKey });
  }
  return { config: next, ergaenzt };
}

/** The hints that hang on a single field (editor view). */
export function issuesForField(
  issues: readonly ConfigFieldIssue[],
  fieldKey: string
): ConfigFieldIssue[] {
  return issues.filter((i) => i.fieldKey === fieldKey || i.otherKey === fieldKey);
}

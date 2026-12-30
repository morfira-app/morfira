import { sqlSelectsRecordKey, writtenField, type EditConfigDef } from '@morfira/builder-shared';

/**
 * Write target of a table that does **not** read from a `record` source (ADR 0228) — the pure
 * parts of the editor: a suggestion from the SQL text and the findings at which writing
 * would fail.
 *
 * Reading is done by query, writing into a chosen table of the data model. That only works
 * if two things hold, and both can be seen in the configuration long before anyone clicks:
 * the rows bring their `record_key` along (otherwise saving cannot know **which** record is
 * meant), and only columns that exist in the target table are editable (a column from
 * a join has no field there — the store rejects it, O1).
 *
 * Advisory like the creation check (ADR 0071): the configuration can still be saved.
 */

/** The column as the check needs it — field and whether it allows input. */
export interface TargetCheckColumn {
  field: string;
  title?: string;
  edit?: EditConfigDef;
}

export interface WriteTargetIssue {
  level: 'error' | 'warning';
  /** i18n key below `tableEditing.targetIssue`. */
  code: 'noRecordKey' | 'notInTarget';
  fields?: string[];
}

/**
 * Remove comments and strings so that `-- from kunden` or `'record_key'` in a
 * literal triggers neither a suggestion nor an all-clear.
 */
function stripSqlNoise(sql: string): string {
  return sql
    .replace(/--[^\n]*/g, ' ')
    .replace(/\/\*[\s\S]*?\*\//g, ' ')
    .replace(/'(?:[^']|'')*'/g, "''");
}

/**
 * The table behind the first `FROM` — as a **suggestion**, only if it is a table of the
 * data model. It is never set automatically: the SQL text is the truth (ADR 0206), and
 * with a join the first table is only the most likely candidate, not the certain one.
 * A schema prefix (`app_kunden.rechnungen`) and quotation marks are stripped.
 */
export function suggestTargetFromSql(sql: string, collections: readonly string[]): string | null {
  const match = /\bfrom\s+(?:"?[a-z_][a-z0-9_]*"?\s*\.\s*)?"?([a-z_][a-z0-9_]*)"?/i.exec(
    stripSqlNoise(sql)
  );
  const name = match?.[1];
  if (!name) return null;
  return collections.find((c) => c === name || c === name.toLowerCase()) ?? null;
}

// The check shares the table with the calendar linter (ADR 0308) — one reading for both.
export { sqlSelectsRecordKey };

export function collectWriteTargetIssues(input: {
  /** The SQL text of a local query; empty for other sources (then no key check). */
  sql: string;
  target: string;
  columns: readonly TargetCheckColumn[];
  /** The field names of the target table; `undefined` while they are not loaded. */
  targetFields: readonly string[] | undefined;
}): WriteTargetIssue[] {
  const { sql, target, columns, targetFields } = input;
  if (target === '') return [];
  const issues: WriteTargetIssue[] = [];

  if (sql !== '' && !sqlSelectsRecordKey(sql)) {
    issues.push({ level: 'warning', code: 'noRecordKey' });
  }

  if (targetFields && targetFields.length > 0) {
    const known = new Set(targetFields);
    // Counted is the field a column writes: a relation shows `kunde_label` and stores `kunde` (ADR 0641).
    const fields = targetFields.map((name) => ({ name }));
    const foreign = columns
      .filter(
        (c) => c.edit?.editable === true && c.field !== '' && !known.has(writtenField(c, fields))
      )
      .map((c) => c.title || c.field);
    if (foreign.length > 0) issues.push({ level: 'error', code: 'notInTarget', fields: foreign });
  }
  return issues;
}

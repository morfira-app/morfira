import type { TFunction } from 'i18next';

/**
 * What the data model has against a record, as a sentence — one place for every surface that says it:
 * the form, the table cell, the message of an action run (ADR 0641). Pure, without the API client.
 */

/** A field finding of the record store, as it travels in `details.record.issues`. */
export interface RecordIssue {
  field?: string;
  /** What the data model calls the field — shown instead of the technical name. */
  label?: string;
  code?: string;
  message?: string;
  /** The allowed values of a selection list (ADR 0266). */
  allowed?: string[];
  /** The violated value limit (ADR 0300) — the sentence names it. */
  bound?: string;
}

/**
 * The translated sentence for a finding — without a code, the English API text. A rule on the record
 * (code `rule`, ADR 0405) shows its message: it is the admin's text, like a field description,
 * and stands there as they wrote it. The key `rule` is only the fallback without a message.
 * Likewise a rule across several rows (`group_rule`, ADR 0412), when the server found it
 * (`bound` = its name): before, it said “Eine Regel über mehrere Zeilen ist verletzt” (a rule across
 * several rows is violated), and the owner of the GaLaBau demo had to find out herself that the crew was already booked (GL7).
 */
export function recordIssueText(issue: RecordIssue, t: TFunction): string {
  if (issue.code === 'rule' && issue.message) return issue.message;
  if (issue.code === 'group_rule' && issue.bound && issue.message) return issue.message;
  const key = `errors.recordIssue.${issue.code ?? ''}`;
  const translated = issue.code ? t(key, { bound: issue.bound ?? '' }) : '';
  return translated && translated !== key ? translated : (issue.message ?? '');
}

/**
 * The name of the field a finding belongs to, as a person knows it — empty for a finding of the whole
 * record and for a unique combination, whose sentence lists its fields itself.
 */
export function recordIssueField(issue: RecordIssue): string {
  return issue.code === 'unique_combination' ? '' : (issue.label ?? issue.field ?? '');
}

/** The whole line: field, sentence and — for a selection list — what applies instead (ADR 0266). */
export function recordIssueLine(issue: RecordIssue, t: TFunction): string {
  const text = recordIssueText(issue, t);
  if (!text) return '';
  const field = recordIssueField(issue);
  const allowed =
    issue.allowed && issue.allowed.length > 0
      ? ` ${t('errors.recordIssue.allowed', { values: issue.allowed.join(', ') })}`
      : '';
  return `${field ? `${field}: ` : ''}${text}${allowed}`;
}

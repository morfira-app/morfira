import { z } from 'zod';

/**
 * Auto values (ADR 0259): a field whose value is assigned **automatically**
 * on creation — a running number, optionally formatted (`R-{YYYY}-{0000}`).
 *
 * Assignment happens in the database (trigger `morfira_auto`, mig. 191), so that every write path — also
 * console and action SQL bypassing the record store — gets the same number. Here stands only what editor,
 * server check and assistant need to know **beforehand**: whether a statement is valid and what a value
 * will look like. The formatting here is a **preview**; `app.collection_auto_format` is authoritative
 * — the shared cases in `auto-value-cases.json` keep both equal.
 */

/** Period after which the count starts anew. */
export const autoResetValues = ['never', 'yearly', 'monthly'] as const;
export type AutoReset = (typeof autoResetValues)[number];

export const recordAutoValueSchema = z.object({
  /** Kind of auto value — today only the running number. */
  kind: z.literal('sequence'),
  /**
   * Pattern: `{YYYY}`, `{YY}`, `{MM}` and exactly one number placeholder `{0…0}` (number of zeros =
   * minimum digits), otherwise literal text. Without a pattern the value is the number itself.
   */
  format: z.string().min(1).max(60).optional(),
  /** Start anew: never (default), yearly, monthly — only if the pattern shows the period. */
  reset: z.enum(autoResetValues).optional(),
  /** First number (default 1). */
  start: z.number().int().min(1).max(999_999_999_999).optional(),
  /**
   * Gapless (E1): counted in the writing transaction — an aborted creation returns
   * its number, concurrent creation waits. Default (`false`): unique — the number is
   * drawn in advance, nothing waits, an abort leaves a gap.
   */
  gapless: z.boolean().optional(),
  /**
   * Assigned only at the transition (demo finding A11, ADR 0394): the number arises as soon as `field` carries one
   * of the `values` — on creation or on a later change. A draft stays without a number,
   * and the numbers are in the order in which invoices are issued, not in that of their
   * drafts. Assignment then always happens in the writing transaction (like `gapless`).
   */
  assignOn: z
    .object({
      field: z.string().min(1).max(63),
      values: z.array(z.string().min(1).max(200)).min(1).max(20),
    })
    .optional(),
});
export type RecordAutoValue = z.infer<typeof recordAutoValueSchema>;

const TOKEN_RE = /\{(YYYY|YY|MM|0+)\}/g;

/** The placeholders of a pattern in order. */
export function autoFormatTokens(format: string): string[] {
  return [...format.matchAll(TOKEN_RE)].map((m) => m[1] ?? '');
}

export type AutoValueIssueCode =
  | 'auto_type'
  | 'auto_format_number'
  | 'auto_format_counter'
  | 'auto_format_braces'
  | 'auto_reset_period'
  | 'auto_with_default';

/**
 * What is wrong with an auto statement — `[]` means fine. The field type is part of it: a
 * formatted number is text, a plain number may be `number` or `text`.
 */
export function autoValueIssues(field: {
  type: string;
  auto?: RecordAutoValue | undefined;
  default?: unknown;
}): AutoValueIssueCode[] {
  const auto = field.auto;
  if (!auto) return [];
  const issues: AutoValueIssueCode[] = [];
  if (field.type !== 'number' && field.type !== 'text') issues.push('auto_type');
  if (field.default !== undefined && field.default !== null && field.default !== '') {
    issues.push('auto_with_default');
  }
  const format = auto.format ?? '';
  if (format !== '') {
    if (field.type === 'number') issues.push('auto_format_number');
    const tokens = autoFormatTokens(format);
    if (tokens.filter((t) => t.startsWith('0')).length !== 1) issues.push('auto_format_counter');
    // A brace that is not a placeholder is almost always a typo (`{JJJJ}`, `{0000`).
    if (format.replace(TOKEN_RE, '').match(/[{}]/)) issues.push('auto_format_braces');
  }
  const tokens = autoFormatTokens(format);
  const hasYear = tokens.includes('YYYY') || tokens.includes('YY');
  const reset = auto.reset ?? 'never';
  // Starting anew without the pattern showing the period would produce the same values every year.
  if (reset === 'yearly' && !hasYear) issues.push('auto_reset_period');
  if (reset === 'monthly' && !(hasYear && tokens.includes('MM'))) issues.push('auto_reset_period');
  return issues;
}

/** The suggested period for a pattern: with month monthly, with year yearly, otherwise never. */
export function suggestAutoReset(format: string | undefined): AutoReset {
  const tokens = autoFormatTokens(format ?? '');
  const hasYear = tokens.includes('YYYY') || tokens.includes('YY');
  if (hasYear && tokens.includes('MM')) return 'monthly';
  return hasYear ? 'yearly' : 'never';
}

/**
 * Preview: the `n`-th number for the date `date` — year and month in **local time Europe/Berlin** (E8),
 * like the database. A longer number is never truncated.
 */
export function formatAutoValue(auto: RecordAutoValue, n: number, date: Date = new Date()): string {
  const format = auto.format ?? '';
  const zahl = String(n);
  if (format === '') return zahl;
  const teile = new Intl.DateTimeFormat('en-CA', {
    timeZone: 'Europe/Berlin',
    year: 'numeric',
    month: '2-digit',
  }).formatToParts(date);
  const jahr = teile.find((p) => p.type === 'year')?.value ?? '';
  const monat = teile.find((p) => p.type === 'month')?.value ?? '';
  let out = format
    .replaceAll('{YYYY}', jahr)
    .replaceAll('{YY}', jahr.slice(-2))
    .replaceAll('{MM}', monat);
  const nullen = /\{(0+)\}/.exec(out)?.[1];
  if (nullen === undefined) return out + zahl;
  out = out.replace(/\{0+\}/, zahl.padStart(nullen.length, '0'));
  return out;
}

/**
 * Formats and their settings as `GET .../records/formats` delivers them — plus the pure
 * helpers around them. Kept apart from the components so that the rules (fill defaults, recognize a
 * custom value, clean up after a changed format) stay testable without a DOM.
 */

export type ParserOptionValue = string | number | boolean;

export interface ParserOption {
  key: string;
  type: 'select' | 'text' | 'boolean' | 'number';
  default?: ParserOptionValue;
  choices?: string[];
  allowCustom?: boolean;
}

export interface FormatOption {
  format: string;
  label: string;
  binary: boolean;
  options: ParserOption[];
}

/**
 * Is the value a set of parser settings? Only flat objects with text/number/boolean —
 * exactly what the file parser seam declares and the server accepts. Used when reading
 * a saved step: what is there came through the Zod schema, but in the editor model is
 * `unknown`.
 */
export function isParserOptionRecord(v: unknown): v is Record<string, ParserOptionValue> {
  if (v === null || typeof v !== 'object' || Array.isArray(v)) return false;
  return Object.values(v).every(
    (value) => typeof value === 'string' || typeof value === 'number' || typeof value === 'boolean'
  );
}

/** File column → field of the data model; empty value = do not import the column. */
export type ColumnMapping = Record<string, string>;

/** Field of the target data model as the preview reports it. */
export interface TargetField {
  name: string;
  label?: string;
  type: string;
  required?: boolean;
}

/**
 * Accept the mapping without overwriting a choice by the user.
 *
 * The suggestion comes again with every preview — set blindly, a mapping just changed by
 * hand would jump back on the next keystroke. Therefore only what applies to a
 * **new** column is accepted; columns already decided stay as they are.
 */
export function mergeMappingSuggestion(
  current: ColumnMapping,
  suggestion: ColumnMapping
): ColumnMapping {
  const merged: ColumnMapping = {};
  for (const [column, target] of Object.entries(suggestion)) {
    merged[column] = Object.prototype.hasOwnProperty.call(current, column)
      ? (current[column] ?? '')
      : target;
  }
  return merged;
}

/** Sentinel of the choice list for “anderes Zeichen…” (other character…) — never a real option value. */
export const CUSTOM_VALUE = '__custom__';

/**
 * Is the current value a free one (not offered)? The empty value counts as one, because it arises exactly
 * when someone chooses “anderes Zeichen…” (other character…) and has typed nothing yet — without this
 * exception the text field would collapse again on the first keystroke.
 */
export function isCustomValue(value: string, choices: string[]): boolean {
  return !choices.includes(value);
}

/** The defaults of a format as start values — what the parser would assume anyway, but visible. */
export function defaultOptionValues(
  format: FormatOption | undefined
): Record<string, ParserOptionValue> {
  const out: Record<string, ParserOptionValue> = {};
  for (const option of format?.options ?? []) {
    if (option.default !== undefined) out[option.key] = option.default;
  }
  return out;
}

/**
 * Send only what the chosen format knows — and only what differs from the default.
 * A `headerRow: 1` from a previously chosen XLSX setting in the CSV call would be at best
 * ineffective and at worst confusing in the audit entry.
 */
export function optionsForRequest(
  format: FormatOption | undefined,
  values: Record<string, ParserOptionValue>
): Record<string, ParserOptionValue> {
  const out: Record<string, ParserOptionValue> = {};
  for (const option of format?.options ?? []) {
    const value = values[option.key];
    if (value === undefined || value === '') continue;
    if (option.default !== undefined && value === option.default) continue;
    out[option.key] = value;
  }
  return out;
}

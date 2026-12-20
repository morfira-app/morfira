import type { ValidateRule } from '@morfira/zod-schemas';
import type { Row } from './transform-ops.js';

/** A single validation failure, shaped for form field display. */
export interface ValidationError {
  field: string;
  message: string;
  value: unknown;
}

/**
 * Pure, declarative row validation (no code-eval). Each rule names
 * a field + a check; every failing row/field produces a `ValidationError`. `unique` is evaluated
 * across the whole row set, the rest per row. Returned array is empty when everything passes.
 */
export function validateRows(rows: Row[], rules: ValidateRule[]): ValidationError[] {
  const errors: ValidationError[] = [];

  for (const rule of rules) {
    const msg = rule.message ?? `${rule.field}: ${rule.check} failed`;

    if (rule.check === 'unique') {
      const seen = new Map<string, number>();
      for (const row of rows) {
        const key = JSON.stringify(row[rule.field] ?? null);
        seen.set(key, (seen.get(key) ?? 0) + 1);
      }
      for (const row of rows) {
        const key = JSON.stringify(row[rule.field] ?? null);
        if ((seen.get(key) ?? 0) > 1) errors.push({ field: rule.field, message: msg, value: row[rule.field] });
      }
      continue;
    }

    for (const row of rows) {
      const value = row[rule.field];
      if (!passesCheck(rule, value)) errors.push({ field: rule.field, message: msg, value });
    }
  }

  return errors;
}

function passesCheck(rule: ValidateRule, value: unknown): boolean {
  switch (rule.check) {
    case 'required':
      return value !== null && value !== undefined && value !== '';
    case 'min':
      return Number(value) >= Number(rule.value);
    case 'max':
      return Number(value) <= Number(rule.value);
    case 'min_length':
      return String(value ?? '').length >= Number(rule.value);
    case 'max_length':
      return String(value ?? '').length <= Number(rule.value);
    case 'regex':
      try {
        return new RegExp(String(rule.pattern ?? '')).test(String(value ?? ''));
      } catch {
        return false;
      }
    case 'in_list':
      return (rule.list ?? []).includes(String(value));
    default:
      return true;
  }
}

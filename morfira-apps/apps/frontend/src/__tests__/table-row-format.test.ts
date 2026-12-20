// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  matchRowFormat,
  ruleMatches,
  resolveRuleClass,
  ROW_FORMAT_STYLES,
  type RowFormatRule,
} from '../features/elements/table/row-format.js';

describe('row-format rule evaluation', () => {
  const row = { status: 'overdue', amount: 1200, owner: '', tags: 'a,b' };

  it('matches equality loosely (config string vs numeric cell)', () => {
    expect(ruleMatches({ n: 5 }, { field: 'n', op: '==', value: '5' })).toBe(true);
    expect(ruleMatches({ n: 5 }, { field: 'n', op: '!=', value: '5' })).toBe(false);
  });

  it('compares numeric operators via Number coercion', () => {
    expect(ruleMatches(row, { field: 'amount', op: '>', value: '1000' })).toBe(true);
    expect(ruleMatches(row, { field: 'amount', op: '<=', value: '1200' })).toBe(true);
    expect(ruleMatches(row, { field: 'amount', op: '<', value: '1000' })).toBe(false);
  });

  it('handles contains case-insensitively', () => {
    expect(ruleMatches(row, { field: 'status', op: 'contains', value: 'DUE' })).toBe(true);
  });

  it('handles empty / not_empty without a value', () => {
    expect(ruleMatches(row, { field: 'owner', op: 'empty' })).toBe(true);
    expect(ruleMatches(row, { field: 'status', op: 'not_empty' })).toBe(true);
  });

  it('supports in / not_in with comma lists and arrays', () => {
    expect(ruleMatches(row, { field: 'status', op: 'in', value: 'open, overdue' })).toBe(true);
    expect(ruleMatches(row, { field: 'status', op: 'not_in', value: ['open', 'done'] })).toBe(true);
  });

  it('löst den Vorgabe-Stil auf — und nichts sonst', () => {
    expect(resolveRuleClass({ field: 'x', op: 'empty', style: 'red' })).toBe(ROW_FORMAT_STYLES.red);
    expect(resolveRuleClass({ field: 'x', op: 'empty' })).toBe('');
    // The former class field was dropped with ADR 0092: A remnant in an old configuration
    // is ignored, instead of feigning an effect that it never reliably had.
    expect(
      resolveRuleClass({
        field: 'x',
        op: 'empty',
        style: 'bold',
        className: 'underline',
      } as RowFormatRule)
    ).toBe(ROW_FORMAT_STYLES.bold);
  });

  it('combines classes of all matching rules and ignores non-matches/empty fields', () => {
    const rules: RowFormatRule[] = [
      { field: 'status', op: '==', value: 'overdue', style: 'red' },
      { field: 'amount', op: '>', value: '1000', style: 'bold' },
      { field: 'status', op: '==', value: 'done', style: 'green' },
      { field: '', op: 'empty', style: 'gray' },
    ];
    const cls = matchRowFormat(row, rules);
    expect(cls).toContain(ROW_FORMAT_STYLES.red);
    expect(cls).toContain(ROW_FORMAT_STYLES.bold);
    expect(cls).not.toContain(ROW_FORMAT_STYLES.green);
    expect(cls).not.toContain(ROW_FORMAT_STYLES.gray);
  });

  it('returns empty string for no rules', () => {
    expect(matchRowFormat(row, undefined)).toBe('');
    expect(matchRowFormat(row, [])).toBe('');
  });
});

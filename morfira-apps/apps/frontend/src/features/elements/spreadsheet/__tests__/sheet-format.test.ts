// @vitest-environment node
import { describe, it, expect } from 'vitest';
import {
  formatCellDisplay,
  validateCell,
  conditionalTone,
  setRangeStyle,
  styleAt,
  styleClasses,
  setColumnFormat,
  toneClasses,
  type ConditionalFormat,
} from '../sheet-format.js';
import { buildSheet } from '../spreadsheet-model.js';

describe('formatCellDisplay', () => {
  it('formats numbers, currency and percent locale-aware', () => {
    expect(formatCellDisplay('1234.5', 'number', 'de-DE')).toBe('1.234,5');
    expect(formatCellDisplay('1234.5', 'number', 'en-US')).toBe('1,234.5');
    expect(formatCellDisplay('19.99', 'currency', 'de-DE')).toContain('€');
    // de-DE puts a narrow no-break space (U+202F) before the percent sign.
    expect(formatCellDisplay('0.19', 'percent', 'de-DE')).toMatch(/^19\s%$/);
  });

  it('formats ISO dates and leaves the rest verbatim', () => {
    expect(formatCellDisplay('2026-07-02', 'date', 'de-DE')).toBe('2.7.2026');
    expect(formatCellDisplay('kein datum', 'date', 'de-DE')).toBe('kein datum');
  });

  it('never touches text format, empty cells or error values', () => {
    expect(formatCellDisplay('foo', 'number', 'de-DE')).toBe('foo');
    expect(formatCellDisplay('', 'currency', 'de-DE')).toBe('');
    expect(formatCellDisplay('#DIV/0!', 'number', 'de-DE')).toBe('#DIV/0!');
    expect(formatCellDisplay('42', undefined, 'de-DE')).toBe('42');
    expect(formatCellDisplay('42', 'text', 'de-DE')).toBe('42');
  });
});

describe('validateCell', () => {
  it('checks number, date and select columns; empty and formulas always pass', () => {
    const num = { key: 'a', title: 'A', type: 'number' as const };
    expect(validateCell('12.5', num)).toBe(true);
    expect(validateCell('abc', num)).toBe(false);
    expect(validateCell('', num)).toBe(true);
    expect(validateCell('=A1+1', num)).toBe(true);

    const date = { key: 'a', title: 'A', type: 'date' as const };
    expect(validateCell('2026-07-02', date)).toBe(true);
    expect(validateCell('02.07.2026', date)).toBe(false);

    const sel = { key: 'a', title: 'A', type: 'select' as const, options: ['offen', 'fertig'] };
    expect(validateCell('offen', sel)).toBe(true);
    expect(validateCell('unbekannt', sel)).toBe(false);

    expect(validateCell('alles ok', { key: 'a', title: 'A' })).toBe(true);
  });
});

describe('conditionalTone', () => {
  const rules: ConditionalFormat[] = [
    { column: 'betrag', op: 'gt', value: 100, tone: 'red' },
    { op: 'empty', tone: 'amber' },
    { op: 'contains', value: 'ok', tone: 'green' },
  ];

  it('applies the first matching rule with column scoping', () => {
    expect(conditionalTone('150', 'betrag', rules)).toBe('red');
    expect(conditionalTone('150', 'andere', rules)).toBeNull();
    expect(conditionalTone('', 'betrag', rules)).toBe('amber');
    expect(conditionalTone('alles OK', 'andere', rules)).toBe('green');
    expect(conditionalTone('50', 'betrag', rules)).toBeNull();
  });

  it('compares eq numerically and textually', () => {
    expect(conditionalTone('5', 'a', [{ op: 'eq', value: 5, tone: 'blue' }])).toBe('blue');
    expect(conditionalTone('Ja', 'a', [{ op: 'eq', value: 'ja', tone: 'blue' }])).toBe('blue');
  });
});

describe('cell styles', () => {
  it('merges, toggles off and cleans empty styles over a range', () => {
    let styles = setRangeStyle({}, { r1: 0, c1: 0, r2: 1, c2: 1 }, { bold: true });
    expect(styleAt(styles, 1, 1).bold).toBe(true);
    styles = setRangeStyle(styles, { r1: 0, c1: 0, r2: 0, c2: 0 }, { tone: 'green' });
    expect(styleAt(styles, 0, 0)).toEqual({ bold: true, tone: 'green' });
    styles = setRangeStyle(styles, { r1: 0, c1: 0, r2: 1, c2: 1 }, { bold: null, tone: null });
    expect(styles).toEqual({});
  });

  it('maps styles to tailwind classes and tones stay dark-mode paired', () => {
    expect(styleClasses({ bold: true, italic: true, align: 'right' })).toBe(
      'font-semibold italic text-right'
    );
    for (const cls of Object.values(toneClasses)) expect(cls).toContain('dark:');
  });
});

describe('setColumnFormat', () => {
  it('sets and clears a column format immutably', () => {
    const sheet = buildSheet({ name: 'S', blankRows: 1, blankCols: 2 });
    const withFmt = setColumnFormat(sheet, 1, 'currency');
    expect(withFmt.columns[1]?.format).toBe('currency');
    expect(sheet.columns[1]?.format).toBeUndefined();
    const cleared = setColumnFormat(withFmt, 1, 'text');
    expect(cleared.columns[1]?.format).toBeUndefined();
  });
});

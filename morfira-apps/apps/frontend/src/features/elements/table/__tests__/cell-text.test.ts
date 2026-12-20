// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { cellText } from '../formatters.js';

// A table shows what the data source delivers — and an API source also delivers objects
// (e.g. the typed properties of a note: `{ status: 'offen', frist: '2027-03-01' }`).
// Without this preparation `[object Object]` stood there, exactly in the column that matters.

describe('cellText', () => {
  it('zeigt ein Objekt als lesbare Schlüssel-Wert-Folge', () => {
    expect(cellText({ status: 'offen', frist: '2027-03-01' })).toBe(
      'status: offen · frist: 2027-03-01'
    );
  });

  it('behält bei einfachen Werten die bisherige Darstellung', () => {
    expect(cellText('offen')).toBe('offen');
    expect(cellText(1200)).toBe('1200');
    expect(cellText(false)).toBe('false'); // a boolean stays visible
    expect(cellText(['urlaub', 'antrag'])).toBe('urlaub, antrag');
  });

  it('macht aus leeren Werten eine leere Zelle, keinen Text „null"', () => {
    expect(cellText(null)).toBe('');
    expect(cellText(undefined)).toBe('');
    expect(cellText({})).toBe('');
  });

  it('steigt in verschachtelte Werte ab', () => {
    expect(cellText({ bereiche: ['personal', 'finanzen'] })).toBe('bereiche: personal, finanzen');
  });
});

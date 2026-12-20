// @vitest-environment node
import { describe, it, expect } from 'vitest';

import { formatKpiValue } from '../kpi-format.js';

/** ADR 0278: The metric speaks the language of the interface — not `31.9 K €` in German. */
describe('formatKpiValue', () => {
  it('schreibt Tausender auf Deutsch aus, ohne englisches K', () => {
    expect(formatKpiValue(31_912.5, 'de')).toBe('31.913');
    expect(formatKpiValue(-45_200, 'de')).toBe('-45.200');
  });

  it('kürzt ab der Million mit der deutschen Kurzform ab', () => {
    // Intl separates number and short form with a non-breaking space — good, it does not wrap.
    expect(formatKpiValue(1_234_567, 'de')).toBe('1,2\u00a0Mio.');
    expect(formatKpiValue(2_500_000_000, 'de')).toBe('2,5\u00a0Mrd.');
  });

  it('behält kleine Werte mit bis zu zwei Nachkommastellen', () => {
    expect(formatKpiValue(12.75, 'de')).toBe('12,75');
    expect(formatKpiValue(0, 'de')).toBe('0');
  });

  it('folgt einer englischen Oberfläche', () => {
    expect(formatKpiValue(31_912.5, 'en')).toBe('31,913');
    expect(formatKpiValue(1_234_567, 'en')).toBe('1.2M');
  });
});

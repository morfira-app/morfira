// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { metricGridTemplate } from '../features/elements/metric-group/metric-grid.js';

describe('metricGridTemplate', () => {
  it('bricht statt zu quetschen: Mindestbreite je Kachel, Lücken eingerechnet', () => {
    expect(metricGridTemplate(4)).toBe(
      'repeat(auto-fit, minmax(max(8rem, calc((100% - 3 * 0.75rem) / 4)), 1fr))'
    );
  });

  it('bleibt bei einer Spalte und bei Unsinn gültig', () => {
    expect(metricGridTemplate(1)).toContain('calc((100% - 0 * 0.75rem) / 1)');
    expect(metricGridTemplate(0)).toContain('/ 1)');
  });
});

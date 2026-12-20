// @vitest-environment node
import { describe, it, expect, vi } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';

vi.mock('react-i18next', () => ({ useTranslation: () => ({ t: (k: string) => k, i18n: {} }) }));
const { DIAGRAMM_G2 } = await import('../ChartElement.js');

/**
 * GUARD for ADR 0495: grid, axes, tooltip and hover of the chart read
 * tokens from generation 2 — no fixed light value that stands in the dark as a light line or white box
 * (before `#f0f0f0`, `#666`, white tooltip). Generation 1 keeps its values.
 */

const QUELLE = readFileSync(
  resolve(process.cwd(), 'src/features/elements/chart/ChartElement.tsx'),
  'utf8'
);

function blaetter(o: unknown, pfad = ''): Array<[string, unknown]> {
  if (o && typeof o === 'object') {
    return Object.entries(o).flatMap(([k, v]) => blaetter(v, pfad ? `${pfad}.${k}` : k));
  }
  return [[pfad, o]];
}

describe('Diagramm ab Generation 2: Farben nur aus Tokens', () => {
  it('jede Farbangabe ist ein var(--…), keine Hex- oder Namensfarbe', () => {
    for (const [pfad, wert] of blaetter(DIAGRAMM_G2)) {
      if (/(stroke|fill|background|color|border)$/i.test(pfad)) {
        expect(String(wert), pfad).toMatch(/var\(--/);
        expect(String(wert), pfad).not.toMatch(/#[0-9a-f]{3,6}\b/i);
      }
    }
  });

  it('Gitter und Achsen wählen je Generation — beide Diagrammformen mit Achsen', () => {
    expect(QUELLE).toContain('const gitter = g2 ? DIAGRAMM_G2.gitter : GRID_STYLE;');
    expect(QUELLE).toContain('const achse = g2 ? DIAGRAMM_G2.achse : AXIS_TICK;');
    expect(QUELLE.match(/<CartesianGrid \{\.\.\.gitter\} \/>/g)).toHaveLength(2);
    expect(QUELLE).not.toMatch(/<CartesianGrid \{\.\.\.GRID_STYLE\}/);
    expect(QUELLE.match(/<YAxis \{\.\.\.achse\} \/>/g)).toHaveLength(2);
    expect(QUELLE.match(/\{\.\.\.DIAGRAMM_G2\.tooltip\}/g)?.length).toBe(3);
  });
});

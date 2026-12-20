// @vitest-environment node
import { describe, it, expect } from 'vitest';

import { bedingungenAus } from '../features/agenten/AgentRegeln.js';

/** The conditions of an approval rule (Core ADR-087) in the form the Core checks. */
describe('bedingungenAus', () => {
  it('formt jede Zeile zu genau einem Operator je Argument', () => {
    expect(
      bedingungenAus([
        { argument: 'betrag', op: 'max', wert: '250' },
        { argument: 'an', op: 'suffix', wert: '@firma.de' },
        { argument: 'stufe', op: 'in', wert: 'eins, zwei' },
        { argument: 'anzahl', op: 'equals', wert: '3' },
        { argument: 'art', op: 'equals', wert: 'mahnung' },
      ])
    ).toEqual({
      betrag: { max: 250 },
      an: { suffix: '@firma.de' },
      stufe: { in: ['eins', 'zwei'] },
      anzahl: { equals: 3 },
      art: { equals: 'mahnung' },
    });
  });

  it('übergeht Zeilen ohne Argument', () => {
    expect(bedingungenAus([{ argument: ' ', op: 'equals', wert: 'x' }])).toEqual({});
  });
});

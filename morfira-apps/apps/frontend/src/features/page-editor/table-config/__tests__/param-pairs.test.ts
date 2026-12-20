// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { formatPairs, parsePairs } from '../param-pairs.js';

/** Value→text pairs of the badges in the column editor — formerly maintainable only in the JSON. */
describe('parsePairs / formatPairs', () => {
  it('eine Zeile je Paar, Text darf Komma und Gleichheitszeichen tragen', () => {
    expect(parsePairs('stale = Nicht bestätigt, bitte prüfen\ngap=a=b')).toEqual({
      stale: 'Nicht bestätigt, bitte prüfen',
      gap: 'a=b',
    });
  });

  it('überspringt halbe und leere Zeilen', () => {
    expect(parsePairs('ohne Gleichheitszeichen\n= nur Text\nwert =\n\n')).toEqual({});
  });

  it('Hin- und Rückweg sind gleich', () => {
    const paare = { stale: 'Überfällig', orphan: 'Verwaist' };
    expect(parsePairs(formatPairs(paare))).toEqual(paare);
    expect(formatPairs(undefined)).toBe('');
    expect(formatPairs(['x'])).toBe('');
  });
});

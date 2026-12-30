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
    expect(parsePairs('ohne Gleichheitszeichen\nwert =\n=\n\n')).toEqual({});
  });

  it('eine Zeile mit Gleichheitszeichen am Anfang benennt den leeren Wert (ADR 0639)', () => {
    expect(parsePairs('= offen\n30 = reduziert')).toEqual({ '': 'offen', 30: 'reduziert' });
    // Before, opening the editor and leaving the field dropped a name that came from the JSON.
    expect(parsePairs(formatPairs({ '': 'offen' }))).toEqual({ '': 'offen' });
    expect(formatPairs({ '': 'offen' })).toBe('= offen');
  });

  it('Hin- und Rückweg sind gleich', () => {
    const paare = { stale: 'Überfällig', orphan: 'Verwaist' };
    expect(parsePairs(formatPairs(paare))).toEqual(paare);
    expect(formatPairs(undefined)).toBe('');
    expect(formatPairs(['x'])).toBe('');
  });
});

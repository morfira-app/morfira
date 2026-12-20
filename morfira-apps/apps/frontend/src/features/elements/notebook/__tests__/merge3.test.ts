// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { merge3, matchLines } from '../merge3.js';

const M = { mine: '<<< ich', theirs: '=== andere', end: '>>>' };
const t = (...lines: string[]) => lines.join('\n');

describe('merge3 — zwei Fassungen einer Seite vereinen', () => {
  it('Änderungen an verschiedenen Stellen kommen beide an, ohne Konflikt', () => {
    const base = t('# Dach', '', 'Ziegel rot', '', 'Termin offen');
    const mine = t('# Dach', '', 'Ziegel anthrazit', '', 'Termin offen');
    const theirs = t('# Dach', '', 'Ziegel rot', '', 'Termin 12.03.');
    expect(merge3(base, mine, theirs, M)).toEqual({
      text: t('# Dach', '', 'Ziegel anthrazit', '', 'Termin 12.03.'),
      conflicts: 0,
    });
  });

  it('eingefügte Zeilen beider Seiten bleiben erhalten', () => {
    const base = t('a', 'b', 'c');
    const r = merge3(base, t('a', 'neu von mir', 'b', 'c'), t('a', 'b', 'c', 'neu von dir'), M);
    expect(r).toEqual({ text: t('a', 'neu von mir', 'b', 'c', 'neu von dir'), conflicts: 0 });
  });

  it('dieselbe Stelle unterschiedlich geändert: Konflikt mit beiden Fassungen im Text', () => {
    const r = merge3(
      t('a', 'Preis 100', 'c'),
      t('a', 'Preis 120', 'c'),
      t('a', 'Preis 90', 'c'),
      M
    );
    expect(r.conflicts).toBe(1);
    expect(r.text).toBe(t('a', '<<< ich', 'Preis 120', '=== andere', 'Preis 90', '>>>', 'c'));
  });

  it('dieselbe Änderung auf beiden Seiten ist kein Konflikt', () => {
    expect(merge3(t('a', 'b'), t('a', 'B'), t('a', 'B'), M)).toEqual({
      text: t('a', 'B'),
      conflicts: 0,
    });
  });

  it('nur eine Seite hat geändert: deren Fassung gilt', () => {
    expect(merge3('alt', 'alt', 'neu', M).text).toBe('neu');
    expect(merge3('alt', 'neu', 'alt', M).text).toBe('neu');
  });

  it('gelöscht auf der einen, unverändert auf der anderen Seite: gelöscht', () => {
    expect(merge3(t('a', 'b', 'c'), t('a', 'c'), t('a', 'b', 'c', 'd'), M)).toEqual({
      text: t('a', 'c', 'd'),
      conflicts: 0,
    });
  });
});

describe('matchLines', () => {
  it('ordnet gleiche Zeilen in Reihenfolge zu', () => {
    expect(matchLines(['a', 'b', 'c'], ['a', 'x', 'c'])).toEqual([0, -1, 2]);
    expect(matchLines(['a', 'b'], ['x', 'a', 'b'])).toEqual([1, 2]);
  });
});

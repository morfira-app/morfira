// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { findQuote, quoteOf, quoteRanges } from '../comment-anchor.js';

describe('Zitat eines Kommentars', () => {
  it('zieht Leerraum zusammen und kürzt am Wort', () => {
    expect(quoteOf('  Ziegel\n  rot,\t400 Stück ')).toBe('Ziegel rot, 400 Stück');
    const lang = quoteOf('wort '.repeat(200));
    expect(lang.length).toBeLessThanOrEqual(500);
    expect(lang.endsWith('wort')).toBe(true);
  });

  it('findet die Stelle auch nach einem neuen Umbruch', () => {
    const text = 'Vorher.\nZiegel rot,\n400 Stück, geliefert.';
    const hit = findQuote(text, 'Ziegel rot, 400 Stück');
    expect(hit && text.slice(hit.from, hit.to)).toBe('Ziegel rot,\n400 Stück');
  });

  it('Sonderzeichen im Zitat sind Text; ein geänderter Wortlaut wird nicht gefunden', () => {
    expect(findQuote('Preis (netto): 12,50 €*', '(netto): 12,50 €*')).toEqual({ from: 6, to: 23 });
    expect(findQuote('Ziegel anthrazit', 'Ziegel rot')).toBeNull();
    expect(findQuote('Text', '  ')).toBeNull();
  });

  it('mehrere Zitate: in Textreihenfolge, ohne Überschneidung, jedes einmal', () => {
    const text = 'Alpha Beta Gamma Delta';
    expect(quoteRanges(text, ['Gamma', 'Alpha Beta', 'Beta Gamma', 'Gamma', 'fehlt']).map((r) => r.quote)).toEqual([
      'Alpha Beta',
      'Gamma',
    ]);
  });
});

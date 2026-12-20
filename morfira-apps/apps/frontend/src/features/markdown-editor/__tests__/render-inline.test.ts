import { describe, it, expect } from 'vitest';
import { renderInline } from '../table-widget.js';

/**
 * Formatted line text (table cells, task list of the notebook): via the DOM, never
 * `innerHTML` — and nested, so that a piece of code in the link text shows no backticks.
 */
const zeige = (text: string) => {
  const el = document.createElement('span');
  renderInline(el, text);
  return el;
};

describe('renderInline', () => {
  it('Code im Link-Text: ohne Backticks, als Code im Link', () => {
    const el = zeige(
      'Homepage umsetzen (siehe [`Homepage-Umsetzung.md`](./Homepage-Umsetzung.md))'
    );
    expect(el.textContent).toBe('Homepage umsetzen (siehe Homepage-Umsetzung.md)');
    expect(el.querySelector('.cm-lp-link code')?.textContent).toBe('Homepage-Umsetzung.md');
  });

  it('Code in Fett und in Kursiv wird formatiert; der Inhalt von Code bleibt roh', () => {
    const el = zeige('**Name `x`** und *Marke `y`* — `**roh**`');
    expect(el.querySelector('strong code')?.textContent).toBe('x');
    expect(el.querySelector('em code')?.textContent).toBe('y');
    expect(el.querySelector(':scope > code')?.textContent).toBe('**roh**');
    expect(el.textContent).toBe('Name x und Marke y — **roh**');
  });

  it('ein Verweis ohne Anzeigetext zeigt seinen Titel wörtlich, mit Anzeigetext formatiert', () => {
    const ohne = zeige('[[Notiz_mit_*Sternen*]]');
    expect(ohne.querySelector('[data-wikilink]')?.textContent).toBe('Notiz_mit_*Sternen*');
    const mit = zeige('[[Notiz|**fett**]]');
    expect(mit.querySelector('[data-wikilink] strong')?.textContent).toBe('fett');
  });

  it('nur Text, nie HTML; Links ins Netz tragen ihr Ziel, andere nicht', () => {
    const el = zeige(
      '<img src=x onerror=alert(1)> [Netz](https://example.org) [lokal](javascript:x)'
    );
    expect(el.querySelector('img')).toBeNull();
    const links = el.querySelectorAll<HTMLElement>('.cm-lp-link');
    expect(links[0]?.dataset['href']).toBe('https://example.org');
    expect(links[1]?.dataset['href']).toBeUndefined();
  });
});

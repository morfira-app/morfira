// @vitest-environment node
import { describe, expect, it } from 'vitest';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import AiMarkdown, { cellClasses, plainText, SHORT_CELL } from '../AiMarkdown.js';

/**
 * The text of a language model is shown as Markdown (ADR 0599). It began with a table of open invoices
 * in “Mein Assistent” stood as a wall of pipes (acceptance 2026-12-11).
 */

const html = (text: string) => renderToStaticMarkup(createElement(AiMarkdown, { text }));

const INVOICES = [
  'Folgende 2 Rechnungen sind offen:',
  '',
  '| Rechnung | Kunde | Brutto | Fälligkeit |',
  '| :--- | :--- | ---: | :--- |',
  '| RE-2026-0098 | Autohaus Berger KG | 16.488,40 € | 29.09.2026 |',
  '| RE-2026-0095 | Gemeinde Waldstetten – Bauamt, Abteilung Hochbau und Liegenschaften | 36.063,14 € | 05.10.2026 |',
].join('\n');

describe('AiMarkdown', () => {
  it('renders a table as a table, scrolling instead of squeezing', () => {
    const out = html(INVOICES);
    expect(out).not.toContain('| :---');
    expect(out).toContain('<table');
    expect(out).toMatch(/<div class="[^"]*overflow-x-auto[^"]*"><table/);
    expect(out).toContain('<th');
    expect((out.match(/<tr/g) ?? []).length).toBe(3);
  });

  it('takes the alignment from the table: amounts right-aligned with digits of equal width', () => {
    const out = html(INVOICES);
    expect(out).toMatch(/<td class="[^"]*text-right[^"]*tabular-nums[^"]*">16\.488,40 €<\/td>/);
    expect(out).toMatch(/<td class="[^"]*text-left[^"]*">Autohaus Berger KG<\/td>/);
    // No inline style — Tailwind only, and nothing the CSP has to allow.
    expect(out).not.toContain('style=');
  });

  it('keeps short cells on one line and gives long ones a minimum width', () => {
    const out = html(INVOICES);
    expect(out).toMatch(/<td class="[^"]*whitespace-nowrap[^"]*">RE-2026-0098<\/td>/);
    expect(out).toMatch(/<td class="[^"]*min-w-48[^"]*">Gemeinde Waldstetten/);
  });

  it('keeps a single line break of the model as a line break, but not inside code', () => {
    const out = html('Erste Zeile\nZweite Zeile\n\n```\na\nb\n```');
    expect(out).toMatch(/Erste Zeile<br\/>\s*Zweite Zeile/);
    expect(out).toContain('a\nb');
  });

  it('renders lists and emphasis', () => {
    const out = html('- **eins**\n- zwei');
    expect(out).toContain('<ul');
    expect(out).toContain('<strong>eins</strong>');
  });

  it('renders no HTML of the model', () => {
    const out = html('Hallo <script>alert(1)</script> <b>fett</b>');
    expect(out).not.toContain('<script');
    expect(out).not.toContain('<b>');
  });

  it('shows no foreign image, only its alternative text', () => {
    const out = html('![Logo](https://example.com/pixel.png)');
    expect(out).not.toContain('<img');
    expect(out).toContain('[Logo]');
  });

  it('opens external links in a new tab and drops script addresses', () => {
    expect(html('[Seite](https://example.com)')).toContain('target="_blank"');
    expect(html('[Seite](https://example.com)')).toContain('rel="noopener noreferrer"');
    expect(html('[intern](/demo/rechnungen)')).not.toContain('target=');
    expect(html('[böse](javascript:alert(1))')).not.toContain('javascript:');
  });

  it('turns headings into emphasized lines, not page headings', () => {
    const out = html('# Übersicht\n\nText');
    expect(out).not.toContain('<h1');
    expect(out).toContain('Übersicht');
  });
});

describe('cellClasses', () => {
  it('marks numbers and dates as tabular even without alignment', () => {
    expect(cellClasses('29.09.2026', undefined, false)).toContain('tabular-nums');
    expect(cellClasses('1.234,50 €', undefined, false)).toContain('tabular-nums');
    expect(cellClasses('12 %', undefined, false)).toContain('tabular-nums');
    expect(cellClasses('Autohaus Berger', undefined, false)).not.toContain('tabular-nums');
  });

  it('wraps from the threshold on', () => {
    expect(cellClasses('x'.repeat(SHORT_CELL), undefined, false)).toContain('whitespace-nowrap');
    expect(cellClasses('x'.repeat(SHORT_CELL + 1), undefined, false)).toContain('min-w-48');
  });

  it('follows the alignment of the table', () => {
    expect(cellClasses('a', 'right', false)).toContain('text-right');
    expect(cellClasses('a', 'center', true)).toContain('text-center');
    expect(cellClasses('a', undefined, true)).toContain('text-left');
  });
});

describe('plainText', () => {
  it('reads the text of nested elements', () => {
    expect(plainText(['RE-', createElement('strong', null, '0098'), 7])).toBe('RE-00987');
  });
});

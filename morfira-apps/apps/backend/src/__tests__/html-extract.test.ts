import { describe, it, expect } from 'vitest';
import { extractHtmlRows } from '../services/actions/html-extract.js';

/**
 * HTML to rows — the case for which one otherwise reflexively reaches for a browser although the page
 * is static. It is tested on a page with the quirks that actually occur in the field:
 * relative links, script extras, missing cells, whitespace from formatting.
 */
const SEITE = `
<!doctype html>
<html>
  <head>
    <style>.x { color: red }</style>
    <script>window.__DATA__ = { geheim: 1 };</script>
  </head>
  <body>
    <table id="preise">
      <tbody>
        <tr data-artikel="A-1">
          <td class="name"><a href="/artikel/1">  Schraube
             M4</a></td>
          <td class="preis">1,20 €</td>
        </tr>
        <tr data-artikel="A-2">
          <td class="name"><a href="https://andere.example/x">Mutter M4</a></td>
        </tr>
      </tbody>
    </table>
  </body>
</html>`;

describe('extractHtmlRows', () => {
  it('liest eine Tabelle zu Zeilen — Text, Attribut und Zeilen-Attribut', () => {
    const rows = extractHtmlRows({
      html: SEITE,
      rowSelector: '#preise tbody tr',
      fields: {
        artikel: '@data-artikel',
        name: 'td.name',
        link: 'td.name a@href',
        preis: 'td.preis',
      },
      baseUrl: 'https://shop.example/katalog/seite-1',
    });

    expect(rows).toEqual([
      {
        artikel: 'A-1',
        // Whitespace from formatting is collapsed — otherwise the indentation ends up in the field.
        name: 'Schraube M4',
        link: 'https://shop.example/artikel/1',
        preis: '1,20 €',
      },
      {
        artikel: 'A-2',
        name: 'Mutter M4',
        // An already absolute address is left untouched.
        link: 'https://andere.example/x',
        // Missing cell: `null`, not empty text — the difference between "not there" and "empty".
        preis: null,
      },
    ]);
  });

  it('liefert ohne Zeilen-Selektor genau eine Zeile aus dem ganzen Dokument', () => {
    const rows = extractHtmlRows({ html: SEITE, fields: { erster: 'td.name a' } });
    expect(rows).toEqual([{ erster: 'Schraube M4' }]);
  });

  it('lässt Skript- und Style-Inhalte aus dem Text heraus', () => {
    const rows = extractHtmlRows({ html: SEITE, fields: { alles: 'body' } });
    expect(String(rows[0]!['alles'])).not.toContain('__DATA__');
    expect(String(rows[0]!['alles'])).toContain('Schraube M4');
  });

  it('verwechselt ein `@` im Attribut-Selektor nicht mit dem Attribut-Trenner', () => {
    const html = '<a href="/x" data-mail="a@b.de">Text</a>';
    expect(extractHtmlRows({ html, fields: { t: 'a[data-mail="a@b.de"]' } })).toEqual([
      { t: 'Text' },
    ]);
  });

  it('lässt relative Adressen stehen, wenn es keine Basis gibt', () => {
    expect(extractHtmlRows({ html: SEITE, fields: { l: 'td.name a@href' } })).toEqual([
      { l: '/artikel/1' },
    ]);
  });
});

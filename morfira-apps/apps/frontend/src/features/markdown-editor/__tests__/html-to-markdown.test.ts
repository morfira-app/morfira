import { describe, it, expect } from 'vitest';
import { hasStructure, htmlToMarkdown } from '../html-to-markdown.js';

describe('Einfügen aus Word, Outlook und Web', () => {
  it('Überschriften, Hervorhebung und Links', () => {
    const md = htmlToMarkdown(
      '<h2>Angebot</h2><p>Das ist <b>wichtig</b> und <em>eilig</em>, siehe <a href="https://example.org/a">hier</a>.</p>'
    );
    expect(md).toBe(
      '## Angebot\n\nDas ist **wichtig** und *eilig*, siehe [hier](https://example.org/a).'
    );
  });

  it('Listen mit Unterpunkten und Nummern', () => {
    const md = htmlToMarkdown(
      '<ul><li>Ziegel<ul><li>rot</li></ul></li><li>Latten</li></ul><ol><li>eins</li><li>zwei</li></ol>'
    );
    expect(md).toBe('- Ziegel\n  - rot\n- Latten\n\n1. eins\n2. zwei');
  });

  it('Tabellen (Excel, Word) werden Pipe-Tabellen', () => {
    const md = htmlToMarkdown(
      '<table><tr><td>Artikel</td><td>Menge</td></tr><tr><td>Ziegel</td><td>400</td></tr></table>'
    );
    expect(md.split('\n')).toEqual([
      '| Artikel | Menge |',
      '| ------- | ----- |',
      '| Ziegel  | 400   |',
    ]);
  });

  it('Google Docs: Fett aus dem Stil, die Hülle <b font-weight:normal> ist keins', () => {
    const md = htmlToMarkdown(
      '<b style="font-weight:normal"><p><span style="font-weight:700">Titel</span><span> und Text</span></p></b>'
    );
    expect(md).toBe('**Titel** und Text');
  });

  it('Word-Listen aus mso-list-Absätzen, ohne das Aufzählungszeichen', () => {
    const html =
      "<p class=MsoListParagraph style='mso-list:l0 level1 lfo1'><!--[if !supportLists]--><span>·<span>&nbsp;&nbsp;</span></span><!--[endif]-->Erster</p>" +
      "<p class=MsoListParagraph style='mso-list:l0 level2 lfo1'><!--[if !supportLists]--><span>o<span>&nbsp;</span></span><!--[endif]-->Unterpunkt</p>";
    expect(htmlToMarkdown(html)).toBe('- Erster\n  - Unterpunkt');
  });

  it('Zitat, Code und Trennlinie', () => {
    const md = htmlToMarkdown(
      '<blockquote><p>Zitat</p></blockquote><pre>a = 1\nb = 2</pre><hr><p>Ende</p>'
    );
    expect(md).toBe('> Zitat\n\n```\na = 1\nb = 2\n```\n\n---\n\nEnde');
  });

  it('maskiert Sterne im Text, aber keine Unterstriche im Wort', () => {
    expect(htmlToMarkdown('<p><b>x</b> 2 * 3 und datei_name</p>')).toBe(
      '**x** 2 \\* 3 und datei_name'
    );
  });

  it('Skripte, Stile und eingebettete Bilddaten fallen weg', () => {
    const md = htmlToMarkdown(
      '<style>p{}</style><p>Text<script>x()</script> <img src="data:image/png;base64,AAAA" alt="Logo"></p>'
    );
    expect(md).toBe('Text Logo');
  });
});

describe('hasStructure', () => {
  it('nackter Text in Hüllen ist keine Formatierung (Kopie aus einem Editor)', () => {
    expect(
      hasStructure('<div style="font-family:monospace"><div><span>## Titel</span></div></div>')
    ).toBe(false);
  });
  it('erkennt Tabellen, Hervorhebung und Word-Listen', () => {
    expect(hasStructure('<table><tr><td>a</td></tr></table>')).toBe(true);
    expect(hasStructure('<p><span style="font-weight:bold">a</span></p>')).toBe(true);
    expect(hasStructure("<p style='mso-list:l0 level1'>a</p>")).toBe(true);
  });
});

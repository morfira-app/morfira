// @vitest-environment node
import { describe, it, expect } from 'vitest';

import {
  applyChanges,
  insertBlock,
  startWikilink,
  TABLE_BLOCK,
  toggleInline,
  toggleLineFormat,
  touchedLines,
  type FormatInput,
  type FormatResult,
} from '../format-commands.js';

/**
 * Formatting bar (Knowledge extension M12). What is checked is the text afterward, not CodeMirror:
 * the bar is only as good as its toggling — a second click on "Fett" (bold) must remove the bold
 * again, a list must not put a second list in front of it.
 */
const sel = (doc: string, from: number, to = from): FormatInput => ({ doc, from, to });
const text = (input: FormatInput, result: FormatResult) => applyChanges(input.doc, result.changes);
/** Text with `|` as selection bounds: `a|b|c` selects `b`, `a|c` only sets the cursor. */
const marked = (s: string): FormatInput => {
  const from = s.indexOf('|');
  const rest = s.slice(0, from) + s.slice(from + 1);
  const second = rest.indexOf('|');
  const to = second === -1 ? from : second;
  return sel(second === -1 ? rest : rest.slice(0, second) + rest.slice(second + 1), from, to);
};

describe('toggleInline', () => {
  it('fasst die Auswahl ein und behält sie markiert', () => {
    const input = marked('ein |wichtiges| Wort');
    const result = toggleInline(input, '**');
    expect(text(input, result)).toBe('ein **wichtiges** Wort');
    const { anchor, head } = result.selection!;
    expect(text(input, result).slice(anchor, head)).toBe('wichtiges');
  });

  it('nimmt die Markierung beim zweiten Klick wieder weg', () => {
    const input = marked('ein **|wichtiges|** Wort');
    expect(text(input, toggleInline(input, '**'))).toBe('ein wichtiges Wort');
  });

  it('setzt ohne Auswahl beide Markierungen und den Cursor dazwischen', () => {
    const input = marked('Text |');
    const result = toggleInline(input, '**');
    expect(text(input, result)).toBe('Text ****');
    expect(result.selection).toEqual({ anchor: 7, head: 7 });
  });

  it('hält ein Sternchen von Fett nicht für Kursiv', () => {
    const input = marked('**|fett|**');
    expect(text(input, toggleInline(input, '*'))).toBe('***fett***');
  });
});

describe('toggleLineFormat', () => {
  it('macht eine Zeile zur Überschrift und wieder zurück', () => {
    const input = marked('Urlaub|');
    const once = text(input, toggleLineFormat(input, 'h2'));
    expect(once).toBe('## Urlaub');
    expect(text(sel(once, 3), toggleLineFormat(sel(once, 3), 'h2'))).toBe('Urlaub');
  });

  it('ersetzt eine andere Überschriftsebene statt sie zu stapeln', () => {
    const input = marked('# Urlaub|');
    expect(text(input, toggleLineFormat(input, 'h3'))).toBe('### Urlaub');
  });

  it('nummeriert mehrere Zeilen und lässt Leerzeilen leer', () => {
    const doc = 'eins\n\nzwei\ndrei';
    const input = sel(doc, 0, doc.length);
    expect(text(input, toggleLineFormat(input, 'ordered'))).toBe('1. eins\n\n2. zwei\n3. drei');
  });

  it('wechselt die Listenart, statt eine zweite davorzusetzen', () => {
    const doc = '- eins\n- zwei';
    const input = sel(doc, 0, doc.length);
    expect(text(input, toggleLineFormat(input, 'task'))).toBe('- [ ] eins\n- [ ] zwei');
  });

  it('nimmt eine Liste nur weg, wenn alle Zeilen sie tragen', () => {
    const doc = '- eins\nzwei';
    const input = sel(doc, 0, doc.length);
    expect(text(input, toggleLineFormat(input, 'bullet'))).toBe('- eins\n- zwei');
    const all = '- eins\n- zwei';
    expect(text(sel(all, 0, all.length), toggleLineFormat(sel(all, 0, all.length), 'bullet'))).toBe(
      'eins\nzwei'
    );
  });

  it('behält die Einrückung einer Unterliste', () => {
    const input = marked('  Punkt|');
    expect(text(input, toggleLineFormat(input, 'bullet'))).toBe('  - Punkt');
  });
});

describe('touchedLines', () => {
  it('zählt die Zeile nicht mit, an deren Anfang die Auswahl endet', () => {
    const doc = 'a\nb\nc';
    expect(touchedLines(doc, 0, 2).map((l) => l.text)).toEqual(['a']);
    expect(touchedLines(doc, 0, 3).map((l) => l.text)).toEqual(['a', 'b']);
  });
});

describe('insertBlock und startWikilink', () => {
  it('setzt die Tabelle als eigenen Absatz hinter die Zeile', () => {
    const input = marked('Kosten|: siehe unten');
    const result = insertBlock(input, TABLE_BLOCK);
    expect(text(input, result)).toBe(`Kosten: siehe unten\n\n${TABLE_BLOCK}\n`);
  });

  it('fasst die Auswahl als Verweis ein oder beginnt einen leeren', () => {
    const input = marked('siehe |Handbuch|');
    expect(text(input, startWikilink(input))).toBe('siehe [[Handbuch]]');
    const leer = marked('siehe |');
    expect(text(leer, startWikilink(leer))).toBe('siehe [[');
  });
});

/** Extension of the bar with the notebook editor (ADR 0520). */
describe('Überschrift-Ebenen, Link, Aufgaben (ADR 0520)', () => {
  it('Ebene 1 bis 4 ersetzen einander; „Text“ entfernt die Überschrift, die Liste bleibt', async () => {
    const { clearHeading, kindOf } = await import('../format-commands.js');
    const input = sel('## Urlaub', 3);
    expect(text(input, toggleLineFormat(input, 'h1'))).toBe('# Urlaub');
    expect(text(input, toggleLineFormat(input, 'h4'))).toBe('#### Urlaub');
    expect(text(input, clearHeading(input))).toBe('Urlaub');
    const liste = sel('- Punkt', 3);
    expect(text(liste, clearHeading(liste))).toBe('- Punkt');
    expect(kindOf('###### tief')).toBe('heading');
  });

  it('Durchgestrichen schaltet um wie Fett', () => {
    const input = marked('a |b| c');
    const once = text(input, toggleInline(input, '~~'));
    expect(once).toBe('a ~~b~~ c');
  });

  it('Link: markierter Text wird der Linktext, eine markierte Adresse das Ziel', async () => {
    const { insertLink } = await import('../format-commands.js');
    const input = marked('Siehe |Angebot| hier');
    const r = insertLink(input);
    expect(text(input, r)).toBe('Siehe [Angebot](https://) hier');
    expect(r.selection).toEqual({ anchor: 16, head: 24 });
    const adresse = marked('|https://example.org|');
    expect(text(adresse, insertLink(adresse))).toBe('[](https://example.org)');
    expect(text(input, insertLink(input, 'https://x.de'))).toBe('Siehe [Angebot](https://x.de) hier');
  });

  it('Strg+Enter hakt ab und wieder auf; eine gewöhnliche Zeile wird zur Aufgabe', async () => {
    const { toggleTaskDone } = await import('../format-commands.js');
    const offen = sel('- [ ] Gerüst\n- [x] Latten', 0, 22);
    expect(text(offen, toggleTaskDone(offen))).toBe('- [x] Gerüst\n- [x] Latten');
    const fertig = sel('- [x] Gerüst', 3);
    expect(text(fertig, toggleTaskDone(fertig))).toBe('- [ ] Gerüst');
    const zeile = sel('Gerüst', 2);
    expect(text(zeile, toggleTaskDone(zeile))).toBe('- [ ] Gerüst');
  });

  it('das Datum steht in der Schreibweise, die Core als Datum liest', async () => {
    const { isoDate } = await import('../format-commands.js');
    expect(isoDate(new Date(2026, 10, 5))).toBe('2026-11-05');
  });
});

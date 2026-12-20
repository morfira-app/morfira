// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { EditorState } from '@codemirror/state';
import { ensureSyntaxTree } from '@codemirror/language';
import { markdown, markdownLanguage } from '@codemirror/lang-markdown';
import { liveDecorations, type Deko } from '../live-preview.js';

/**
 * Live preview (ADR 0381): outside the cursor line the characters disappear, in it they stay —
 * and the text itself never changes (they are only decorations).
 */

function zustand(doc: string, cursor = doc.length) {
  const state = EditorState.create({
    doc,
    selection: { anchor: cursor },
    extensions: [markdown({ base: markdownLanguage })],
  });
  ensureSyntaxTree(state, state.doc.length, 5000);
  // The tree of the state comes from creation (20 ms budget) and is incomplete under load —
  // `ensureSyntaxTree` does parse to the end, but only a transaction adopts the result.
  return state.update({}).state;
}

function deko(doc: string, cursor?: number, opts = {}) {
  const s = zustand(doc, cursor);
  const d = liveDecorations(s, [{ from: 0, to: s.doc.length }], opts);
  const text = (x: { from: number; to: number }) => s.doc.sliceString(x.from, x.to);
  return {
    versteckt: d.filter((x): x is Extract<Deko, { kind: 'hide' }> => x.kind === 'hide').map(text),
    markiert: d
      .filter((x): x is Extract<Deko, { kind: 'mark' }> => x.kind === 'mark')
      .map((x) => `${x.cls}:${text(x)}${x.title ? `→${x.title}` : ''}`),
    zeilen: d
      .filter((x): x is Extract<Deko, { kind: 'line' }> => x.kind === 'line')
      .map((x) => x.cls),
    widgets: d.filter((x) => x.kind === 'bullet' || x.kind === 'task'),
  };
}

describe('Überschriften und Hervorhebung', () => {
  it('blendet # und ** außerhalb der Cursor-Zeile aus, markiert Fett', () => {
    const r = deko(
      '# Dach\n\nDas ist **wichtig**.\n\nEnde',
      0 + '# Dach\n\nDas ist **wichtig**.\n\n'.length
    );
    expect(r.zeilen).toContain('cm-lp-h1');
    expect(r.versteckt).toEqual(expect.arrayContaining(['# ', '**', '**']));
    expect(r.markiert).toContain('cm-lp-strong:**wichtig**');
  });

  it('in der Cursor-Zeile bleiben die Zeichen stehen', () => {
    const doc = 'Das ist **wichtig**.';
    const r = deko(doc, 3);
    expect(r.versteckt).toEqual([]);
    expect(r.markiert).toContain('cm-lp-strong:**wichtig**');
  });
});

describe('Listen und Aufgaben', () => {
  it('Spiegelstrich wird Punkt, Aufgabe wird Häkchen mit Zustand', () => {
    const doc = '- Ziegel\n- [x] Gerüst bestellt\n- [ ] Termin\n\nx';
    const r = deko(doc);
    const kinds = r.widgets.map((w) => (w.kind === 'task' ? `task:${w.checked}` : w.kind));
    expect(kinds).toEqual(['bullet', 'task:true', 'task:false']);
  });
});

describe('Verweise', () => {
  it('[[Titel]] zeigt den Titel als Link mit Ziel, [[Titel|Alias]] den Alias', () => {
    const r = deko('Siehe [[Dach Meier]] und [[Angebot 7|das Angebot]].\n\nx');
    expect(r.markiert).toEqual(
      expect.arrayContaining([
        'cm-lp-wikilink:Dach Meier→Dach Meier',
        'cm-lp-wikilink:das Angebot→Angebot 7',
      ])
    );
    expect(r.versteckt).toEqual(expect.arrayContaining(['[[', ']]', '[[Angebot 7|']));
  });

  it('in der Cursor-Zeile ohne Sprungziel — ein Klick setzt dort den Cursor', () => {
    const r = deko('Siehe [[Dach Meier]].', 2);
    expect(r.markiert).toEqual(['cm-lp-wikilink:[[Dach Meier]]']);
    expect(r.versteckt).toEqual([]);
  });

  it('Markdown-Link: Text bleibt, Klammern und Adresse verschwinden', () => {
    const r = deko('[Doku](https://example.org) hier\n\nx');
    expect(r.versteckt).toEqual(['[', ']', '(', 'https://example.org', ')']);
    expect(r.markiert).toContain('cm-lp-link:[Doku](https://example.org)');
  });
});

describe('Titel, Kopf und Code', () => {
  it('eine erste Überschrift, die nur den Titel wiederholt, wird eingeklappt', () => {
    const r = deko('# Dach Meier\n\nText\n\nx', undefined, { titleHeading: 'Dach Meier' });
    expect(r.versteckt).toContain('# Dach Meier');
    expect(r.zeilen).toContain('cm-lp-collapsed');
    const anders = deko('# Etwas anderes\n\nx', undefined, { titleHeading: 'Dach Meier' });
    expect(anders.zeilen).not.toContain('cm-lp-collapsed');
  });

  it('der YAML-Kopf bleibt sichtbar und gedämpft, sein --- ist keine Linie', () => {
    const r = deko('---\nstatus: offen\n---\n# Dach\n\nx');
    expect(r.zeilen.filter((c) => c === 'cm-lp-meta')).toHaveLength(3);
    expect(r.zeilen).not.toContain('cm-lp-hr');
  });

  it('im Codeblock wird nichts gedeutet', () => {
    const r = deko('```\n**nicht fett** [[kein Verweis]]\n```\n\nx');
    expect(r.markiert.filter((m) => m.startsWith('cm-lp-strong'))).toEqual([]);
    expect(r.zeilen).toContain('cm-lp-codeblock');
  });
});

/**
 * Extension with the notebook editor (ADR 0520): list levels, callout boxes, code headers, tags,
 * missing links, reading view, task details and link suggestions.
 */
function alles(doc: string, cursor?: number, opts = {}) {
  const s = zustand(doc, cursor);
  const d = liveDecorations(s, [{ from: 0, to: s.doc.length }], opts);
  const text = (x: { from: number; to: number }) => s.doc.sliceString(x.from, x.to);
  return { d, text, r: deko(doc, cursor, opts) };
}

describe('Listen (ADR 0520)', () => {
  it('Ebene aus der Schachtelung, die Einrückung ist ausgeblendet', () => {
    const { r } = alles('- eins\n  - zwei\n    - drei\n\nx');
    expect(r.zeilen).toEqual(expect.arrayContaining(['cm-lp-li-1', 'cm-lp-li-2', 'cm-lp-li-3']));
    expect(r.versteckt).toEqual(expect.arrayContaining(['  ', '    ']));
  });

  it('nummerierte Listen zählen durch, gleich was im Text steht — der Text bleibt', () => {
    const { d } = alles('1. eins\n1. zwei\n7. drei\n\nx');
    const nummern = d.filter((x) => x.kind === 'ordinal').map((x) => (x.kind === 'ordinal' ? x.text : ''));
    expect(nummern).toEqual(['2.', '3.']);
  });

  it('eine Liste, die bei 5 beginnt, zählt ab 5', () => {
    const { d } = alles('5. fünf\n5. sechs\n\nx');
    expect(d.filter((x) => x.kind === 'ordinal').map((x) => (x.kind === 'ordinal' ? x.text : ''))).toEqual(['6.']);
  });

  it('eine erledigte Aufgabe ist durchgestrichen; Fälligkeit und Person sind Marken', () => {
    const { r } = alles('- [x] fertig\n- [ ] Gerüst 📅 2020-01-01 @anna\n\nx');
    expect(r.markiert).toEqual(
      expect.arrayContaining([
        'cm-lp-done: fertig',
        'cm-lp-due cm-lp-due-overdue:📅 2020-01-01',
        'cm-lp-person:@anna',
      ])
    );
  });
});

describe('Hinweiskästen und Code (ADR 0520)', () => {
  it('> [!warning] wird ein Kasten mit Tonart; der Titel bleibt Text', () => {
    const { d, r } = alles('> [!warning] Vorsicht\n> Text\n\nx');
    expect(r.zeilen).toEqual(expect.arrayContaining(['cm-lp-callout', 'cm-lp-callout-warning', 'cm-lp-callout-head']));
    expect(r.zeilen).not.toContain('cm-lp-quote');
    const kopf = d.find((x) => x.kind === 'callout');
    expect(kopf && kopf.kind === 'callout' ? [kopf.tone, kopf.label] : null).toEqual(['warning', '']);
  });

  it('ohne eigenen Titel steht der Name der Tonart da; deutsche Kennworte gelten', () => {
    const { d } = alles('> [!hinweis]\n> Text\n\nx', undefined, { labels: { callout: { info: 'Hinweis' } } });
    const kopf = d.find((x) => x.kind === 'callout');
    expect(kopf && kopf.kind === 'callout' ? [kopf.tone, kopf.label] : null).toEqual(['info', 'Hinweis']);
  });

  it('ein gewöhnliches Zitat bleibt ein Zitat', () => {
    expect(alles('> nur zitiert\n\nx').r.zeilen).toContain('cm-lp-quote');
  });

  it('der Zaun eines Codeblocks wird Kopf mit Sprache; der schließende Zaun verschwindet', () => {
    const { d, r } = alles('```sql\nSELECT 1\n```\n\nx');
    const kopf = d.find((x) => x.kind === 'codehead');
    expect(kopf && kopf.kind === 'codehead' ? kopf.lang : null).toBe('sql');
    expect(r.zeilen).toEqual(expect.arrayContaining(['cm-lp-codehead', 'cm-lp-codeend', 'cm-lp-codeend-closed']));
    expect(r.versteckt).toContain('```');
  });
});

describe('Verweise, Links, Schlagworte (ADR 0520)', () => {
  it('ein Verweis ins Leere ist gestrichelt, der Abschnitt reist mit', () => {
    const { d } = alles('[[Fehlt]] und [[Dach Meier#Material]] und [[#Termine]]\n\nx', undefined, {
      linkExists: (t: string) => t === 'Dach Meier',
    });
    const marken = d.filter((x) => x.kind === 'mark' && x.cls.includes('cm-lp-wikilink'));
    expect(marken.map((m) => (m.kind === 'mark' ? [m.cls, m.title, m.section ?? ''] : []))).toEqual([
      ['cm-lp-wikilink cm-lp-wikilink-missing', 'Fehlt', ''],
      ['cm-lp-wikilink', 'Dach Meier', 'Material'],
      ['cm-lp-wikilink', '', 'Termine'],
    ]);
  });

  it('eine Einbettung ist kein Verweis', () => {
    const { r } = alles('Text ![[plan.png]] dahinter\n\nx');
    expect(r.markiert).toContain('cm-lp-embed:![[plan.png]]');
    expect(r.markiert.some((m) => m.startsWith('cm-lp-wikilink'))).toBe(false);
  });

  it('gewöhnliche Links tragen ihre Adresse — nur sichere', () => {
    const { d } = alles('[Doku](https://example.org) und [böse](javascript:alert(1))\n\nx');
    const links = d.filter((x) => x.kind === 'mark' && x.cls === 'cm-lp-link');
    expect(links.map((l) => (l.kind === 'mark' ? (l.href ?? null) : null))).toEqual(['https://example.org', null]);
  });

  it('#schlagwort wird eine Marke — nicht in Code, nicht als Farbwert, nicht in der Adresse', () => {
    const { r } = alles('Ein #dach und `#code` und #fff und https://x.de/#anker\n\nx');
    expect(r.markiert.filter((m) => m.startsWith('cm-lp-tag'))).toEqual(['cm-lp-tag:#dach']);
  });

  it('der Rückstrich einer Maskierung verschwindet außerhalb der Cursor-Zeile', () => {
    expect(alles('2 \\* 3\n\nx').r.versteckt).toContain('\\');
  });

  it('unverlinkte Erwähnungen werden vorgeschlagen — nicht in der Lesesicht', () => {
    const titel = ['Kundenstamm', 'Dach Meier'];
    const opts = { mentionTitles: () => titel };
    expect(alles('Der Kundenstamm und [[Dach Meier]].\n\nx', undefined, opts).r.markiert).toContain('cm-lp-mention:Kundenstamm');
    expect(
      alles('Der Kundenstamm.\n\nx', undefined, { ...opts, reading: true }).r.markiert.some((m) => m.startsWith('cm-lp-mention'))
    ).toBe(false);
  });
});

describe('Lesesicht (ADR 0520)', () => {
  it('auch die Zeile mit dem Cursor zeigt ihre Zeichen nicht', () => {
    const doc = 'Das ist **wichtig**.';
    expect(deko(doc, 3).versteckt).toEqual([]);
    expect(deko(doc, 3, { reading: true }).versteckt).toEqual(['**', '**']);
  });
});

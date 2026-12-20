import { describe, it, expect } from 'vitest';

import { CompletionContext } from '@codemirror/autocomplete';
import { EditorState, EditorView } from '@uiw/react-codemirror';

import {
  findWikilinkContext,
  headingLineIndex,
  markdownHeadings,
  matchTitles,
  splitHeadingTarget,
  wikilinkCompletion,
  wikilinkInsertion,
} from '../wikilink-complete.js';

/**
 * `[[` completion. What is tested is the decomposition, not CodeMirror:
 * it decides whether anything is suggested at all — and a misjudgment here means suggestions
 * in the middle of running text, or none at all.
 */
describe('findWikilinkContext', () => {
  const at = (text: string) => findWikilinkContext(text, text.length);

  it('erkennt einen offenen Verweis und das getippte Präfix', () => {
    const found = at('Siehe [[Proj');
    expect(found).not.toBeNull();
    expect(found?.typed).toBe('Proj');
    expect(found?.from).toBe('Siehe [['.length);
  });

  it('erkennt den leeren Verweis direkt nach den Klammern', () => {
    expect(at('Text [[')?.typed).toBe('');
  });

  it('schweigt im normalen Fließtext', () => {
    expect(at('Ganz normaler Text')).toBeNull();
    expect(at('Eine [einzelne] Klammer')).toBeNull();
  });

  it('schweigt bei einem bereits geschlossenen Verweis', () => {
    expect(at('Siehe [[Projekt]] und weiter')).toBeNull();
  });

  it('schweigt hinter dem Alias-Trenner', () => {
    // After `|` comes the display text — there are no title suggestions for it.
    expect(at('Siehe [[Projekt|anders')).toBeNull();
  });

  it('schweigt über Zeilengrenzen hinweg', () => {
    expect(at('[[offen\nnaechste Zeile')).toBeNull();
  });

  it('nimmt den letzten offenen Verweis der Zeile', () => {
    const found = at('[[Erster]] und [[Zwei');
    expect(found?.typed).toBe('Zwei');
  });
});

describe('matchTitles', () => {
  const titles = ['Projektplan', 'Protokoll', 'Urlaub', 'projektbudget'];

  it('filtert nach Teilstring, unabhängig von Groß-/Kleinschreibung', () => {
    expect(matchTitles(titles, 'projekt')).toEqual(['Projektplan', 'projektbudget']);
    expect(matchTitles(titles, 'PROT')).toEqual(['Protokoll']);
  });

  it('liefert ohne Eingabe alles in ursprünglicher Reihenfolge', () => {
    expect(matchTitles(titles, '')).toEqual(titles);
  });

  it('entfernt Dubletten und leere Titel', () => {
    expect(matchTitles(['A', 'a', '  ', 'B'], '')).toEqual(['A', 'B']);
  });

  it('begrenzt die Trefferzahl', () => {
    const many = Array.from({ length: 50 }, (_, i) => `Notiz ${i}`);
    expect(matchTitles(many, 'Notiz', 5)).toHaveLength(5);
  });
});

describe('wikilinkInsertion — keine doppelten Klammern', () => {
  it('übernimmt die von der Klammer-Ergänzung gesetzten `]]`', () => {
    expect(wikilinkInsertion('Geschaeftsidee', ']] und')).toEqual({
      insert: 'Geschaeftsidee]]',
      consume: 2,
    });
  });

  it('schließt selbst, wenn noch nichts dahinter steht', () => {
    expect(wikilinkInsertion('A', ' Text')).toEqual({ insert: 'A]]', consume: 0 });
    expect(wikilinkInsertion('A', '')).toEqual({ insert: 'A]]', consume: 0 });
  });

  it('nimmt auch eine einzelne schließende Klammer mit', () => {
    expect(wikilinkInsertion('A', '] x')).toEqual({ insert: 'A]]', consume: 1 });
  });
});

/**
 * On the real editor state: the visual check of 2026-10-04 found `[[Geschaeftsidee]] und die
 * Aufgabenliste.]]` — the pure function alone would not have shown that, what matters is what the
 * completion writes into the text and where the cursor stands afterward.
 */
describe('wikilinkCompletion am Editor', () => {
  function vervollstaendige(doc: string, cursor: number) {
    const parent = document.createElement('div');
    const view = new EditorView({
      state: EditorState.create({ doc, selection: { anchor: cursor } }),
      parent,
    });
    const source = wikilinkCompletion(() => ['Geschaeftsidee', 'Marketing']);
    const result = source(new CompletionContext(view.state, cursor, true));
    expect(result).not.toBeNull();
    const option = result!.options[0]!;
    const apply = option.apply as (v: EditorView, c: unknown, from: number, to: number) => void;
    apply(view, option, result!.from, cursor);
    const out = { text: view.state.doc.toString(), cursor: view.state.selection.main.head };
    view.destroy();
    return out;
  }

  it('ergibt genau einen Verweis, wenn `]]` schon dahinter stehen', () => {
    const doc = 'Siehe [[Ges]]';
    const { text, cursor } = vervollstaendige(doc, 'Siehe [[Ges'.length);
    expect(text).toBe('Siehe [[Geschaeftsidee]]');
    expect(cursor).toBe(text.length);
  });

  it('schließt den Verweis, wenn nichts dahinter steht', () => {
    const doc = 'Siehe [[Ges und mehr';
    const { text } = vervollstaendige(doc, 'Siehe [[Ges'.length);
    expect(text).toBe('Siehe [[Geschaeftsidee]] und mehr');
  });
});

describe('Abschnittsverweise (Wissen-Ausbau M12)', () => {
  it('zerlegt `[[Titel#Abs` in Ziel und Präfix', () => {
    expect(splitHeadingTarget('Handbuch#Url')).toEqual({ title: 'Handbuch', heading: 'Url' });
    expect(splitHeadingTarget('#')).toEqual({ title: '', heading: '' });
    expect(splitHeadingTarget('Handbuch')).toBeNull();
  });

  it('liest Überschriften wie Core: ohne Codeblöcke, leere Abschnitte zählen', () => {
    const text = '# Personal\n## Leer\n## Urlaub\nText\n```\n# kein\n```\n### Tief ###';
    expect(markdownHeadings(text)).toEqual(['Personal', 'Leer', 'Urlaub', 'Tief']);
  });

  const complete = (doc: string, headings?: (t: string) => readonly string[]) => {
    const state = EditorState.create({ doc });
    const ctx = new CompletionContext(state, doc.length, true);
    return wikilinkCompletion(() => ['Handbuch'], headings)(ctx);
  };

  it('schlägt hinter dem `#` die Überschriften der Ziel-Notiz vor', () => {
    const result = complete('Siehe [[Handbuch#Url', (t) =>
      t === 'Handbuch' ? ['Personal', 'Urlaub'] : []
    );
    expect(result?.options.map((o) => o.label)).toEqual(['Urlaub']);
    expect(result?.from).toBe('Siehe [[Handbuch#'.length);
  });

  it('schweigt hinter dem `#`, wenn niemand Überschriften liefert', () => {
    expect(complete('Siehe [[Handbuch#')).toBeNull();
  });

  it('setzt den Abschnitt ein und schließt den Verweis', () => {
    const doc = 'Siehe [[Handbuch#Url';
    const view = new EditorView({ state: EditorState.create({ doc }) });
    const result = complete(doc, () => ['Urlaub']);
    const option = result!.options[0]!;
    (option.apply as (v: EditorView, c: unknown, f: number, t: number) => void)(
      view,
      option,
      result!.from,
      doc.length
    );
    expect(view.state.doc.toString()).toBe('Siehe [[Handbuch#Urlaub]]');
    view.destroy();
  });
});

describe('headingLineIndex — Sprung an den Abschnitt (Wissen-Ausbau M2)', () => {
  const text = '# Handbuch\n\nText\n\n## Urlaub\n\n```\n## Urlaub\n```\n\n### Krankmeldung ##\n';

  it('findet die Überschrift, ohne auf Groß- und Kleinschreibung zu achten', () => {
    expect(headingLineIndex(text, 'Urlaub')).toBe(4);
    expect(headingLineIndex(text, 'urlaub')).toBe(4);
    expect(headingLineIndex(text, 'Krankmeldung')).toBe(10);
  });

  it('nimmt von einem Pfad, wie Core die Fundstelle nennt, die letzte Überschrift', () => {
    expect(headingLineIndex(text, 'Handbuch › Urlaub')).toBe(4);
  });

  it('übergeht Codeblöcke und meldet Unbekanntes als null', () => {
    expect(headingLineIndex('```\n## Urlaub\n```\n', 'Urlaub')).toBeNull();
    expect(headingLineIndex(text, 'Gibt es nicht')).toBeNull();
    expect(headingLineIndex(text, '')).toBeNull();
  });
});

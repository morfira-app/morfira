// ADR 0527: collapse callout boxes like in Obsidian — `-` closed, `+` open and foldable, without a
// character fixed. Filed mails (Core ADR-090) carry their history as `> [!quote]- Frühere Nachrichten`
// (earlier messages); before, it stood open.
import { describe, expect, it } from 'vitest';
import { Compartment, EditorState } from '@codemirror/state';
import { EditorView } from '@uiw/react-codemirror';
import { foldable, foldedRanges, unfoldAll } from '@codemirror/language';
import { calloutFolding, calloutRange } from '../callout-fold.js';

const TEXT = [
  'Antwort oben.', // 1
  '',
  '> [!quote]- Frühere Nachrichten', // 3
  '> Von: Anna',
  '> Alter Text',
  '',
  '> [!info]+ Offen, aber faltbar', // 7
  '> Inhalt',
  '',
  '> [!note] Fester Kasten', // 10
  '> Inhalt',
].join('\n');

const zeile = (s: EditorState, n: number) => s.doc.line(n).from;
const gefaltet = (s: EditorState) => {
  const out: string[] = [];
  foldedRanges(s).between(0, s.doc.length, (from, to) => {
    out.push(s.sliceDoc(from, to).trim());
  });
  return out;
};
const takt = () => new Promise((r) => setTimeout(r, 0));

function editor(doc: string) {
  const parent = document.createElement('div');
  document.body.appendChild(parent);
  return new EditorView({
    state: EditorState.create({ doc, extensions: [calloutFolding()] }),
    parent,
  });
}

describe('Hinweiskästen zuklappen (ADR 0527)', () => {
  it('erkennt den faltbaren Teil — Kopf bleibt stehen, nur mit + oder -', () => {
    const s = EditorState.create({ doc: TEXT });
    const zu = calloutRange(s, zeile(s, 3))!;
    expect(zu.collapsed).toBe(true);
    expect(s.sliceDoc(zu.from, zu.to)).toBe('\n> Von: Anna\n> Alter Text');
    expect(calloutRange(s, zeile(s, 7))!.collapsed).toBe(false);
    expect(calloutRange(s, zeile(s, 10))).toBeNull();
    expect(calloutRange(s, zeile(s, 1))).toBeNull();
    // A box without content has nothing to fold.
    expect(calloutRange(EditorState.create({ doc: '> [!quote]- Leer' }), 0)).toBeNull();
  });

  it('beim Öffnen steht der „-“-Kasten zugeklappt da, die anderen offen; + ist faltbar', async () => {
    const view = editor(TEXT);
    await takt();
    expect(gefaltet(view.state)).toEqual(['> Von: Anna\n> Alter Text']);
    expect(foldable(view.state, zeile(view.state, 7), view.state.doc.line(7).to)).not.toBeNull();
    view.destroy();
  });

  it('aufgeklappt bleibt aufgeklappt beim Tippen — eine neu geladene Seite klappt wieder zu', async () => {
    const view = editor(TEXT);
    await takt();
    unfoldAll(view);
    view.dispatch({ changes: { from: 0, insert: 'x' } });
    await takt();
    expect(gefaltet(view.state)).toEqual([]);
    view.dispatch({ changes: { from: 0, to: view.state.doc.length, insert: TEXT } });
    await takt();
    expect(gefaltet(view.state)).toEqual(['> Von: Anna\n> Alter Text']);
    view.destroy();
  });

  it('neu gebaute Erweiterungen klappen nicht wieder zu (Rundgang zu ADR 0527)', async () => {
    // The editor rebuilds its extensions on text changes; a freshly created plugin then ran again
    // and collapsed the box that had just been opened — in the browser after every character.
    const fach = new Compartment();
    const parent = document.createElement('div');
    document.body.appendChild(parent);
    const view = new EditorView({
      state: EditorState.create({ doc: TEXT, extensions: [fach.of(calloutFolding())] }),
      parent,
    });
    await takt();
    unfoldAll(view);
    view.dispatch({
      changes: { from: 1, insert: '!' },
      effects: fach.reconfigure(calloutFolding()),
    });
    await takt();
    expect(gefaltet(view.state)).toEqual([]);
    view.destroy();
  });
});

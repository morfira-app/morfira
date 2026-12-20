import type { EditorState, Extension } from '@codemirror/state';
import { codeFolding, foldEffect, foldService, foldedRanges } from '@codemirror/language';
import { ViewPlugin, type EditorView, type ViewUpdate } from '@uiw/react-codemirror';

/**
 * Collapse callout boxes like in Obsidian (ADR 0527): `> [!type]-` stands collapsed, `> [!type]+`
 * can be collapsed and stands open, without a character the box stays as it is. Filed mails carry
 * their history that way (Core ADR-090) — before, the editor read the `-` and showed it open anyway.
 */

const KOPF = /^\s*>\s*\[![\p{L}-]+\]([+-])/u;
const FORTSETZUNG = /^\s*>/;

/** The foldable part of a box whose header is on this line — the header stays visible. */
export function calloutRange(
  state: EditorState,
  lineStart: number
): { from: number; to: number; collapsed: boolean } | null {
  const kopf = state.doc.lineAt(lineStart);
  const m = KOPF.exec(kopf.text);
  if (!m) return null;
  let letzte = kopf.number;
  while (letzte < state.doc.lines && FORTSETZUNG.test(state.doc.line(letzte + 1).text)) letzte++;
  if (letzte === kopf.number) return null;
  return { from: kopf.to, to: state.doc.line(letzte).to, collapsed: m[1] === '-' };
}

/** Collapse all `-` boxes that are still open. */
function zuklappen(view: EditorView): void {
  if (!view.dom.isConnected) return;
  const { state } = view;
  const schon = foldedRanges(state);
  const effekte = [];
  for (let n = 1; n <= state.doc.lines; n++) {
    const r = calloutRange(state, state.doc.line(n).from);
    if (!r?.collapsed) continue;
    let gefaltet = false;
    schon.between(r.from, r.to, (from, to) => {
      if (from === r.from && to === r.to) gefaltet = true;
    });
    if (!gefaltet) effekte.push(foldEffect.of({ from: r.from, to: r.to }));
  }
  if (effekte.length > 0) view.dispatch({ effects: effekte });
}

/** Was the whole text replaced (another page loaded)? Typing never replaces everything. */
function ganzNeu(u: ViewUpdate): boolean {
  if (!u.docChanged) return false;
  if (u.startState.doc.length === 0) return true;
  let ganz = false;
  u.changes.iterChangedRanges((fromA, toA) => {
    if (fromA === 0 && toA === u.startState.doc.length) ganz = true;
  });
  return ganz;
}

const dienst = foldService.of((state, lineStart) => {
  const r = calloutRange(state, lineStart);
  return r ? { from: r.from, to: r.to } : null;
});

const anfangszustand = ViewPlugin.fromClass(
  class {
    constructor(view: EditorView) {
      // Not in the construction itself: a `dispatch` during construction throws.
      queueMicrotask(() => zuklappen(view));
    }
    update(u: ViewUpdate) {
      if (ganzNeu(u)) queueMicrotask(() => zuklappen(u.view));
    }
  }
);

/**
 * Fold service for boxes including the initial state: on opening and when another page is loaded
 * — not after every keystroke, otherwise a box the person has just opened would collapse again.
 *
 * Service and plugin are created **once** here in the module: the editor rebuilds its extensions
 * on text changes, and a plugin created anew each time would be replaced by CodeMirror — the
 * constructor would run again and collapse after every character (walkthrough for ADR 0527). The
 * same plugin is kept by CodeMirror across a reconfiguration.
 */
export function calloutFolding(): Extension {
  return [codeFolding(), dienst, anfangszustand];
}

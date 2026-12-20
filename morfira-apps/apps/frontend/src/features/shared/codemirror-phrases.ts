import { EditorState, type Extension } from '@codemirror/state';
import type { TFunction } from 'i18next';

/**
 * The texts CodeMirror shows by itself — the search panel (Ctrl+F: “Find”, “match case”,
 * “replace all”), “Go to line”, the fold markers, the completion list — are English phrases that
 * the editor translates through `EditorState.phrases` (Mehrsprachigkeit AP12). The table lists every
 * phrase of the CodeMirror packages in the bundle with its key in the language files; every editor
 * (SQL, JSON, Markdown) adds `codeMirrorPhrases(t)` to its extensions.
 * Guard: `codemirror-phrases.test.ts` (every phrase in the installed packages is in the table, both
 * languages fill it).
 */
export const CODEMIRROR_PHRASES: Readonly<Record<string, string>> = {
  // @codemirror/search
  Find: 'codeEditor.find',
  Replace: 'codeEditor.replaceField',
  next: 'codeEditor.next',
  previous: 'codeEditor.previous',
  all: 'codeEditor.all',
  'match case': 'codeEditor.matchCase',
  regexp: 'codeEditor.regexp',
  'by word': 'codeEditor.byWord',
  replace: 'codeEditor.replace',
  'replace all': 'codeEditor.replaceAll',
  close: 'codeEditor.close',
  'current match': 'codeEditor.currentMatch',
  'replaced $ matches': 'codeEditor.replacedMatches',
  'replaced match on line $': 'codeEditor.replacedMatchOnLine',
  'on line': 'codeEditor.onLine',
  'Go to line': 'codeEditor.goToLine',
  go: 'codeEditor.go',
  // @codemirror/language
  'Folded lines': 'codeEditor.foldedLines',
  'Unfolded lines': 'codeEditor.unfoldedLines',
  to: 'codeEditor.to',
  'folded code': 'codeEditor.foldedCode',
  unfold: 'codeEditor.unfold',
  'Fold line': 'codeEditor.foldLine',
  'Unfold line': 'codeEditor.unfoldLine',
  // @codemirror/view
  'Control character': 'codeEditor.controlCharacter',
  'Selection deleted': 'codeEditor.selectionDeleted',
  // @codemirror/autocomplete
  Completions: 'codeEditor.completions',
  // @codemirror/lint
  Diagnostics: 'codeEditor.diagnostics',
  'No diagnostics': 'codeEditor.noDiagnostics',
};

/** The phrases in the current language, as an editor extension. */
export function codeMirrorPhrases(t: TFunction): Extension {
  return EditorState.phrases.of(
    Object.fromEntries(Object.entries(CODEMIRROR_PHRASES).map(([phrase, key]) => [phrase, t(key)]))
  );
}

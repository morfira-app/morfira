import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';
import { syntaxTree } from '@codemirror/language';
import type { EditorState, Extension } from '@codemirror/state';
import { EditorView, StateField, showTooltip, type Tooltip } from '@uiw/react-codemirror';

import { insertLink, isUrl, kindOf } from './format-commands.js';
import { hasStructure, htmlToMarkdown } from './html-to-markdown.js';
import { serializeTable, tableFromTsv } from './table-model.js';

/**
 * Aids of the Markdown editor (notebook editor, ADR 0520): slash menu, completion for tags,
 * smart paste, the small bar at the selection and the state of the formatting under the cursor.
 * Each writes the same characters one would otherwise type.
 */

// ── What applies under the cursor ────────────────────────────────────────────────────────

/** The formats at the selection — for pressed buttons in the bar (`bold`, `h2`, `bullet` …). */
export function activeFormats(state: EditorState): Set<string> {
  const aktiv = new Set<string>();
  const { from, to } = state.selection.main;
  const line = state.doc.lineAt(from);
  const zeile = kindOf(line.text.replace(/^[ \t]*/, ''));
  if (zeile && zeile !== 'heading') aktiv.add(zeile);
  const namen: Record<string, string> = {
    StrongEmphasis: 'bold',
    Emphasis: 'italic',
    InlineCode: 'code',
    Strikethrough: 'strike',
    Link: 'extlink',
    FencedCode: 'codeblock',
  };
  for (const pos of from === to ? [from] : [from, to]) {
    for (let n = syntaxTree(state).resolveInner(pos, -1); n.parent; n = n.parent) {
      const name = namen[n.name];
      // At the edge of a node it applies only if the selection reaches into it.
      if (name && (from < n.to || n.name === 'FencedCode') && to > n.from - 1) aktiv.add(name);
    }
  }
  return aktiv;
}

/** Whether the position is in code — there nothing is suggested and nothing is reshaped. */
export function inCode(state: EditorState, pos: number): boolean {
  for (let n = syntaxTree(state).resolveInner(pos, -1); n.parent; n = n.parent) {
    if (n.name === 'FencedCode' || n.name === 'CodeBlock' || n.name === 'InlineCode') return true;
  }
  return false;
}

// ── Slash menu ───────────────────────────────────────────────────────────────────────────

export interface SlashItem {
  id: string;
  label: string;
  /** Further search words (`tabelle`, `table`). */
  keywords?: string;
  detail?: string;
  /** Section in the list. */
  section?: string;
  run: (view: EditorView) => void;
}

/** The `/word` to the left of the cursor: start of line or after a space (pure). */
export function findSlash(textBefore: string): { offset: number; query: string } | null {
  const m = /(^|\s)\/([\p{L}\p{N}_-]*)$/u.exec(textBefore);
  if (!m) return null;
  return { offset: textBefore.length - (m[2] ?? '').length - 1, query: (m[2] ?? '').toLowerCase() };
}

/** Entries that match the input — start of the label before hits inside a word (pure). */
export function matchSlash<T extends { label: string; keywords?: string }>(
  items: readonly T[],
  query: string
): T[] {
  if (!query) return [...items];
  const rang = (i: T) => {
    const label = i.label.toLowerCase();
    if (label.startsWith(query)) return 0;
    if (
      (i.keywords ?? '')
        .toLowerCase()
        .split(/\s+/)
        .some((k) => k.startsWith(query))
    )
      return 1;
    return label.includes(query) ? 2 : 3;
  };
  return items.filter((i) => rang(i) < 3).sort((a, b) => rang(a) - rang(b));
}

export function slashCompletion(items: () => readonly SlashItem[]) {
  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const slash = findSlash(context.state.sliceDoc(line.from, context.pos));
    if (!slash || inCode(context.state, context.pos)) return null;
    const from = line.from + slash.offset;
    const options = matchSlash(items(), slash.query).map(
      (item, index): Completion => ({
        label: `/${item.label}`,
        displayLabel: item.label,
        ...(item.detail ? { detail: item.detail } : {}),
        ...(item.section ? { section: item.section } : {}),
        type: 'keyword',
        boost: 99 - index,
        apply: (view, _c, start, to) => {
          // First remove the typed `/word`, then run the command at the same place.
          view.dispatch({ changes: { from: start, to }, selection: { anchor: start } });
          item.run(view);
        },
      })
    );
    if (options.length === 0) return null;
    return { from, options, filter: false };
  };
}

// ── Tags ─────────────────────────────────────────────────────────────────────────────────

/** Suggestions after `#` — the same tags the notebook already knows. */
export function tagCompletion(tags: () => readonly string[]) {
  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const m = /(^|\s)#([\p{L}\p{N}_/-]*)$/u.exec(context.state.sliceDoc(line.from, context.pos));
    if (!m || inCode(context.state, context.pos)) return null;
    const typed = (m[2] ?? '').toLowerCase();
    // `# ` at the start of a line becomes a heading — suggest only from the first letter.
    if (!typed && !context.explicit) return null;
    const treffer = tags()
      .filter((t) => t.toLowerCase().includes(typed))
      .slice(0, 30);
    if (treffer.length === 0) return null;
    return {
      from: context.pos - typed.length,
      options: treffer.map((label) => ({ label, type: 'constant' })),
      filter: false,
    };
  };
}

// ── Smart paste ──────────────────────────────────────────────────────────────────────────

export type PasteResult = { kind: 'insert'; text: string } | { kind: 'link'; url: string } | null;

/**
 * What the clipboard becomes (pure): formatted text → Markdown, Excel cells → table, an address
 * on selected text → link. `null` means: paste as usual.
 */
export function smartPaste(
  clip: { html: string; text: string },
  ctx: { hasSelection: boolean; multiLine: boolean; inCode: boolean }
): PasteResult {
  if (ctx.inCode) return null;
  const text = clip.text;
  if (ctx.hasSelection && !ctx.multiLine && isUrl(text) && !/\s/.test(text.trim())) {
    return { kind: 'link', url: text.trim() };
  }
  if (clip.html && hasStructure(clip.html)) {
    const md = htmlToMarkdown(clip.html);
    // Only adopt it if the translation yields something other than the bare text would anyway.
    if (md && md !== text.trim()) return { kind: 'insert', text: md };
    return null;
  }
  const table = tableFromTsv(text);
  if (table) return { kind: 'insert', text: serializeTable(table) };
  return null;
}

/** A block (table, list, heading) needs a line of its own and spacing from the text before it. */
export function asBlockInsert(doc: string, from: number, to: number, text: string): string {
  if (!/\n|^(#{1,6} |\|)/.test(text)) return text;
  const lineStart = doc.lastIndexOf('\n', from - 1) + 1;
  const before = doc.slice(lineStart, from);
  const lead = before.trim() === '' ? '' : '\n\n';
  const after = doc.slice(to, to + 1);
  const trail = after === '' || after === '\n' ? '' : '\n\n';
  return `${lead}${text}${trail}`;
}

export function smartPasteHandler(): Extension {
  return EditorView.domEventHandlers({
    paste: (event, view) => {
      const data = event.clipboardData;
      if (!data || data.files.length > 0) return false;
      const { from, to } = view.state.selection.main;
      const result = smartPaste(
        { html: data.getData('text/html'), text: data.getData('text/plain') },
        {
          hasSelection: from !== to,
          multiLine: view.state.sliceDoc(from, to).includes('\n'),
          inCode: inCode(view.state, from),
        }
      );
      if (!result) return false;
      event.preventDefault();
      const doc = view.state.doc.toString();
      if (result.kind === 'link') {
        const r = insertLink({ doc, from, to }, result.url);
        view.dispatch({
          changes: r.changes,
          ...(r.selection ? { selection: r.selection } : {}),
          userEvent: 'input.paste',
        });
        return true;
      }
      const insert = asBlockInsert(doc, from, to, result.text);
      view.dispatch({
        changes: { from, to, insert },
        selection: { anchor: from + insert.length },
        scrollIntoView: true,
        userEvent: 'input.paste',
      });
      return true;
    },
  });
}

// ── Bar at the selection ─────────────────────────────────────────────────────────────────

export interface SelectionButton {
  id: string;
  /** Short character in the button (`B`, `I`). */
  glyph: string;
  title: string;
  cls?: string;
}

/**
 * A small bar above selected text — the most common formats, without the trip to the large bar.
 * It appears only once the selection is settled (not while dragging with the mouse).
 */
export function selectionToolbar(
  buttons: readonly SelectionButton[],
  run: (id: string, view: EditorView) => void
): Extension {
  const tooltip = (state: EditorState): Tooltip | null => {
    const sel = state.selection.main;
    if (sel.empty || state.selection.ranges.length > 1 || inCode(state, sel.from)) return null;
    if (state.sliceDoc(sel.from, sel.to).trim() === '') return null;
    return {
      pos: sel.from,
      end: sel.to,
      above: true,
      strictSide: false,
      arrow: false,
      create: (view) => {
        const dom = document.createElement('div');
        dom.className = 'cm-md-bubble';
        dom.setAttribute('role', 'toolbar');
        for (const b of buttons) {
          const knopf = document.createElement('button');
          knopf.type = 'button';
          knopf.textContent = b.glyph;
          knopf.title = b.title;
          knopf.setAttribute('aria-label', b.title);
          if (b.cls) knopf.className = b.cls;
          knopf.addEventListener('mousedown', (e) => {
            e.preventDefault();
            run(b.id, view);
          });
          dom.appendChild(knopf);
        }
        return { dom };
      },
    };
  };
  const feld = StateField.define<Tooltip | null>({
    // Read from the state on creation too: if the editor is set up anew while a selection exists,
    // the bar would otherwise stay away until the next cursor movement.
    create: (state) => tooltip(state),
    update: (wert, tr) => (tr.docChanged || tr.selection ? tooltip(tr.state) : wert),
    provide: (f) => showTooltip.from(f),
  });
  const thema = EditorView.baseTheme({
    '.cm-md-bubble': {
      display: 'flex',
      gap: '1px',
      padding: '2px',
      borderRadius: '6px',
      userSelect: 'none',
    },
    '.cm-md-bubble button': {
      border: '0',
      background: 'transparent',
      color: 'inherit',
      cursor: 'pointer',
      minWidth: '1.9em',
      padding: '0.15em 0.4em',
      borderRadius: '4px',
      font: 'inherit',
      fontSize: '0.85rem',
    },
    '.cm-md-bubble button:hover': { backgroundColor: 'rgba(127,127,127,0.25)' },
    '.cm-md-bubble .cm-md-b': { fontWeight: '700' },
    '.cm-md-bubble .cm-md-i': { fontStyle: 'italic' },
    '.cm-md-bubble .cm-md-s': { textDecoration: 'line-through' },
    '.cm-md-bubble .cm-md-c': { fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace' },
    // While the mouse is dragging, the bar would be in the way.
    '&.cm-md-dragging .cm-md-bubble': { display: 'none' },
  });
  const ziehen = EditorView.domEventHandlers({
    mousedown: (_e, view) => {
      view.dom.classList.add('cm-md-dragging');
      const los = () => {
        view.dom.classList.remove('cm-md-dragging');
        window.removeEventListener('mouseup', los);
      };
      window.addEventListener('mouseup', los);
      return false;
    },
  });
  return [feld, thema, ziehen];
}

import type { EditorState, Extension, Range, Text } from '@codemirror/state';
import {
  Decoration,
  EditorView,
  Prec,
  StateField,
  WidgetType,
  keymap,
  type DecorationSet,
} from '@uiw/react-codemirror';

import { parseFrontmatter } from './frontmatter-model.js';
import { PropertiesWidget, type PropertyLabels } from './properties-widget.js';
import { tableLength } from './table-model.js';
import { TableWidget, type TableLabels } from './table-widget.js';
import { VIEW_FENCE_OPEN, parseViewSpec, setViewValue, type ViewSpec } from './view-block.js';

/**
 * Blocks of the live preview (notebook editor, ADR 0520): tables as a grid, embedded images and
 * attachments, embedded notes and the properties header as a form.
 *
 * Separate from `live-preview.ts` because CodeMirror accepts decorations that replace whole lines
 * only from a **state field**. The text stays character-exact here too: every block is a view of
 * the lines beneath it, and whoever goes into it with the cursor (or chooses Markdown mode) sees
 * them again.
 */

export type Block =
  | { type: 'frontmatter'; from: number; to: number }
  | { type: 'table'; from: number; to: number; text: string }
  /** Live data from an app (`view-block.ts`): the whole code block including fences. */
  | { type: 'view'; from: number; to: number; text: string; spec: ViewSpec }
  | {
      type: 'embed';
      from: number;
      to: number;
      /** File name or note title. */
      target: string;
      section: string;
      width: number | null;
      /** With a file extension an attachment, otherwise an embedded note. */
      file: boolean;
    };

const EMBED_LINE = /^[ \t]{0,3}!\[\[([^\]|#\n]+)(#[^\]|\n]*)?(?:\|([^\]\n]*))?\]\][ \t]*$/;
const FILE_NAME = /\.[a-z0-9]{2,5}$/i;
const IMAGE_NAME = /\.(png|jpe?g|gif|webp|avif|bmp)$/i;

/** The blocks of a text in order (pure). In a code block there are none. */
export function scanBlocks(text: string): Block[] {
  const blocks: Block[] = [];
  const fm = parseFrontmatter(text);
  let start = 0;
  if (fm) {
    const ende = fm.length - (text[fm.length - 1] === '\n' ? 1 : 0);
    blocks.push({ type: 'frontmatter', from: 0, to: ende });
    start = fm.length;
  }
  const lines = text.slice(start).split('\n');
  let pos = start;
  let inFence = false;
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    const ansicht = inFence ? null : VIEW_FENCE_OPEN.exec(line);
    if (ansicht) {
      // The block extends to the closing fence of the same kind; without it, it is (not yet) one.
      let ende = i + 1;
      while (ende < lines.length && !(lines[ende] ?? '').trim().startsWith(ansicht[1] ?? '```')) ende += 1;
      if (ende < lines.length) {
        const body = lines.slice(i, ende + 1);
        const len = body.reduce((sum, l) => sum + l.length, 0) + (body.length - 1);
        blocks.push({
          type: 'view',
          from: pos,
          to: pos + len,
          text: body.join('\n'),
          spec: parseViewSpec(body.slice(1, -1).join('\n')),
        });
        pos += len + 1;
        i = ende;
        continue;
      }
    }
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
    } else if (!inFence) {
      const n = /^[ \t]{0,3}\S/.test(line) ? tableLength(lines, i) : 0;
      if (n > 0) {
        const body = lines.slice(i, i + n);
        const len = body.reduce((sum, l) => sum + l.length, 0) + (n - 1);
        blocks.push({ type: 'table', from: pos, to: pos + len, text: body.join('\n') });
        pos += len + 1;
        i += n - 1;
        continue;
      }
      const embed = EMBED_LINE.exec(line);
      if (embed) {
        const target = (embed[1] ?? '').trim();
        const breite = /^\d{2,4}$/.test((embed[3] ?? '').trim()) ? Number(embed[3]) : null;
        blocks.push({
          type: 'embed',
          from: pos,
          to: pos + line.length,
          target,
          section: (embed[2] ?? '').slice(1).trim(),
          width: breite,
          file: FILE_NAME.test(target),
        });
      }
    }
    pos += line.length + 1;
  }
  return blocks;
}

export interface EmbedLabels {
  loading?: string;
  missing?: string;
  resize?: string;
  openNote?: string;
}

export interface LiveBlockOptions {
  /** Reading view: blocks are never raw and not changeable. */
  reading?: boolean;
  /** Bytes of an attachment as a displayable address (`blob:`); without it embeds stay text. */
  resolveAttachment?: (name: string) => Promise<string | null>;
  /**
   * Render an embedded note (`![[Title]]`, `![[Title#Section]]`) into the element; the return
   * value cleans up. Without it, note embeds stay text.
   */
  renderNote?: (into: HTMLElement, title: string, section: string) => () => void;
  onOpenLink?: (title: string, section?: string) => void;
  /**
   * Render live data from an app into the element (`view-block.ts`); `pick` writes a chosen view
   * into the block. The return value cleans up. Without it, the block stays a code block.
   */
  renderView?: (into: HTMLElement, spec: ViewSpec, pick: (view: string) => void) => () => void;
  /** Suggestions for list properties (`tags`). */
  propertySuggestions?: (key: string) => readonly string[];
  labels?: { table?: TableLabels; properties?: PropertyLabels; embed?: EmbedLabels };
}

const cache = new WeakMap<Text, Block[]>();

/** The blocks of the document — read once per version of the text. */
export function blocksOf(state: EditorState): Block[] {
  let blocks = cache.get(state.doc);
  if (!blocks) {
    blocks = scanBlocks(state.doc.toString());
    cache.set(state.doc, blocks);
  }
  return blocks;
}

/** Whether the selection is in the block — then it shows its text. The edges do not count. */
function innerhalb(state: EditorState, b: Block): boolean {
  return state.selection.ranges.some((r) =>
    r.empty ? r.from > b.from && r.from < b.to : r.from < b.to && r.to > b.from
  );
}

/** An embed is one line: if the cursor is in it (also at the edge), it shows its text. */
function aufZeile(state: EditorState, b: Block): boolean {
  return state.selection.ranges.some((r) => r.from <= b.to && r.to >= b.from);
}

const reingeladen = new WeakMap<HTMLElement, () => void>();

class EmbedWidget extends WidgetType {
  constructor(
    readonly target: string,
    readonly section: string,
    readonly width: number | null,
    readonly file: boolean,
    readonly opts: LiveBlockOptions
  ) {
    super();
  }

  override eq(other: EmbedWidget) {
    return (
      other.target === this.target &&
      other.section === this.section &&
      other.width === this.width &&
      other.file === this.file
    );
  }

  override ignoreEvent() {
    return true;
  }

  override get estimatedHeight() {
    return this.file && IMAGE_NAME.test(this.target) ? 200 : 32;
  }

  toDOM(view: EditorView): HTMLElement {
    const l = this.opts.labels?.embed ?? {};
    const dom = document.createElement('div');
    dom.className = 'cm-md-embed';
    dom.contentEditable = 'false';
    const zeile = () => view.state.doc.lineAt(view.posAtDOM(dom));
    // A click selects the line: then the text is there and can be changed or deleted.
    const waehlen = (e: Event) => {
      if (this.opts.reading) return;
      e.preventDefault();
      view.dispatch({ selection: { anchor: zeile().from } });
      view.focus();
    };
    if (!this.file) {
      dom.classList.add('cm-md-embed-note');
      const kopf = document.createElement('button');
      kopf.type = 'button';
      kopf.className = 'cm-md-embed-head';
      kopf.textContent = `↗ ${this.target}${this.section ? ` › ${this.section}` : ''}`;
      if (l.openNote) kopf.title = l.openNote;
      kopf.addEventListener('mousedown', (e) => {
        e.preventDefault();
        this.opts.onOpenLink?.(this.target, this.section || undefined);
      });
      const inhalt = document.createElement('div');
      inhalt.className = 'cm-md-embed-body';
      dom.append(kopf, inhalt);
      const raeumen = this.opts.renderNote?.(inhalt, this.target, this.section);
      if (raeumen) reingeladen.set(dom, raeumen);
      return dom;
    }
    const bild = IMAGE_NAME.test(this.target);
    const platz = document.createElement('span');
    platz.className = 'cm-md-embed-chip';
    platz.textContent = `📎 ${this.target}`;
    dom.appendChild(platz);
    platz.addEventListener('mousedown', waehlen);
    void this.opts.resolveAttachment?.(this.target).then(
      (url) => {
        if (!url) {
          platz.classList.add('cm-md-embed-missing');
          if (l.missing) platz.title = l.missing;
          return;
        }
        if (!bild) {
          // A PDF or a table is not an image: a tile that opens the file.
          const link = document.createElement('a');
          link.className = 'cm-md-embed-chip';
          link.textContent = `📎 ${this.target}`;
          link.href = url;
          link.target = '_blank';
          link.rel = 'noopener noreferrer';
          link.download = this.target;
          dom.replaceChild(link, platz);
          return;
        }
        const img = document.createElement('img');
        img.alt = this.target;
        img.src = url;
        img.draggable = false;
        if (this.width) img.style.width = `${this.width}px`;
        img.addEventListener('mousedown', waehlen);
        dom.replaceChild(img, platz);
        if (!this.opts.reading) dom.appendChild(this.griff(view, dom, img, l));
      },
      () => platz.classList.add('cm-md-embed-missing')
    );
    return dom;
  }

  /** Drag handle at the bottom right: the width is then in the text (`![[bild.png|320]]`). */
  private griff(view: EditorView, dom: HTMLElement, img: HTMLImageElement, l: EmbedLabels) {
    const griff = document.createElement('span');
    griff.className = 'cm-md-embed-grip';
    if (l.resize) griff.title = l.resize;
    griff.addEventListener('pointerdown', (start) => {
      start.preventDefault();
      start.stopPropagation();
      const von = img.getBoundingClientRect().width;
      const x0 = start.clientX;
      griff.setPointerCapture(start.pointerId);
      const zieh = (e: PointerEvent) => {
        img.style.width = `${Math.max(48, Math.round(von + e.clientX - x0))}px`;
      };
      const ende = () => {
        griff.removeEventListener('pointermove', zieh);
        griff.removeEventListener('pointerup', ende);
        const breite = Math.max(48, Math.round(img.getBoundingClientRect().width));
        const line = view.state.doc.lineAt(view.posAtDOM(dom));
        const neu = line.text.replace(/(!\[\[[^\]|]+)(?:\|[^\]]*)?(\]\])/, `$1|${breite}$2`);
        if (neu !== line.text) {
          view.dispatch({
            changes: { from: line.from, to: line.to, insert: neu },
            userEvent: 'input',
          });
        }
      };
      griff.addEventListener('pointermove', zieh);
      griff.addEventListener('pointerup', ende);
    });
    return griff;
  }

  override destroy(dom: HTMLElement) {
    reingeladen.get(dom)?.();
    reingeladen.delete(dom);
  }
}

class ViewWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly spec: ViewSpec,
    readonly opts: LiveBlockOptions
  ) {
    super();
  }

  override eq(other: ViewWidget) {
    return other.source === this.source;
  }

  override ignoreEvent() {
    return true;
  }

  override get estimatedHeight() {
    return 60 + 26 * (this.spec.rows ?? 10);
  }

  toDOM(view: EditorView): HTMLElement {
    const dom = document.createElement('div');
    dom.className = 'cm-md-view';
    dom.contentEditable = 'false';
    const pick = (ansicht: string) => {
      const pos = view.posAtDOM(dom);
      const block = blocksOf(view.state).find((b) => b.type === 'view' && pos >= b.from && pos <= b.to);
      if (!block || block.type !== 'view') return;
      view.dispatch({
        changes: { from: block.from, to: block.to, insert: setViewValue(block.text, 'ansicht', ansicht) },
        userEvent: 'input',
      });
    };
    const raeumen = this.opts.renderView?.(dom, this.spec, pick);
    if (raeumen) reingeladen.set(dom, raeumen);
    return dom;
  }

  override destroy(dom: HTMLElement) {
    reingeladen.get(dom)?.();
    reingeladen.delete(dom);
  }
}

function bauen(state: EditorState, opts: LiveBlockOptions): DecorationSet {
  const editable = !opts.reading;
  const ranges: Range<Decoration>[] = [];
  const tableAt = (view: EditorView, pos: number) => {
    const b = blocksOf(view.state).find((x) => x.type === 'table' && pos >= x.from && pos <= x.to);
    return b && b.type === 'table' ? b : null;
  };
  for (const b of blocksOf(state)) {
    if (b.to <= b.from) continue;
    if (b.type === 'frontmatter') {
      if (editable && innerhalb(state, b)) continue;
      const widget = new PropertiesWidget(state.doc.sliceString(b.from, b.to), {
        editable,
        ...(opts.labels?.properties ? { labels: opts.labels.properties } : {}),
        ...(opts.propertySuggestions ? { suggestions: opts.propertySuggestions } : {}),
      });
      ranges.push(Decoration.replace({ widget, block: true }).range(b.from, b.to));
    } else if (b.type === 'table') {
      if (editable && innerhalb(state, b)) continue;
      const widget = new TableWidget(b.text, {
        editable,
        tableAt,
        ...(opts.labels?.table ? { labels: opts.labels.table } : {}),
        ...(opts.onOpenLink ? { onOpenLink: opts.onOpenLink } : {}),
      });
      ranges.push(Decoration.replace({ widget, block: true }).range(b.from, b.to));
    } else if (b.type === 'view') {
      if (!opts.renderView || (editable && innerhalb(state, b))) continue;
      const widget = new ViewWidget(b.text, b.spec, opts);
      ranges.push(Decoration.replace({ widget, block: true }).range(b.from, b.to));
    } else {
      if (b.file ? !opts.resolveAttachment : !opts.renderNote) continue;
      const widget = new EmbedWidget(b.target, b.section, b.width, b.file, opts);
      if (editable && aufZeile(state, b)) {
        ranges.push(Decoration.widget({ widget, block: true, side: 1 }).range(b.to));
      } else {
        ranges.push(Decoration.replace({ widget, block: true }).range(b.from, b.to));
      }
    }
  }
  return Decoration.set(ranges, true);
}

const thema = EditorView.baseTheme({
  '.cm-md-table': { margin: '0.4em 0', overflowX: 'auto', position: 'relative' },
  '.cm-md-table table': { borderCollapse: 'collapse', fontSize: '0.95em' },
  '.cm-md-table th, .cm-md-table td': {
    border: '1px solid rgba(127,127,127,0.4)',
    padding: '0.25em 0.6em',
    minWidth: '3.5em',
    textAlign: 'left',
    verticalAlign: 'top',
    outline: 'none',
  },
  '.cm-md-table th': { fontWeight: '600', backgroundColor: 'rgba(127,127,127,0.12)' },
  '.cm-md-table th:focus, .cm-md-table td:focus': {
    boxShadow: 'inset 0 0 0 2px rgba(59,130,246,0.7)',
  },
  '.cm-md-table .cm-md-right': { textAlign: 'right' },
  '.cm-md-table .cm-md-center': { textAlign: 'center' },
  '.cm-md-table code': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    fontSize: '0.9em',
    backgroundColor: 'rgba(127,127,127,0.15)',
    borderRadius: '3px',
  },
  '.cm-md-table-tools': {
    display: 'none',
    flexWrap: 'wrap',
    gap: '2px',
    marginBottom: '3px',
    fontSize: '0.75rem',
    userSelect: 'none',
  },
  '.cm-md-table-active .cm-md-table-tools': { display: 'flex' },
  '.cm-md-table-tools button, .cm-md-props-addbtn': {
    border: '1px solid rgba(127,127,127,0.35)',
    background: 'transparent',
    color: 'inherit',
    borderRadius: '4px',
    padding: '0 0.45em',
    cursor: 'pointer',
    font: 'inherit',
    lineHeight: '1.6',
  },
  '.cm-md-table-tools button:hover, .cm-md-props-addbtn:hover': {
    backgroundColor: 'rgba(127,127,127,0.18)',
  },
  '.cm-md-embed': {
    margin: '0.4em 0',
    position: 'relative',
    display: 'inline-block',
    maxWidth: '100%',
  },
  '.cm-md-embed img': {
    maxWidth: '100%',
    borderRadius: '6px',
    display: 'block',
    cursor: 'pointer',
  },
  '.cm-md-embed-chip': {
    display: 'inline-block',
    border: '1px solid rgba(127,127,127,0.35)',
    borderRadius: '6px',
    padding: '0.15em 0.6em',
    fontSize: '0.9em',
    color: 'inherit',
    textDecoration: 'none',
    cursor: 'pointer',
  },
  '.cm-md-embed-missing': { opacity: '0.6', borderStyle: 'dashed' },
  '.cm-md-embed-grip': {
    position: 'absolute',
    right: '0',
    bottom: '0',
    width: '14px',
    height: '14px',
    cursor: 'nwse-resize',
    borderRight: '3px solid rgba(127,127,127,0.8)',
    borderBottom: '3px solid rgba(127,127,127,0.8)',
    borderBottomRightRadius: '6px',
    opacity: '0',
    touchAction: 'none',
  },
  '.cm-md-embed:hover .cm-md-embed-grip': { opacity: '1' },
  '.cm-md-embed-note': {
    display: 'block',
    borderLeft: '3px solid rgba(127,127,127,0.45)',
    paddingLeft: '0.75em',
  },
  '.cm-md-embed-head': {
    border: '0',
    background: 'transparent',
    color: 'inherit',
    opacity: '0.7',
    cursor: 'pointer',
    padding: '0',
    font: 'inherit',
    fontSize: '0.8em',
  },
  '.cm-md-embed-body': { fontSize: '0.95em' },
  '.cm-md-view': {
    margin: '0.4em 0',
    border: '1px solid rgba(127,127,127,0.35)',
    borderRadius: '6px',
    overflow: 'hidden',
    fontSize: '0.9em',
  },
  '.cm-md-props': {
    margin: '0 0 0.6em',
    padding: '0.5em 0.7em',
    borderRadius: '6px',
    backgroundColor: 'rgba(127,127,127,0.1)',
    fontSize: '0.82rem',
    lineHeight: '1.5',
  },
  '.cm-md-props-grid': {
    display: 'grid',
    gridTemplateColumns: 'minmax(5em, auto) 1fr',
    columnGap: '0.9em',
    rowGap: '0.25em',
    alignItems: 'center',
  },
  '.cm-md-props-key': { opacity: '0.7' },
  '.cm-md-props-value': { display: 'flex', flexWrap: 'wrap', gap: '0.3em', alignItems: 'center' },
  '.cm-md-props-raw': {
    fontFamily: 'ui-monospace, SFMono-Regular, Menlo, monospace',
    whiteSpace: 'pre-wrap',
    opacity: '0.7',
  },
  '.cm-md-props-input': {
    border: '1px solid transparent',
    borderRadius: '4px',
    background: 'transparent',
    color: 'inherit',
    font: 'inherit',
    padding: '0 0.3em',
    minWidth: '6em',
    flex: '1 1 6em',
  },
  '.cm-md-props-input:hover, .cm-md-props-input:focus': {
    borderColor: 'rgba(127,127,127,0.45)',
    outline: 'none',
  },
  '.cm-md-props-add': { flex: '0 1 8em' },
  '.cm-md-chip': {
    display: 'inline-flex',
    alignItems: 'center',
    gap: '0.2em',
    borderRadius: '999px',
    padding: '0 0.55em',
    backgroundColor: 'rgba(127,127,127,0.22)',
  },
  '.cm-md-chip-x, .cm-md-props-x': {
    border: '0',
    background: 'transparent',
    color: 'inherit',
    cursor: 'pointer',
    padding: '0 0.15em',
    opacity: '0.55',
    font: 'inherit',
  },
  '.cm-md-chip-x:hover, .cm-md-props-x:hover': { opacity: '1' },
  '.cm-md-props-x': { marginLeft: 'auto' },
  '.cm-md-props-new': { display: 'flex', flexWrap: 'wrap', gap: '0.4em', marginTop: '0.4em' },
});

/** The extension: state field with the block decorations plus the behavior at their edges. */
export function liveBlocks(opts: LiveBlockOptions = {}): Extension {
  const feld = StateField.define<DecorationSet>({
    create: (state) => bauen(state, opts),
    update: (deco, tr) => (tr.docChanged || tr.selection ? bauen(tr.state, opts) : deco),
    provide: (f) => [
      EditorView.decorations.from(f),
      // The cursor jumps over table and properties; it goes into an embed.
      EditorView.atomicRanges.of((view) => {
        const state = view.state;
        const atomar: Range<Decoration>[] = [];
        for (const b of blocksOf(state)) {
          if (b.type === 'embed' || b.to <= b.from || innerhalb(state, b)) continue;
          if (b.type === 'view' && !opts.renderView) continue;
          atomar.push(Decoration.mark({}).range(b.from, b.to));
        }
        return Decoration.set(atomar, true);
      }),
    ],
  });
  if (opts.reading) return [feld, thema];

  /** The replaced block at whose edge the caret stands. */
  const amRand = (state: EditorState, pos: number, seite: 'from' | 'to') =>
    blocksOf(state).find(
      (b) =>
        b.type !== 'embed' &&
        (b.type !== 'view' || opts.renderView !== undefined) &&
        b.to > b.from &&
        b[seite] === pos &&
        !innerhalb(state, b)
    );

  // Whoever types at the edge of a block would otherwise write into its first or last line — that
  // is, into the table. The text instead gets its own paragraph before or after it.
  const eingabe = EditorView.inputHandler.of((view, from, to, text) => {
    if (from !== to || text === '') return false;
    const state = view.state;
    const davor = amRand(state, from, 'from');
    const danach = amRand(state, from, 'to');
    if (danach || davor?.type === 'frontmatter') {
      const at = (danach ?? davor)?.to ?? from;
      const insert = `\n\n${text}`;
      view.dispatch({
        changes: { from: at, insert },
        selection: { anchor: at + insert.length },
        userEvent: 'input.type',
      });
      return true;
    }
    if (davor) {
      view.dispatch({
        changes: { from, insert: `${text}\n\n` },
        selection: { anchor: from + text.length },
        userEvent: 'input.type',
      });
      return true;
    }
    // The empty line directly below a table: what stands there would be read by every other
    // Markdown tool as a further table row. The text therefore moves down a line, the blank line stays.
    const zeile = state.doc.lineAt(from);
    if (zeile.length === 0 && zeile.number > 1) {
      const oben = blocksOf(state).find((b) => b.type === 'table' && b.to === zeile.from - 1);
      if (oben) {
        view.dispatch({
          changes: { from, insert: `\n${text}` },
          selection: { anchor: from + 1 + text.length },
          userEvent: 'input.type',
        });
        return true;
      }
    }
    return false;
  });

  const tasten = Prec.high(
    keymap.of([
      {
        key: 'Enter',
        run: (view) => {
          const sel = view.state.selection.main;
          const block = sel.empty ? amRand(view.state, sel.from, 'to') : undefined;
          if (!block) return false;
          view.dispatch({
            changes: { from: block.to, insert: '\n\n' },
            selection: { anchor: block.to + 2 },
            scrollIntoView: true,
            userEvent: 'input',
          });
          return true;
        },
      },
      {
        // Backspace after a block first selects it (it shows its text), the second deletes.
        key: 'Backspace',
        run: (view) => {
          const sel = view.state.selection.main;
          const block = sel.empty ? amRand(view.state, sel.from, 'to') : undefined;
          if (!block) return false;
          view.dispatch({ selection: { anchor: block.from, head: block.to } });
          return true;
        },
      },
    ])
  );
  return [feld, thema, eingabe, tasten];
}

import { EditorView, WidgetType, runScopeHandlers } from '@uiw/react-codemirror';

import {
  deleteColumn,
  deleteRow,
  insertColumn,
  insertRow,
  moveRow,
  parseTable,
  serializeTable,
  setAlign,
  setCell,
  type Align,
  type TableModel,
} from './table-model.js';

/**
 * A Markdown table as a grid to write into (notebook editor, A1).
 *
 * Every change in the grid rewrites the pipe table in the text — the grid is only its view. The
 * cell with focus shows its raw text (`**fett**`), all others the formatted version. Tab and
 * Enter move through the cells as in a spreadsheet; at the end a new row is created.
 */

export interface TableLabels {
  addRow?: string;
  addColumn?: string;
  deleteRow?: string;
  deleteColumn?: string;
  moveUp?: string;
  moveDown?: string;
  alignLeft?: string;
  alignCenter?: string;
  alignRight?: string;
  deleteTable?: string;
}

export interface TableWidgetOptions {
  editable: boolean;
  labels?: TableLabels;
  onOpenLink?: (title: string, section?: string) => void;
  /** The table in the text under a position — the caller knows the blocks. */
  tableAt: (view: EditorView, pos: number) => { from: number; to: number; text: string } | null;
}

/** What a cell means for the model: single-line, without edges. */
const cellValue = (text: string) => text.replace(/\s*\n\s*/g, ' ').trim();

const INLINE =
  /(\*\*([^*]+)\*\*)|(~~([^~]+)~~)|(`([^`]+)`)|(\[\[([^\]|#]*)(#[^\]|]*)?(?:\|([^\]]+))?\]\])|(\[([^\]]+)\]\(([^)\s]+)\))|(\*([^*]+)\*)|(\b_([^_]+)_\b)/g;

/**
 * Set cell text formatted into an element — via the DOM, never via `innerHTML`. What is in bold,
 * strikethrough, italic or a link text is itself formatted again: a `` [`Datei.md`](…) `` would
 * otherwise show its backticks (found in the task
 * list). Code stays raw — in it `**` means what it says.
 */
export function renderInline(into: HTMLElement, text: string): void {
  into.textContent = '';
  let last = 0;
  const el = (name: string, inner: string, cls?: string, verschachtelt = true) => {
    const node = document.createElement(name);
    if (verschachtelt) renderInline(node, inner);
    else node.textContent = inner;
    if (cls) node.className = cls;
    into.appendChild(node);
    return node;
  };
  for (const m of text.matchAll(INLINE)) {
    const at = m.index ?? 0;
    if (at > last) into.appendChild(document.createTextNode(text.slice(last, at)));
    if (m[1]) el('strong', m[2] ?? '');
    else if (m[3]) el('s', m[4] ?? '');
    else if (m[5]) el('code', m[6] ?? '', undefined, false);
    else if (m[7]) {
      const title = (m[8] ?? '').trim();
      const section = (m[9] ?? '').slice(1).trim();
      const node = el(
        'span',
        (m[10] ?? `${title}${section ? `#${section}` : ''}`).trim(),
        'cm-lp-wikilink',
        // Without a display text of its own the title is there — literally, it is a name.
        m[10] !== undefined
      );
      node.dataset['wikilink'] = title;
      if (section) node.dataset['section'] = section;
    } else if (m[11]) {
      const node = el('span', m[12] ?? '', 'cm-lp-link');
      if (/^(https?:\/\/|mailto:)/i.test(m[13] ?? '')) node.dataset['href'] = m[13] ?? '';
    } else if (m[14]) el('em', m[15] ?? '');
    else if (m[16]) el('em', m[17] ?? '');
    last = at + m[0].length;
  }
  if (last < text.length) into.appendChild(document.createTextNode(text.slice(last)));
}

function caretToEnd(cell: HTMLElement): void {
  const range = document.createRange();
  range.selectNodeContents(cell);
  range.collapse(false);
  const sel = window.getSelection();
  sel?.removeAllRanges();
  sel?.addRange(range);
}

function insertAtCaret(text: string): void {
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return;
  const range = sel.getRangeAt(0);
  range.deleteContents();
  const node = document.createTextNode(text);
  range.insertNode(node);
  range.setStartAfter(node);
  range.collapse(true);
  sel.removeAllRanges();
  sel.addRange(range);
}

const cellsOf = (dom: HTMLElement) =>
  Array.from(dom.querySelectorAll<HTMLElement>('[data-mdt-cell]'));
const cellAt = (dom: HTMLElement, row: number, col: number) =>
  dom.querySelector<HTMLElement>(`[data-mdt-cell][data-r="${row}"][data-c="${col}"]`);

/** Focus a cell of a table in the editor — after inserting via the bar or `/`. */
export function focusTableCell(view: EditorView, pos: number, row = -1, col = 0): boolean {
  for (const dom of Array.from(view.contentDOM.querySelectorAll<HTMLElement>('.cm-md-table'))) {
    if (view.posAtDOM(dom) !== pos) continue;
    const cell = cellAt(dom, row, col);
    if (!cell) return false;
    cell.focus();
    caretToEnd(cell);
    return true;
  }
  return false;
}

export class TableWidget extends WidgetType {
  constructor(
    readonly source: string,
    readonly opts: TableWidgetOptions
  ) {
    super();
  }

  override eq(other: TableWidget) {
    return other.source === this.source && other.opts.editable === this.opts.editable;
  }

  override ignoreEvent() {
    return true;
  }

  override get estimatedHeight() {
    return 28 * this.source.split('\n').length;
  }

  toDOM(view: EditorView): HTMLElement {
    const dom = document.createElement('div');
    dom.className = 'cm-md-table';
    dom.contentEditable = 'false';
    if (this.opts.editable) dom.appendChild(this.tools(view, dom));
    const table = document.createElement('table');
    dom.appendChild(table);
    this.sync(dom);
    if (this.opts.editable) this.listen(view, dom);
    else this.listenReading(dom);
    return dom;
  }

  override updateDOM(dom: HTMLElement): boolean {
    if (!dom.classList.contains('cm-md-table')) return false;
    this.sync(dom);
    return true;
  }

  /** Align grid and text: same shape ⇒ only cell contents, otherwise rebuild. */
  private sync(dom: HTMLElement): void {
    const model = parseTable(this.source);
    const table = dom.querySelector('table');
    if (!model || !table) return;
    const aktiv = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const fokus =
      aktiv && dom.contains(aktiv) && aktiv.dataset['mdtCell'] !== undefined
        ? { r: Number(aktiv.dataset['r']), c: Number(aktiv.dataset['c']) }
        : null;
    const form = `${model.rows.length}x${model.header.length}`;
    if (table.dataset['form'] !== form) {
      table.textContent = '';
      table.dataset['form'] = form;
      const zeile = (r: number, zellen: readonly string[], kopf: boolean) => {
        const tr = document.createElement('tr');
        zellen.forEach((_, c) => {
          const td = document.createElement(kopf ? 'th' : 'td');
          td.dataset['mdtCell'] = '';
          td.dataset['r'] = String(r);
          td.dataset['c'] = String(c);
          if (this.opts.editable) {
            try {
              td.contentEditable = 'plaintext-only';
            } catch {
              td.contentEditable = 'true';
            }
            td.spellcheck = true;
          }
          tr.appendChild(td);
        });
        return tr;
      };
      const thead = document.createElement('thead');
      thead.appendChild(zeile(-1, model.header, true));
      const tbody = document.createElement('tbody');
      model.rows.forEach((row, r) => tbody.appendChild(zeile(r, row, false)));
      table.append(thead, tbody);
    }
    for (const cell of cellsOf(dom)) {
      const r = Number(cell.dataset['r']);
      const c = Number(cell.dataset['c']);
      const text = (r === -1 ? model.header[c] : model.rows[r]?.[c]) ?? '';
      const align = model.align[c] ?? null;
      cell.classList.toggle('cm-md-right', align === 'right');
      cell.classList.toggle('cm-md-center', align === 'center');
      cell.dataset['raw'] = text;
      const hatFokus = fokus !== null && fokus.r === r && fokus.c === c;
      if (hatFokus) {
        // The cell being written in stays untouched as long as it means the same thing —
        // otherwise the caret would jump on every space.
        if (cellValue(cell.textContent ?? '') !== text) {
          cell.textContent = text;
          caretToEnd(cell);
        }
      } else {
        renderInline(cell, text);
      }
    }
    if (fokus) {
      const wieder = cellAt(dom, fokus.r, fokus.c);
      if (wieder && document.activeElement !== wieder) {
        wieder.textContent = wieder.dataset['raw'] ?? '';
        wieder.focus();
        caretToEnd(wieder);
      }
    }
  }

  /** Change the model and write it back as text; afterward optionally focus a cell. */
  private commit(
    view: EditorView,
    dom: HTMLElement,
    change: (m: TableModel) => TableModel | null,
    focus?: { r: number; c: number }
  ): void {
    const block = this.opts.tableAt(view, view.posAtDOM(dom));
    const model = block ? parseTable(block.text) : null;
    if (!block || !model) return;
    const next = change(model);
    if (next === null) {
      // Delete table: including the blank line after it, the cursor stays at its place.
      view.dispatch({
        changes: { from: block.from, to: Math.min(view.state.doc.length, block.to + 1) },
        selection: { anchor: block.from },
        userEvent: 'delete',
      });
      view.focus();
      return;
    }
    const text = serializeTable(next);
    if (text !== block.text) {
      view.dispatch({
        changes: { from: block.from, to: block.to, insert: text },
        userEvent: 'input',
      });
    }
    if (focus) {
      // After writing, a new grid stands at the same position.
      const ziel = Array.from(view.contentDOM.querySelectorAll<HTMLElement>('.cm-md-table')).find(
        (d) => view.posAtDOM(d) === block.from
      );
      const cell = ziel ? cellAt(ziel, focus.r, focus.c) : null;
      if (cell) {
        cell.textContent = cell.dataset['raw'] ?? '';
        cell.focus();
        caretToEnd(cell);
      }
    }
  }

  private tools(view: EditorView, dom: HTMLElement): HTMLElement {
    const l = this.opts.labels ?? {};
    const bar = document.createElement('div');
    bar.className = 'cm-md-table-tools';
    const aktuell = () => {
      const a = document.activeElement as HTMLElement | null;
      const zelle = a && dom.contains(a) && a.dataset['mdtCell'] !== undefined ? a : null;
      return zelle ? { r: Number(zelle.dataset['r']), c: Number(zelle.dataset['c']) } : null;
    };
    let gemerkt: { r: number; c: number } | null = null;
    dom.addEventListener('focusin', () => {
      gemerkt = aktuell() ?? gemerkt;
    });
    const knopf = (
      text: string,
      title: string | undefined,
      run: (at: { r: number; c: number }) => void
    ) => {
      const b = document.createElement('button');
      b.type = 'button';
      b.textContent = text;
      if (title) {
        b.title = title;
        b.setAttribute('aria-label', title);
      }
      // `mousedown` instead of `click`: the cell should not lose its focus first.
      b.addEventListener('mousedown', (e) => {
        e.preventDefault();
        const at = aktuell() ?? gemerkt;
        if (at) run(at);
      });
      bar.appendChild(b);
    };
    const ausrichten = (align: Align) => (at: { r: number; c: number }) =>
      this.commit(view, dom, (m) => setAlign(m, at.c, m.align[at.c] === align ? null : align), at);
    knopf(`+ ${l.addRow ?? 'Row'}`, l.addRow, (at) =>
      this.commit(view, dom, (m) => insertRow(m, at.r + 1), { r: at.r + 1, c: at.c })
    );
    knopf(`+ ${l.addColumn ?? 'Column'}`, l.addColumn, (at) =>
      this.commit(view, dom, (m) => insertColumn(m, at.c + 1), { r: at.r, c: at.c + 1 })
    );
    knopf('↑', l.moveUp, (at) =>
      this.commit(view, dom, (m) => moveRow(m, at.r, -1), { r: Math.max(0, at.r - 1), c: at.c })
    );
    knopf('↓', l.moveDown, (at) =>
      this.commit(view, dom, (m) => moveRow(m, at.r, 1), {
        r: at.r < 0 ? at.r : at.r + 1,
        c: at.c,
      })
    );
    knopf('⇤', l.alignLeft, ausrichten('left'));
    knopf('⇔', l.alignCenter, ausrichten('center'));
    knopf('⇥', l.alignRight, ausrichten('right'));
    knopf(`− ${l.deleteRow ?? 'Row'}`, l.deleteRow, (at) => {
      if (at.r < 0) return;
      this.commit(view, dom, (m) => deleteRow(m, at.r), { r: Math.max(-1, at.r - 1), c: at.c });
    });
    knopf(`− ${l.deleteColumn ?? 'Column'}`, l.deleteColumn, (at) =>
      this.commit(view, dom, (m) => deleteColumn(m, at.c), { r: at.r, c: Math.max(0, at.c - 1) })
    );
    knopf('🗑', l.deleteTable, () => this.commit(view, dom, () => null));
    return bar;
  }

  private listenReading(dom: HTMLElement): void {
    dom.addEventListener('mousedown', (e) => {
      const ziel = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(
        '[data-wikilink],[data-href]'
      );
      if (!ziel) return;
      e.preventDefault();
      if (ziel.dataset['wikilink'] !== undefined) {
        this.opts.onOpenLink?.(
          ziel.dataset['wikilink'] ?? '',
          ziel.dataset['section'] || undefined
        );
      } else if (ziel.dataset['href']) {
        window.open(ziel.dataset['href'], '_blank', 'noopener,noreferrer');
      }
    });
  }

  private listen(view: EditorView, dom: HTMLElement): void {
    const zelle = (e: Event) =>
      (e.target as HTMLElement | null)?.closest?.<HTMLElement>('[data-mdt-cell]') ?? null;
    const ort = (cell: HTMLElement) => ({
      r: Number(cell.dataset['r']),
      c: Number(cell.dataset['c']),
    });
    const masse = () => {
      const zellen = cellsOf(dom);
      const cols = Math.max(0, ...zellen.map((z) => Number(z.dataset['c']))) + 1;
      const rows = Math.max(-1, ...zellen.map((z) => Number(z.dataset['r']))) + 1;
      return { rows, cols };
    };
    const hin = (r: number, c: number) => {
      const cell = cellAt(dom, r, c);
      if (!cell) return false;
      cell.focus();
      caretToEnd(cell);
      return true;
    };
    const hinaus = (danach: boolean) => {
      const block = this.opts.tableAt(view, view.posAtDOM(dom));
      if (!block) return;
      view.dispatch({
        selection: { anchor: danach ? block.to : block.from },
        scrollIntoView: true,
      });
      view.focus();
    };

    dom.addEventListener('focusin', (e) => {
      const cell = zelle(e);
      dom.classList.add('cm-md-table-active');
      if (cell && (cell.textContent ?? '') !== (cell.dataset['raw'] ?? '')) {
        cell.textContent = cell.dataset['raw'] ?? '';
        caretToEnd(cell);
      }
    });
    dom.addEventListener('focusout', (e) => {
      const cell = zelle(e);
      if (cell) renderInline(cell, cell.dataset['raw'] ?? '');
      const naechstes = (e as FocusEvent).relatedTarget as Node | null;
      if (!naechstes || !dom.contains(naechstes)) dom.classList.remove('cm-md-table-active');
    });
    dom.addEventListener('input', (e) => {
      const cell = zelle(e);
      if (!cell) return;
      const { r, c } = ort(cell);
      const text = cellValue(cell.textContent ?? '');
      cell.dataset['raw'] = text;
      this.commit(view, dom, (m) => setCell(m, r, c, text));
    });
    dom.addEventListener('paste', (e) => {
      const cell = zelle(e);
      if (!cell) return;
      e.preventDefault();
      insertAtCaret(cellValue((e as ClipboardEvent).clipboardData?.getData('text/plain') ?? ''));
      cell.dispatchEvent(new Event('input', { bubbles: true }));
    });
    dom.addEventListener('keydown', (e) => {
      const cell = zelle(e);
      if (!cell) return;
      const { r, c } = ort(cell);
      const { rows, cols } = masse();
      const mod = e.ctrlKey || e.metaKey;
      if (mod && e.key.toLowerCase() === 'a') {
        // "Select all" in a cell means the cell — the browser would otherwise take the whole text,
        // and the next keystroke would replace the page.
        e.preventDefault();
        const range = document.createRange();
        range.selectNodeContents(cell);
        const sel = window.getSelection();
        sel?.removeAllRanges();
        sel?.addRange(range);
        return;
      }
      if (mod && ['z', 'y', 's'].includes(e.key.toLowerCase())) {
        // Undo and save belong to the editor — the cell has no history of its own.
        e.preventDefault();
        runScopeHandlers(view, e, 'editor');
        return;
      }
      if (e.key === 'Tab') {
        e.preventDefault();
        const flach = (r + 1) * cols + c + (e.shiftKey ? -1 : 1);
        if (flach < 0) return hinaus(false);
        if (flach >= (rows + 1) * cols) {
          this.commit(view, dom, (m) => insertRow(m, m.rows.length), { r: rows, c: 0 });
          return;
        }
        hin(Math.floor(flach / cols) - 1, flach % cols);
      } else if (e.key === 'Enter') {
        e.preventDefault();
        if (r + 1 >= rows) {
          this.commit(view, dom, (m) => insertRow(m, m.rows.length), { r: rows, c });
        } else hin(r + 1, c);
      } else if (e.key === 'Escape') {
        e.preventDefault();
        hinaus(true);
      } else if (e.key === 'ArrowDown') {
        e.preventDefault();
        if (!hin(r + 1, c)) hinaus(true);
      } else if (e.key === 'ArrowUp') {
        e.preventDefault();
        if (!hin(r - 1, c)) hinaus(false);
      }
    });
    // Ctrl/Cmd+click on a link in a cell opens it, the simple click writes.
    dom.addEventListener('mousedown', (e) => {
      if (!(e.ctrlKey || e.metaKey)) return;
      const ziel = (e.target as HTMLElement | null)?.closest?.<HTMLElement>(
        '[data-wikilink],[data-href]'
      );
      if (!ziel) return;
      e.preventDefault();
      if (ziel.dataset['wikilink'] !== undefined) {
        this.opts.onOpenLink?.(
          ziel.dataset['wikilink'] ?? '',
          ziel.dataset['section'] || undefined
        );
      } else if (ziel.dataset['href']) {
        window.open(ziel.dataset['href'], '_blank', 'noopener,noreferrer');
      }
    });
  }
}

/** Enclose a selection in the focused table cell — the bar also works in the grid. */
export function wrapInFocusedCell(marker: string): boolean {
  const cell = document.activeElement as HTMLElement | null;
  if (!cell || cell.dataset['mdtCell'] === undefined) return false;
  const sel = window.getSelection();
  if (!sel || sel.rangeCount === 0) return false;
  const text = sel.toString();
  insertAtCaret(`${marker}${text}${marker}`);
  cell.dispatchEvent(new Event('input', { bubbles: true }));
  return true;
}

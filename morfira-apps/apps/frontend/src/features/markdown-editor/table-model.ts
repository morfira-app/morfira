/**
 * Markdown tables as a model (notebook editor, A1) — pure, without CodeMirror.
 *
 * The table in the editor is a grid to write into; what is stored stays the pipe table (GFM)
 * that every other Markdown tool reads. Reading, changing and writing back are here, so that the
 * places that can go wrong (escaped pipes, missing cells, alignment) are testable without a
 * browser.
 */

export type Align = 'left' | 'center' | 'right' | null;

export interface TableModel {
  header: string[];
  align: Align[];
  rows: string[][];
}

const DELIMITER_CELL = /^:?-{1,}:?$/;

/**
 * Split a table row into cells. A `\|` is a pipe in the text, and a pipe in `Code` does not
 * separate — otherwise `` `a|b` `` would fall apart into two columns.
 */
export function splitRow(line: string): string[] {
  const cells: string[] = [];
  let cell = '';
  let inCode = false;
  const text = line.trim();
  for (let i = 0; i < text.length; i += 1) {
    const ch = text[i] ?? '';
    if (ch === '\\' && text[i + 1] === '|') {
      cell += '|';
      i += 1;
    } else if (ch === '`') {
      inCode = !inCode;
      cell += ch;
    } else if (ch === '|' && !inCode) {
      cells.push(cell);
      cell = '';
    } else {
      cell += ch;
    }
  }
  cells.push(cell);
  // Leading and closing pipes each produce an empty edge cell.
  if (text.startsWith('|')) cells.shift();
  if (text.endsWith('|') && !text.endsWith('\\|')) cells.pop();
  return cells.map((c) => c.trim());
}

/** Whether a line is the separator line of a table (`| --- | :-: |`). */
export function isDelimiterRow(line: string): boolean {
  if (!line.includes('-')) return false;
  const cells = splitRow(line);
  return cells.length > 0 && cells.every((c) => DELIMITER_CELL.test(c.replace(/\s+/g, '')));
}

function alignOf(cell: string): Align {
  const c = cell.replace(/\s+/g, '');
  const left = c.startsWith(':');
  const right = c.endsWith(':');
  return left && right ? 'center' : right ? 'right' : left ? 'left' : null;
}

/** Whether a table begins at `lines[index]`: header line with a pipe, below it the separator line. */
export function startsTable(lines: readonly string[], index: number): boolean {
  const head = lines[index] ?? '';
  const delimiter = lines[index + 1] ?? '';
  if (!head.includes('|') || !isDelimiterRow(delimiter)) return false;
  return splitRow(head).length === splitRow(delimiter).length;
}

/** How many lines the table spans from `index` (header, separator line, data rows). */
export function tableLength(lines: readonly string[], index: number): number {
  if (!startsTable(lines, index)) return 0;
  let n = 2;
  while (index + n < lines.length) {
    const line = lines[index + n] ?? '';
    if (line.trim() === '' || !line.includes('|')) break;
    n += 1;
  }
  return n;
}

/** Read the text of a table — `null` if it is none. Missing cells are filled in empty. */
export function parseTable(text: string): TableModel | null {
  const lines = text.split(/\r?\n/).filter((l, i, all) => !(i === all.length - 1 && l === ''));
  if (!startsTable(lines, 0)) return null;
  const header = splitRow(lines[0] ?? '');
  const cols = header.length;
  const align = splitRow(lines[1] ?? '').map(alignOf);
  const rows = lines.slice(2).map((line) => {
    const cells = splitRow(line).slice(0, cols);
    while (cells.length < cols) cells.push('');
    return cells;
  });
  return { header, align, rows };
}

/** Cell text for the pipe notation: pipes escaped, line breaks become spaces. */
export function escapeCell(text: string): string {
  let out = '';
  let inCode = false;
  for (const ch of text.replace(/\s*\r?\n\s*/g, ' ')) {
    if (ch === '`') inCode = !inCode;
    out += ch === '|' && !inCode ? '\\|' : ch;
  }
  return out.trim();
}

const delimiterFor = (a: Align, width: number): string => {
  const dashes = '-'.repeat(Math.max(3, width) - (a === 'center' ? 2 : a ? 1 : 0));
  return a === 'center'
    ? `:${dashes}:`
    : a === 'right'
      ? `${dashes}:`
      : a === 'left'
        ? `:${dashes}`
        : dashes;
};

/**
 * Write the model as a pipe table, columns padded to equal width — the source text stays readable
 * too, for Markdown mode and for every other tool.
 */
export function serializeTable(model: TableModel): string {
  const cols = model.header.length;
  const all = [model.header, ...model.rows].map((row) =>
    Array.from({ length: cols }, (_, c) => escapeCell(row[c] ?? ''))
  );
  const width = Array.from({ length: cols }, (_, c) =>
    Math.max(3, ...all.map((row) => (row[c] ?? '').length))
  );
  const pad = (text: string, c: number) => {
    const w = width[c] ?? 3;
    const a = model.align[c] ?? null;
    if (a === 'right') return text.padStart(w);
    if (a === 'center') {
      const left = Math.floor((w - text.length) / 2);
      return ' '.repeat(Math.max(0, left)) + text + ' '.repeat(Math.max(0, w - text.length - left));
    }
    return text.padEnd(w);
  };
  const line = (row: string[]) => `| ${row.map((cell, c) => pad(cell, c)).join(' | ')} |`;
  const delimiter = `| ${width.map((w, c) => delimiterFor(model.align[c] ?? null, w)).join(' | ')} |`;
  const [head, ...rows] = all;
  return [line(head ?? []), delimiter, ...rows.map(line)].join('\n');
}

// ── Changes (each returns a new model) ───────────────────────────────────────────────────

/** Set a cell; row `-1` is the header row. */
export function setCell(model: TableModel, row: number, col: number, text: string): TableModel {
  if (col < 0 || col >= model.header.length) return model;
  if (row === -1) {
    return { ...model, header: model.header.map((h, c) => (c === col ? text : h)) };
  }
  if (row < 0 || row >= model.rows.length) return model;
  return {
    ...model,
    rows: model.rows.map((r, i) => (i === row ? r.map((cell, c) => (c === col ? text : cell)) : r)),
  };
}

/** Empty data row at position `at` (0 = first data row, `rows.length` = at the end). */
export function insertRow(model: TableModel, at: number): TableModel {
  const pos = Math.max(0, Math.min(at, model.rows.length));
  const rows = [...model.rows];
  rows.splice(
    pos,
    0,
    model.header.map(() => '')
  );
  return { ...model, rows };
}

export function deleteRow(model: TableModel, row: number): TableModel {
  if (row < 0 || row >= model.rows.length) return model;
  return { ...model, rows: model.rows.filter((_, i) => i !== row) };
}

/** Empty column at position `at`. */
export function insertColumn(model: TableModel, at: number, title = ''): TableModel {
  const pos = Math.max(0, Math.min(at, model.header.length));
  const into = <T>(list: readonly T[], value: T) => {
    const next = [...list];
    next.splice(pos, 0, value);
    return next;
  };
  return {
    header: into(model.header, title),
    align: into(model.align, null),
    rows: model.rows.map((r) => into(r, '')),
  };
}

/** Remove a column — the last one stays, a table without columns is none. */
export function deleteColumn(model: TableModel, col: number): TableModel {
  if (model.header.length <= 1 || col < 0 || col >= model.header.length) return model;
  const without = <T>(list: readonly T[]) => list.filter((_, c) => c !== col);
  return {
    header: without(model.header),
    align: without(model.align),
    rows: model.rows.map(without),
  };
}

export function setAlign(model: TableModel, col: number, align: Align): TableModel {
  return {
    ...model,
    align: model.header.map((_, c) => (c === col ? align : (model.align[c] ?? null))),
  };
}

/** Move a row by one position (`delta` −1 up, +1 down). */
export function moveRow(model: TableModel, row: number, delta: -1 | 1): TableModel {
  const to = row + delta;
  if (row < 0 || to < 0 || row >= model.rows.length || to >= model.rows.length) return model;
  const rows = [...model.rows];
  const [moved] = rows.splice(row, 1);
  if (moved) rows.splice(to, 0, moved);
  return { ...model, rows };
}

/**
 * Table cells from the clipboard (Excel, LibreOffice: tab between cells, line break between
 * rows) as a model — `null` if the text is not a table. A single line or a single column is
 * ordinary text; the first line becomes the header row.
 */
export function tableFromTsv(text: string): TableModel | null {
  const lines = text.replace(/\r\n?/g, '\n').replace(/\n+$/, '').split('\n');
  if (lines.length < 2 || !lines.every((l) => l.includes('\t'))) return null;
  const grid = lines.map((l) => l.split('\t').map((c) => c.trim()));
  const cols = Math.max(...grid.map((r) => r.length));
  if (cols < 2) return null;
  const fill = (row: string[]) => Array.from({ length: cols }, (_, c) => row[c] ?? '');
  const [head, ...rows] = grid;
  return {
    header: fill(head ?? []),
    align: Array.from({ length: cols }, () => null),
    rows: rows.map(fill),
  };
}

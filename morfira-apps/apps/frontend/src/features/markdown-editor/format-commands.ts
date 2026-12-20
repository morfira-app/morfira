/**
 * Formatting commands of the Markdown bar (Knowledge extension M12) — pure, without CodeMirror.
 *
 * Every command gets text and selection and answers with changes: Markdown remains the storage
 * format, the bar only writes the characters one would otherwise have to type oneself. That keeps
 * the logic that can go wrong (toggling, several lines, existing prefixes) testable without an
 * editor. CodeMirror itself maps the selection after a line change through the changes; only where
 * it is deliberately meant to lie elsewhere (bold without a selection) is it in the answer.
 */
export interface TextChange {
  from: number;
  to: number;
  insert: string;
}

export interface FormatResult {
  changes: TextChange[];
  /** New selection — if missing, the editor maps the old one through the changes. */
  selection?: { anchor: number; head: number };
}

export interface FormatInput {
  doc: string;
  from: number;
  to: number;
}

export type InlineMarker = '**' | '*' | '`' | '~~';
export type HeadingFormat = 'h1' | 'h2' | 'h3' | 'h4';
export type LineFormat = HeadingFormat | 'bullet' | 'ordered' | 'task' | 'quote';

const HEADING_FORMATS: readonly string[] = ['h1', 'h2', 'h3', 'h4'];
const isHeading = (f: string | null): f is HeadingFormat =>
  f !== null && HEADING_FORMATS.includes(f);

/**
 * Put a marker around the selection or, if it is already around it, remove it.
 *
 * Without a selection both markers are there and the cursor between them — one keeps typing and
 * has bold text. Toggling recognizes only markers **directly** around the selection: `*` in
 * `**fett**` does not count as italic, because another star stands before it.
 */
export function toggleInline({ doc, from, to }: FormatInput, marker: InlineMarker): FormatResult {
  const m = marker.length;
  const before = doc.slice(Math.max(0, from - m), from);
  const after = doc.slice(to, to + m);
  const enclosed =
    before === marker &&
    after === marker &&
    // `*` must not be half of `**`.
    !(marker === '*' && (doc[from - m - 1] === '*' || doc[to + m] === '*'));
  if (enclosed && from >= m) {
    return {
      changes: [
        { from: from - m, to: from, insert: '' },
        { from: to, to: to + m, insert: '' },
      ],
      selection: { anchor: from - m, head: to - m },
    };
  }
  return {
    changes: [
      { from, to: from, insert: marker },
      { from: to, to, insert: marker },
    ],
    selection: { anchor: from + m, head: to + m },
  };
}

interface Line {
  from: number;
  text: string;
}

/** The lines the selection touches (pure). If the selection ends at the start of a line, that line does not count. */
export function touchedLines(doc: string, from: number, to: number): Line[] {
  const lines: Line[] = [];
  let start = doc.lastIndexOf('\n', from - 1) + 1;
  const end = to > from && doc[to - 1] === '\n' ? to - 1 : to;
  for (;;) {
    const nl = doc.indexOf('\n', start);
    const stop = nl === -1 ? doc.length : nl;
    lines.push({ from: start, text: doc.slice(start, stop) });
    if (nl === -1 || nl >= end) break;
    start = nl + 1;
  }
  return lines;
}

const HEADING = /^(#{1,6})[ \t]+/;
const LIST = /^(?:[-*+][ \t]+\[[ xX]\][ \t]+|[-*+][ \t]+|\d+[.)][ \t]+)/;
const QUOTE = /^>[ \t]?/;

/** The line format of a line remainder (without indentation) — `heading` for levels 5 and 6 (pure). */
export function kindOf(rest: string): LineFormat | 'heading' | null {
  const heading = HEADING.exec(rest);
  if (heading) {
    const level = (heading[1] ?? '').length;
    return level <= 4 ? (`h${level}` as HeadingFormat) : 'heading';
  }
  if (/^[-*+][ \t]+\[[ xX]\][ \t]+/.test(rest)) return 'task';
  if (/^[-*+][ \t]+/.test(rest)) return 'bullet';
  if (/^\d+[.)][ \t]+/.test(rest)) return 'ordered';
  if (QUOTE.test(rest)) return 'quote';
  return null;
}

function prefixOf(rest: string, format: LineFormat): string {
  if (isHeading(format)) return HEADING.exec(rest)?.[0] ?? '';
  if (format === 'quote') return QUOTE.exec(rest)?.[0] ?? '';
  return LIST.exec(rest)?.[0] ?? '';
}

/**
 * Set a line format or, if all touched lines already have it, remove it.
 *
 * A heading replaces another level, a list another kind of list — otherwise `- 1. Punkt` would
 * result. Empty lines stay empty (a bullet list across a paragraph would otherwise get empty
 * bullets), unless it is the only line: there one is just starting to write.
 */
export function toggleLineFormat({ doc, from, to }: FormatInput, format: LineFormat): FormatResult {
  const lines = touchedLines(doc, from, to);
  const relevant = lines.length === 1 ? lines : lines.filter((l) => l.text.trim() !== '');
  const split = (l: Line) => {
    const indent = /^[ \t]*/.exec(l.text)?.[0] ?? '';
    return { indent, rest: l.text.slice(indent.length) };
  };
  const allHaveIt = relevant.every((l) => kindOf(split(l).rest) === format);
  const family = isHeading(format) ? 'heading' : format === 'quote' ? 'quote' : 'list';
  const changes: TextChange[] = [];
  let number = 0;
  for (const line of relevant) {
    const { indent, rest } = split(line);
    const current = kindOf(rest);
    const sameFamily =
      family === 'heading'
        ? isHeading(current) || current === 'heading'
        : family === 'list'
          ? current === 'bullet' || current === 'ordered' || current === 'task'
          : current === 'quote';
    const old =
      sameFamily && current
        ? prefixOf(rest, current === 'heading' ? 'h2' : (current as LineFormat))
        : '';
    number += 1;
    const next = allHaveIt ? '' : prefixFor(format, number);
    if (old === next) continue;
    const at = line.from + indent.length;
    changes.push({ from: at, to: at + old.length, insert: next });
  }
  return { changes };
}

function prefixFor(format: LineFormat, n: number): string {
  switch (format) {
    case 'h1':
      return '# ';
    case 'h2':
      return '## ';
    case 'h3':
      return '### ';
    case 'h4':
      return '#### ';
    case 'bullet':
      return '- ';
    case 'ordered':
      return `${n}. `;
    case 'task':
      return '- [ ] ';
    case 'quote':
      return '> ';
  }
}

/**
 * Insert a block (table, divider) as a paragraph of its own after the cursor line. The cursor
 * lands at the first place where one keeps writing (`cursorAt` in the block, otherwise at the end).
 */
export function insertBlock(
  { doc, to }: FormatInput,
  block: string,
  cursorAt?: number
): FormatResult {
  const lineEnd = doc.indexOf('\n', to);
  const at = lineEnd === -1 ? doc.length : lineEnd;
  const lineStart = doc.lastIndexOf('\n', to - 1) + 1;
  const currentEmpty = doc.slice(lineStart, at).trim() === '';
  const lead = currentEmpty ? (lineStart === 0 ? '' : '\n') : '\n\n';
  const insert = `${lead}${block}\n`;
  const cursor = at + lead.length + (cursorAt ?? block.length);
  return { changes: [{ from: at, to: at, insert }], selection: { anchor: cursor, head: cursor } };
}

export const TABLE_BLOCK = '| Spalte | Spalte |\n| --- | --- |\n|  |  |';
/** First empty cell of the table — that is where one keeps writing. */
export const TABLE_CURSOR = TABLE_BLOCK.lastIndexOf('|  |') + 2;
export const RULE_BLOCK = '---';

/**
 * Begin a link: `[[` at the cursor, or enclose the selection as a title. Without a selection the
 * caller opens the suggestions afterward — the same as when typing.
 */
export function startWikilink({ doc, from, to }: FormatInput): FormatResult {
  if (from !== to) {
    const title = doc.slice(from, to);
    return {
      changes: [{ from, to, insert: `[[${title}]]` }],
      selection: { anchor: from + title.length + 4, head: from + title.length + 4 },
    };
  }
  return {
    changes: [{ from, to, insert: '[[' }],
    selection: { anchor: from + 2, head: from + 2 },
  };
}

/**
 * Remove a heading — "Text" in the level choice of the bar. Lists and quotes stay as they are:
 * whoever turns a heading back into running text does not mean their bullet list.
 */
export function clearHeading({ doc, from, to }: FormatInput): FormatResult {
  const changes: TextChange[] = [];
  for (const line of touchedLines(doc, from, to)) {
    const indent = /^[ \t]*/.exec(line.text)?.[0] ?? '';
    const old = HEADING.exec(line.text.slice(indent.length))?.[0] ?? '';
    if (old)
      changes.push({
        from: line.from + indent.length,
        to: line.from + indent.length + old.length,
        insert: '',
      });
  }
  return { changes };
}

const URL_LIKE = /^(?:https?:\/\/|mailto:)\S+$/i;

/** Whether a text is an address that is suitable as a link target (pure). */
export function isUrl(text: string): boolean {
  return URL_LIKE.test(text.trim());
}

/**
 * Set an ordinary Markdown link (`[Text](address)`).
 *
 * With selected text it becomes the link text and the address is selected so that one types or
 * pastes it right away; if the selection itself is an address, it becomes the target and the
 * cursor stands in the text. `url` sets the address directly — the path of pasting an address onto
 * selected text.
 */
export function insertLink({ doc, from, to }: FormatInput, url?: string): FormatResult {
  const selected = doc.slice(from, to);
  if (url !== undefined) {
    const text = selected || url;
    const insert = `[${text}](${url})`;
    return {
      changes: [{ from, to, insert }],
      selection: { anchor: from + insert.length, head: from + insert.length },
    };
  }
  if (selected && isUrl(selected)) {
    return {
      changes: [{ from, to, insert: `[](${selected.trim()})` }],
      selection: { anchor: from + 1, head: from + 1 },
    };
  }
  const platz = 'https://';
  const insert = `[${selected}](${platz})`;
  const start = from + selected.length + 3;
  return {
    changes: [{ from, to, insert }],
    selection: selected
      ? { anchor: start, head: start + platz.length }
      : { anchor: from + 1, head: from + 1 },
  };
}

const TASK = /^([ \t]*(?:[-*+]|\d+[.)])[ \t]+\[)([ xX])(\][ \t]+)/;

/**
 * Check off or reopen the tasks of the touched lines (Ctrl+Enter). If all are done, all are
 * opened, otherwise all are done; a line without a checkbox becomes an open task.
 */
export function toggleTaskDone(input: FormatInput): FormatResult {
  const lines = touchedLines(input.doc, input.from, input.to).filter((l) => l.text.trim() !== '');
  const tasks = lines.filter((l) => TASK.test(l.text));
  if (tasks.length === 0) return toggleLineFormat(input, 'task');
  const allDone = tasks.every((l) => /x/i.test(TASK.exec(l.text)?.[2] ?? ''));
  const changes: TextChange[] = [];
  for (const line of tasks) {
    const m = TASK.exec(line.text);
    if (!m) continue;
    const at = line.from + (m[1] ?? '').length;
    const next = allDone ? ' ' : 'x';
    if (m[2] !== next) changes.push({ from: at, to: at + 1, insert: next });
  }
  return { changes };
}

/** Insert text at the caret or replace the selection; the cursor ends up after it. */
export function insertText({ from, to }: FormatInput, text: string): FormatResult {
  return {
    changes: [{ from, to, insert: text }],
    selection: { anchor: from + text.length, head: from + text.length },
  };
}

/** Today's date in the notation that Core reads as a date (`2026-11-26`). */
export function isoDate(date: Date): string {
  const zwei = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${zwei(date.getMonth() + 1)}-${zwei(date.getDate())}`;
}

export const CODE_BLOCK = '```\n\n```';
/** In the empty line between the fences. */
export const CODE_CURSOR = 4;

export const CALLOUT_KINDS = ['note', 'tip', 'warning', 'danger', 'success', 'question'] as const;
export type CalloutKind = (typeof CALLOUT_KINDS)[number];

/** A callout box in the notation that Obsidian also reads: `> [!note] Title`. */
export function calloutBlock(kind: CalloutKind): { block: string; cursor: number } {
  const block = `> [!${kind}]\n> `;
  return { block, cursor: block.length };
}

/** Apply changes to a text — for tests and callers without an editor (pure). */
export function applyChanges(doc: string, changes: TextChange[]): string {
  return [...changes]
    .sort((a, b) => b.from - a.from)
    .reduce((text, c) => text.slice(0, c.from) + c.insert + text.slice(c.to), doc);
}

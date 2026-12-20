import { serializeTable, type TableModel } from './table-model.js';

/**
 * Translate formatted text from the clipboard (Word, Outlook, web page, Excel) into Markdown
 * (notebook editor, B4).
 *
 * Deliberately a small translator of our own over the DOM that the browser supplies anyway,
 * instead of a library: it knows exactly the forms the notebook displays (headings, emphasis,
 * lists, tables, links, quotes, code), and discards everything else to text — fonts, colors and
 * spacing from Word have no business in a note.
 */

const BLOCKS = new Set([
  'address',
  'article',
  'aside',
  'blockquote',
  'div',
  'dl',
  'dd',
  'dt',
  'figure',
  'figcaption',
  'footer',
  'h1',
  'h2',
  'h3',
  'h4',
  'h5',
  'h6',
  'header',
  'hr',
  'li',
  'main',
  'ol',
  'p',
  'pre',
  'section',
  'table',
  'ul',
]);
const SKIP = new Set(['script', 'style', 'head', 'meta', 'link', 'title', 'template', 'noscript']);
/** Elements by which one recognizes that the clipboard carries more than bare text. */
const STRUCTURE =
  'h1,h2,h3,h4,h5,h6,strong,b,em,i,a[href],ul,ol,table,blockquote,pre,code,img,s,del,strike';

const tag = (node: Node): string =>
  node.nodeType === 1 ? (node as Element).tagName.toLowerCase() : '';
const styleOf = (el: Element): string => (el.getAttribute('style') ?? '').toLowerCase();

/** Bold/italic/strikethrough from the style — Google Docs and Word set `span` instead of `b`. */
function styleMarks(el: Element): { bold: boolean; italic: boolean; strike: boolean } {
  const style = styleOf(el);
  const weight = /font-weight:\s*([^;]+)/.exec(style)?.[1]?.trim() ?? '';
  return {
    bold: weight === 'bold' || weight === 'bolder' || Number(weight) >= 600,
    italic: /font-style:\s*italic/.test(style),
    strike: /text-decoration[^;]*line-through/.test(style),
  };
}

/** Characters that would otherwise become Markdown in running text. Sparing: only what really reinterprets. */
function escapeText(text: string): string {
  return (
    text
      .replace(/([\\`*])/g, '\\$1')
      // An underscore in the middle of a word (`datei_name`) emphasizes nothing — escape only at word edges.
      .replace(/(^|[\s(])_(?=\S)/g, '$1\\_')
      .replace(/(\S)_(?=[\s).,;:!?]|$)/g, '$1\\_')
      .replace(/^(\s*)([#>+-])(\s)/, '$1\\$2$3')
  );
}

function wrap(marker: string, inner: string): string {
  const text = inner.trim();
  if (!text) return inner;
  // Spaces belong before or after the marker: `** fett**` would not be bold.
  const lead = /^\s*/.exec(inner)?.[0] ?? '';
  const trail = /\s*$/.exec(inner)?.[0] ?? '';
  return `${lead}${marker}${text}${marker}${trail}`;
}

function inline(node: Node): string {
  if (node.nodeType === 3) return escapeText((node.textContent ?? '').replace(/\s+/g, ' '));
  if (node.nodeType !== 1) return '';
  const el = node as Element;
  const name = tag(el);
  if (SKIP.has(name)) return '';
  if (name === 'br') return '\n';
  if (name === 'img') {
    const src = el.getAttribute('src') ?? '';
    const alt = (el.getAttribute('alt') ?? '').trim();
    // Embedded image data would be a paragraph full of characters — only real addresses stay.
    return /^https?:\/\//i.test(src) ? `![${alt}](${src})` : alt;
  }
  if (name === 'code' || name === 'kbd' || name === 'samp' || name === 'tt') {
    const text = (el.textContent ?? '').trim();
    return text ? `\`${text.replace(/`/g, "'")}\`` : '';
  }
  let inner = Array.from(el.childNodes).map(inline).join('');
  if (name === 'a') {
    const href = (el.getAttribute('href') ?? '').trim();
    const text = inner.trim();
    if (!text) return '';
    if (!/^(https?:|mailto:)/i.test(href)) return inner;
    return text === href ? `<${href}>` : `[${text}](${href})`;
  }
  const marks = styleMarks(el);
  // Google Docs wraps everything in `<b style="font-weight:normal">` — that is not bold.
  const normalWeight = /font-weight:\s*(normal|400)/.test(styleOf(el));
  const bold = ((name === 'b' || name === 'strong') && !normalWeight) || marks.bold;
  const italic = name === 'i' || name === 'em' || marks.italic;
  const strike = name === 's' || name === 'del' || name === 'strike' || marks.strike;
  if (strike) inner = wrap('~~', inner);
  if (italic) inner = wrap('*', inner);
  if (bold) inner = wrap('**', inner);
  return inner;
}

/** Inline content of a block as a line (sequence), edges cleaned up. */
function inlineOf(el: Element): string {
  return Array.from(el.childNodes)
    .map(inline)
    .join('')
    .replace(/[ \t]*\n[ \t]*/g, '\n')
    .replace(/[ \t]{2,}/g, ' ')
    .trim();
}

function tableOf(el: Element): string {
  const rows = Array.from(el.querySelectorAll('tr')).filter((tr) => tr.closest('table') === el);
  const grid = rows
    .map((tr) =>
      Array.from(tr.children)
        .filter((c) => tag(c) === 'td' || tag(c) === 'th')
        .map((c) => inlineOf(c).replace(/\n+/g, ' '))
    )
    .filter((r) => r.length > 0);
  if (grid.length === 0) return '';
  const cols = Math.max(...grid.map((r) => r.length));
  // A single cell is a layout frame (Outlook), not a table.
  if (cols === 1 && grid.length === 1) return grid[0]?.[0] ?? '';
  const fill = (row: string[]) => Array.from({ length: cols }, (_, c) => row[c] ?? '');
  const [head, ...rest] = grid;
  const model: TableModel = {
    header: fill(head ?? []),
    align: Array.from({ length: cols }, () => null),
    rows: rest.map(fill),
  };
  return serializeTable(model);
}

function listOf(el: Element, depth: number): string {
  const ordered = tag(el) === 'ol';
  let n = Number(el.getAttribute('start') ?? '1') || 1;
  const lines: string[] = [];
  for (const child of Array.from(el.children)) {
    if (tag(child) !== 'li') {
      // Word and some web pages hang the sublist directly in the list instead of in the item.
      if (tag(child) === 'ul' || tag(child) === 'ol') lines.push(listOf(child, depth + 1));
      continue;
    }
    const nested: string[] = [];
    const own = document.createElement('div');
    for (const part of Array.from(child.childNodes)) {
      if (tag(part) === 'ul' || tag(part) === 'ol') nested.push(listOf(part as Element, depth + 1));
      else own.appendChild(part.cloneNode(true));
    }
    const box = own.querySelector('input[type="checkbox"]');
    const task = box ? ((box as HTMLInputElement).checked ? '[x] ' : '[ ] ') : '';
    const text = inlineOf(own).replace(/\n+/g, ' ');
    const marker = ordered ? `${n}. ` : '- ';
    n += 1;
    lines.push(`${'  '.repeat(depth)}${marker}${task}${text}`);
    lines.push(...nested);
  }
  return lines.filter((l) => l !== '').join('\n');
}

/** Word writes lists as paragraphs with `mso-list` in the style — level from `level<n>`. */
function wordListItem(el: Element): { depth: number; ordered: boolean; text: string } | null {
  const style = styleOf(el);
  if (!/mso-list:/.test(style)) return null;
  const depth = Math.max(0, Number(/level(\d+)/.exec(style)?.[1] ?? '1') - 1);
  const copy = el.cloneNode(true) as Element;
  // The bullet character sits between `<!--[if !supportLists]-->` and `<!--[endif]-->`.
  let marker = '';
  const walker = document.createTreeWalker(copy, NodeFilter.SHOW_COMMENT);
  const comments: Comment[] = [];
  while (walker.nextNode()) comments.push(walker.currentNode as Comment);
  for (const c of comments) {
    if (!/supportLists/i.test(c.data)) continue;
    let next = c.nextSibling;
    while (next && !(next.nodeType === 8 && /endif/i.test((next as Comment).data))) {
      marker += next.textContent ?? '';
      const drop = next;
      next = next.nextSibling;
      drop.parentNode?.removeChild(drop);
    }
  }
  return { depth, ordered: /^\s*(\d+|[a-z])[.)]/i.test(marker), text: inlineOf(copy) };
}

function blocks(parent: Node, out: string[]): void {
  let run: Node[] = [];
  const flush = () => {
    if (run.length === 0) return;
    const holder = document.createElement('div');
    run.forEach((n) => holder.appendChild(n.cloneNode(true)));
    const text = inlineOf(holder);
    if (text) out.push(text);
    run = [];
  };
  let wordList: string[] = [];
  let wordCount = 0;
  const flushWordList = () => {
    if (wordList.length) out.push(wordList.join('\n'));
    wordList = [];
    wordCount = 0;
  };
  for (const node of Array.from(parent.childNodes)) {
    const name = tag(node);
    if (node.nodeType === 8 || SKIP.has(name)) continue;
    if (!BLOCKS.has(name)) {
      run.push(node);
      continue;
    }
    flush();
    const el = node as Element;
    const word = name === 'p' ? wordListItem(el) : null;
    if (word) {
      wordCount += 1;
      wordList.push(
        `${'  '.repeat(word.depth)}${word.ordered ? `${wordCount}. ` : '- '}${word.text}`
      );
      continue;
    }
    flushWordList();
    if (/^h[1-6]$/.test(name)) {
      const text = inlineOf(el).replace(/\n+/g, ' ');
      if (text)
        out.push(`${'#'.repeat(Number(name.slice(1)))} ${text.replace(/^\*\*(.*)\*\*$/, '$1')}`);
    } else if (name === 'ul' || name === 'ol') {
      const list = listOf(el, 0);
      if (list) out.push(list);
    } else if (name === 'table') {
      const table = tableOf(el);
      if (table) out.push(table);
    } else if (name === 'pre') {
      const code = (el.textContent ?? '').replace(/\n+$/, '');
      if (code.trim()) out.push(`\`\`\`\n${code}\n\`\`\``);
    } else if (name === 'blockquote') {
      const inner: string[] = [];
      blocks(el, inner);
      const quoted = inner
        .join('\n\n')
        .split('\n')
        .map((l) => (l ? `> ${l}` : '>'))
        .join('\n');
      if (quoted) out.push(quoted);
    } else if (name === 'hr') {
      out.push('---');
    } else if (el.querySelector(Array.from(BLOCKS).join(','))) {
      blocks(el, out);
    } else {
      const text = inlineOf(el);
      if (text) out.push(text);
    }
  }
  flush();
  flushWordList();
}

/** Whether the clipboard carries formatting that makes translating worthwhile. Editor copies do not. */
export function hasStructure(html: string): boolean {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  if (doc.body.querySelector(STRUCTURE)) return true;
  return Array.from(doc.body.querySelectorAll('span,p')).some((el) => {
    if (/mso-list:/.test(styleOf(el))) return true;
    const m = styleMarks(el);
    return m.bold || m.italic || m.strike;
  });
}

/** Clipboard HTML → Markdown. Empty text if nothing displayable is in it. */
export function htmlToMarkdown(html: string): string {
  const doc = new DOMParser().parseFromString(html, 'text/html');
  const out: string[] = [];
  blocks(doc.body, out);
  return out
    .join('\n\n')
    .replace(/\u00a0/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
}

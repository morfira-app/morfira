/**
 * The YAML header of a note as a list of properties (notebook editor, A6) — pure.
 *
 * The form above the page changes **only the lines of the property that is touched**; everything
 * else stays character-exact. A full YAML writer would reshape quotation marks, order and
 * comments and thereby create versions without content (the same consideration as ADR 0381). What
 * the form does not understand (nested values, multi-line texts), it shows as raw text and does
 * not touch.
 */

export type PropertyKind = 'text' | 'list' | 'raw';

export interface Property {
  key: string;
  kind: PropertyKind;
  /** Scalar value without quotation marks (`kind: 'text'`). */
  value: string;
  /** Entries of a list (`kind: 'list'`). */
  items: string[];
  /** Lines of the header that belong to this property (from 0, without the `---` lines). */
  start: number;
  end: number;
}

export interface Frontmatter {
  properties: Property[];
  /** The lines between the `---`. */
  lines: string[];
  /** Length of the whole header in the text, including the closing `---` and line end. */
  length: number;
}

const HEAD = /^---[ \t]*\r?\n([\s\S]*?)\r?\n---[ \t]*(?:\r?\n|$)/;
const EMPTY_HEAD = /^---[ \t]*\r?\n---[ \t]*(?:\r?\n|$)/;
const KEY = /^([A-Za-zÀ-ÿ_][^:#]*?):(?:[ \t]+(.*))?$/;

function unquote(raw: string): string {
  const v = raw.trim();
  if (v.length >= 2 && v.startsWith('"') && v.endsWith('"')) {
    return v.slice(1, -1).replace(/\\"/g, '"').replace(/\\\\/g, '\\');
  }
  if (v.length >= 2 && v.startsWith("'") && v.endsWith("'"))
    return v.slice(1, -1).replace(/''/g, "'");
  return v;
}

/** Split `[a, "b, c", d]` into entries — commas in quotation marks do not separate. */
function splitInlineList(inner: string): string[] {
  const items: string[] = [];
  let item = '';
  let quote = '';
  for (const ch of inner) {
    if (quote) {
      item += ch;
      if (ch === quote) quote = '';
    } else if (ch === '"' || ch === "'") {
      quote = ch;
      item += ch;
    } else if (ch === ',') {
      items.push(item);
      item = '';
    } else {
      item += ch;
    }
  }
  items.push(item);
  return items.map(unquote).filter((i) => i !== '');
}

/** Read the header — `null` if the text has none. */
export function parseFrontmatter(text: string): Frontmatter | null {
  const empty = EMPTY_HEAD.exec(text);
  if (empty) return { properties: [], lines: [], length: empty[0].length };
  const match = HEAD.exec(text);
  if (!match) return null;
  const lines = (match[1] ?? '').split(/\r?\n/);
  const properties: Property[] = [];
  let i = 0;
  while (i < lines.length) {
    const line = lines[i] ?? '';
    const kv = /^\s/.test(line) ? null : KEY.exec(line);
    if (!kv) {
      i += 1;
      continue;
    }
    const key = (kv[1] ?? '').trim();
    const rest = (kv[2] ?? '').trim();
    // Following lines: indented or list entry — they belong to this property.
    let end = i;
    while (end + 1 < lines.length && /^(\s+\S|-\s|-$)/.test(lines[end + 1] ?? '')) end += 1;
    const follow = lines.slice(i + 1, end + 1);
    let prop: Property;
    if (rest === '' && follow.length > 0 && follow.every((l) => /^\s*-(\s+|$)/.test(l))) {
      prop = {
        key,
        kind: 'list',
        value: '',
        items: follow.map((l) => unquote(l.replace(/^\s*-\s*/, ''))).filter((v) => v !== ''),
        start: i,
        end,
      };
    } else if (follow.length === 0 && /^\[.*\]$/.test(rest)) {
      prop = {
        key,
        kind: 'list',
        value: '',
        items: splitInlineList(rest.slice(1, -1)),
        start: i,
        end,
      };
    } else if (follow.length === 0 && !/^[|>{&*!]/.test(rest)) {
      prop = { key, kind: 'text', value: unquote(rest), items: [], start: i, end };
    } else {
      prop = { key, kind: 'raw', value: [rest, ...follow].join('\n'), items: [], start: i, end };
    }
    properties.push(prop);
    i = end + 1;
  }
  return { properties, lines, length: match[0].length };
}

/** Whether a value without quotation marks would mean something other than the text that is meant. */
function needsQuotes(value: string): boolean {
  if (value === '') return false;
  if (value !== value.trim()) return true;
  if (/^[[\]{}>|*&!%@`"'#?-]/.test(value) && !/^-?\d/.test(value)) return true;
  return /:\s|:$|\s#/.test(value);
}

/** Write a scalar value so that YAML reads it back exactly the same. */
export function yamlScalar(value: string): string {
  const v = value.replace(/\r?\n/g, ' ');
  return needsQuotes(v) ? `"${v.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"` : v;
}

function linesFor(key: string, value: string | readonly string[]): string[] {
  if (typeof value === 'string') return [value === '' ? `${key}:` : `${key}: ${yamlScalar(value)}`];
  const items = value.map((v) => v.trim()).filter((v) => v !== '');
  if (items.length === 0) return [`${key}: []`];
  return [`${key}:`, ...items.map((v) => `  - ${yamlScalar(v)}`)];
}

function rebuild(text: string, fm: Frontmatter | null, lines: string[]): string {
  const body = fm ? text.slice(fm.length) : text;
  if (lines.length === 0) return body.replace(/^\r?\n/, '');
  return `---\n${lines.join('\n')}\n---\n${body}`;
}

/**
 * Set a property (text or list). Existing ones are replaced in place, new ones go at the end; if
 * the text has no header yet, one is created.
 */
export function setProperty(text: string, key: string, value: string | readonly string[]): string {
  const fm = parseFrontmatter(text);
  const lines = fm ? [...fm.lines] : [];
  const prop = fm?.properties.find((p) => p.key === key);
  const neu = linesFor(key, value);
  if (prop) lines.splice(prop.start, prop.end - prop.start + 1, ...neu);
  else lines.push(...neu);
  return rebuild(text, fm, lines);
}

/** Remove a property; the last one takes the header with it. */
export function removeProperty(text: string, key: string): string {
  const fm = parseFrontmatter(text);
  const prop = fm?.properties.find((p) => p.key === key);
  if (!fm || !prop) return text;
  const lines = [...fm.lines];
  lines.splice(prop.start, prop.end - prop.start + 1);
  return rebuild(text, fm, lines.some((l) => l.trim() !== '') ? lines : []);
}

/** Rename a property — only the key, the value stays character-exact. */
export function renameProperty(text: string, key: string, next: string): string {
  const fm = parseFrontmatter(text);
  const prop = fm?.properties.find((p) => p.key === key);
  const name = next.trim().replace(/[:#]/g, '');
  if (!fm || !prop || !name || fm.properties.some((p) => p.key === name)) return text;
  const lines = [...fm.lines];
  lines[prop.start] = (lines[prop.start] ?? '').replace(/^[^:]*/, name);
  return rebuild(text, fm, lines);
}

/** How a value appears in the form: date and yes/no get a field of their own. */
export function valueType(value: string): 'date' | 'boolean' | 'text' {
  if (/^\d{4}-\d{2}-\d{2}$/.test(value)) return 'date';
  if (/^(true|false)$/i.test(value)) return 'boolean';
  return 'text';
}

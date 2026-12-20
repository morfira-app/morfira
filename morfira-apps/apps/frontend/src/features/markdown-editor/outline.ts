/**
 * Outline and key figures of a page (notebook editor, B5/B6) — pure.
 */

export interface OutlineEntry {
  level: number;
  title: string;
  /** Line from 0 and character position of the line start. */
  line: number;
  from: number;
}

/**
 * The headings of a Markdown text with level and location — the same rule as
 * `markdownHeadings`: only `#` headings, nothing inside a code block.
 */
export function outlineOf(text: string): OutlineEntry[] {
  const entries: OutlineEntry[] = [];
  let inFence = false;
  let from = 0;
  const lines = text.split('\n');
  for (let i = 0; i < lines.length; i += 1) {
    const line = (lines[i] ?? '').replace(/\r$/, '');
    if (/^\s*(```|~~~)/.test(line)) inFence = !inFence;
    else if (!inFence) {
      const m = /^(#{1,6})\s+(.*?)\s*#*\s*$/.exec(line);
      const title = m?.[2]?.trim();
      if (m && title) entries.push({ level: (m[1] ?? '').length, title, line: i, from });
    }
    from += (lines[i] ?? '').length + 1;
  }
  return entries;
}

/** Heading as readable text: without emphasis characters and link brackets. */
export function plainHeading(title: string): string {
  return title
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/[*_`~]/g, '')
    .trim();
}

/**
 * Range of the section under a heading: up to the next heading of the same or a higher level
 * (lines from 0, `end` exclusive).
 */
export function sectionRange(
  entries: readonly OutlineEntry[],
  index: number,
  lineCount: number
): { start: number; end: number } | null {
  const entry = entries[index];
  if (!entry) return null;
  const next = entries.slice(index + 1).find((e) => e.level <= entry.level);
  return { start: entry.line, end: next ? next.line : lineCount };
}

export interface TextStats {
  words: number;
  characters: number;
  /** Reading time in minutes, at least one when text is present (200 words per minute). */
  minutes: number;
}

/** Words, characters and reading time — what is counted is the text, not YAML header and Markdown characters. */
export function textStats(text: string): TextStats {
  const body = text
    .replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '')
    .replace(/!\[\[[^\]]*\]\]/g, ' ')
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+/gm, '')
    .replace(/[*_`~|]/g, ' ');
  const words = body.split(/\s+/).filter((w) => /[\p{L}\p{N}]/u.test(w)).length;
  return {
    words,
    characters: body.replace(/\s+/g, ' ').trim().length,
    minutes: words === 0 ? 0 : Math.max(1, Math.round(words / 200)),
  };
}

/** The start of a page as readable text — for the preview card of a link (pure). */
export function excerptOf(text: string, max = 280): string {
  const plain = text
    .replace(/^---[ \t]*\r?\n[\s\S]*?\r?\n---[ \t]*(?:\r?\n|$)/, '')
    .replace(/```[\s\S]*?```/g, ' ')
    .replace(/!\[\[[^\]]*\]\]/g, ' ')
    .replace(/\[\[([^\]|]*\|)?([^\]]*)\]\]/g, '$2')
    .replace(/\[([^\]]*)\]\([^)]*\)/g, '$1')
    .replace(/^\s*(#{1,6}|>|[-*+]|\d+[.)])\s+(\[[ xX]\]\s+)?/gm, '')
    .replace(/^\s*\|?[\s:|-]+\|?\s*$/gm, '')
    .replace(/[*_`~]/g, '')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > max ? `${plain.slice(0, max).replace(/\s+\S*$/, '')} …` : plain;
}

/** The text of a section including its heading — or the whole text if it does not exist. */
export function sectionText(text: string, heading: string): string {
  const wanted = (heading.split('›').pop() ?? '').trim().toLowerCase();
  if (!wanted) return text;
  const entries = outlineOf(text);
  const index = entries.findIndex(
    (e) => plainHeading(e.title).toLowerCase() === wanted || e.title.toLowerCase() === wanted
  );
  const lines = text.split('\n');
  const range = sectionRange(entries, index, lines.length);
  return range ? lines.slice(range.start, range.end).join('\n') : text;
}

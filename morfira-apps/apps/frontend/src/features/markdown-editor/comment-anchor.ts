/**
 * Where a comment hangs in the text (notebook editor, ADR 0520/0521) — pure.
 *
 * A comment lies **beside** the text and remembers the spot as a quote. It is found via the
 * wording — independent of line breaks and spaces, so that a re-wrapped paragraph keeps its
 * comment. If someone changes the wording itself, the comment hangs on the page instead of on the
 * spot; that is more honest than a position that now means something else.
 */

export const MAX_QUOTE = 500;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The selection as a quote: whitespace collapsed, shortened to the permitted length (pure). */
export function quoteOf(selection: string): string {
  const text = selection.replace(/\s+/g, ' ').trim();
  return text.length > MAX_QUOTE ? text.slice(0, MAX_QUOTE).replace(/\s+\S*$/, '') : text;
}

/** The spot of a quote in the text — the first occurrence, whitespace arbitrary (pure). */
export function findQuote(text: string, quote: string): { from: number; to: number } | null {
  const worte = quote.trim().split(/\s+/).filter(Boolean);
  if (worte.length === 0) return null;
  const m = new RegExp(worte.map(esc).join('\\s+')).exec(text);
  return m ? { from: m.index, to: m.index + m[0].length } : null;
}

/** The spots of several quotes, non-overlapping and in text order (pure). */
export function quoteRanges(
  text: string,
  quotes: readonly string[]
): { from: number; to: number; quote: string }[] {
  const out: { from: number; to: number; quote: string }[] = [];
  for (const quote of new Set(quotes)) {
    const hit = findQuote(text, quote);
    if (hit && !out.some((o) => hit.from < o.to && hit.to > o.from)) out.push({ ...hit, quote });
  }
  return out.sort((a, b) => a.from - b.from);
}

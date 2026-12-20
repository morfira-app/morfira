/**
 * Pure rules of restructuring (ADR 0505): the headings of a page as Core finds them for
 * splitting out — ATX (`## Title`), nothing in the YAML header, nothing in a code block. Equal
 * headings are counted (`occurrence`), so that the right one is meant.
 */

export interface Heading {
  text: string;
  level: number;
  /** Which heading with this text (case-insensitive), from 0. */
  occurrence: number;
}

const HEADING = /^(#{1,6})\s+(.*?)\s*#*\s*$/;
const FENCE = /^\s*(```|~~~)/;
const FRONTMATTER = /^---[ \t]*\n[\s\S]*?\n---[ \t]*(?:\n|$)/;

export function headingsOf(body: string): Heading[] {
  const content = body.replace(FRONTMATTER, '');
  const seen = new Map<string, number>();
  const out: Heading[] = [];
  let inFence = false;
  for (const line of content.split('\n')) {
    if (FENCE.test(line)) {
      inFence = !inFence;
      continue;
    }
    const m = inFence ? null : HEADING.exec(line);
    const text = m?.[2]?.trim();
    if (!m || !text) continue;
    const key = text.toLowerCase();
    const occurrence = seen.get(key) ?? 0;
    seen.set(key, occurrence + 1);
    out.push({ text, level: m[1]!.length, occurrence });
  }
  return out;
}

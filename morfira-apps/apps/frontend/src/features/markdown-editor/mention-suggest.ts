/**
 * Unlinked mentions of other pages in the text (notebook editor, ADR 0520) — pure.
 *
 * If the title of another page stands in running text without being a link, the editor offers to
 * link it. The sidebar shows the same as a list (tab "Erwähnungen" (mentions), via Core); here it
 * happens at the place where one writes — and only via the titles that the notebook knows.
 */

export interface Mention {
  from: number;
  to: number;
  /** Title of the page the spot would link to. */
  title: string;
}

/** Shorter titles ("Dach", "IT") would hit in every second sentence — from here on it is suggested. */
export const MIN_TITLE = 4;
const MAX_TITLES = 3000;

const esc = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
const cache = new WeakMap<readonly string[], { re: RegExp | null; byKey: Map<string, string> }>();

function matcher(titles: readonly string[]) {
  let hit = cache.get(titles);
  if (!hit) {
    const byKey = new Map<string, string>();
    for (const t of titles) {
      const clean = t.trim();
      if (clean.length >= MIN_TITLE && !byKey.has(clean.toLowerCase()))
        byKey.set(clean.toLowerCase(), clean);
      if (byKey.size >= MAX_TITLES) break;
    }
    // Longest first: "Dach Meier Anbau" wins over "Dach Meier".
    const alt = [...byKey.values()].sort((a, b) => b.length - a.length).map(esc);
    hit = {
      re: alt.length
        ? new RegExp(`(?<![\\p{L}\\p{N}_])(?:${alt.join('|')})(?![\\p{L}\\p{N}_])`, 'giu')
        : null,
      byKey,
    };
    cache.set(titles, hit);
  }
  return hit;
}

/** Ranges of a line in which nothing is suggested: wiki links, links, code, addresses. */
const BLOCKED = /!?\[\[[^\]\n]*\]\]|!?\[[^\]\n]*\]\([^)\n]*\)|`[^`\n]*`|https?:\/\/\S+|<[^>\n]+>/g;

/**
 * The mentions in a line. `own` is the title of the page itself — nobody links to themselves.
 * Heading, list and quote characters do not interfere; in a code line one does not call the
 * function at all.
 */
export function unlinkedMentions(line: string, titles: readonly string[], own = ''): Mention[] {
  const { re, byKey } = matcher(titles);
  if (!re || line.length < MIN_TITLE) return [];
  const gesperrt: [number, number][] = [];
  for (const m of line.matchAll(BLOCKED)) gesperrt.push([m.index ?? 0, (m.index ?? 0) + m[0].length]);
  const eigener = own.trim().toLowerCase();
  const out: Mention[] = [];
  re.lastIndex = 0;
  for (const m of line.matchAll(re)) {
    const from = m.index ?? 0;
    const to = from + m[0].length;
    const title = byKey.get(m[0].toLowerCase());
    if (!title || title.toLowerCase() === eigener) continue;
    if (gesperrt.some(([a, b]) => from < b && to > a)) continue;
    out.push({ from, to, title });
  }
  return out;
}

/** The link that replaces the spot: the title itself or — with a different spelling — with an alias. */
export function mentionLink(text: string, title: string): string {
  return text === title ? `[[${title}]]` : `[[${title}|${text}]]`;
}

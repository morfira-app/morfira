/**
 * Citations of a Knowledge answer (Knowledge expansion M2, ADR 0341) — pure, testable.
 *
 * Core numbers the context per citation and passes each citation this number as `ref`
 * (Core ADR-058). The `[2]` of an answer is thus the citation with `ref: 2` — and here it becomes
 * a link to exactly the section the statement comes from.
 */

/** A citation, as Morfira Core reports it. */
export interface Fundstelle {
  /** The number under which the answer cites it. Older Core versions do not send it. */
  ref?: number;
  title?: string;
  uri?: string;
  /** Heading path of the section, e.g. `Abrechnung › Regiestunden`. */
  heading?: string;
  document_id?: string;
}

/** The number of a citation: `ref` from Core, otherwise its position in the list. */
export function refOf(quelle: Fundstelle, index: number): number {
  return typeof quelle.ref === 'number' && Number.isInteger(quelle.ref) ? quelle.ref : index + 1;
}

/** The section that is jumped to: the last heading of the path. */
export function sectionOf(heading: string | undefined): string {
  return (heading ?? '').split('›').pop()?.trim() ?? '';
}

/**
 * Label of a citation: title › section. If the heading path begins with the title —
 * the first heading of a note is often its title — it appears only once.
 */
export function sourceLabel(quelle: Fundstelle): string {
  const title = (quelle.title ?? '').trim();
  const path = (quelle.heading ?? '')
    .split('›')
    .map((part) => part.trim())
    .filter(Boolean);
  if (title && path[0]?.toLowerCase() === title.toLowerCase()) path.shift();
  return [title, ...path].filter(Boolean).join(' › ') || quelle.uri || '';
}

/**
 * Where a citation leads: the note's address and, if there is a section, `section=` —
 * the note editor jumps there. Without a prefix or without a note identifier (a file source) there
 * is no target.
 */
export function sourceHref(prefix: string, quelle: Fundstelle): string | null {
  if (!prefix || !quelle.document_id) return null;
  const base = `${prefix}${quelle.document_id}`;
  const section = sectionOf(quelle.heading);
  if (!section) return base;
  return `${base}${base.includes('?') ? '&' : '?'}section=${encodeURIComponent(section)}`;
}

/** Prefix of the citation links in the Markdown; the element turns them into the references to citations. */
export const CITATION_HREF = '#fundstelle-';

/** `[1]`, `[1, 3]` — but not a Markdown link `[1](…)` and not a reference `[1]:`. */
const CITATION = /\[(\d{1,3}(?:\s*[,;]\s*\d{1,3})*)\](?![(:[])/g;

/**
 * Turn the citations `[n]` of the answer into links when citation `n` exists. Unknown numbers
 * stay text — a link into nothing would be an assertion. Code (blocks and `…`) stays untouched.
 */
export function linkCitations(answer: string, refs: ReadonlySet<number>): string {
  if (refs.size === 0) return answer;
  // Odd parts are code: fences ```…``` and inline code `…`.
  return answer
    .split(/(```[\s\S]*?(?:```|$)|`[^`\n]*`)/)
    .map((part, i) =>
      i % 2 === 1
        ? part
        : part.replace(CITATION, (match, list: string) => {
            const numbers = list.split(/[,;]/).map((n) => Number(n.trim()));
            if (!numbers.some((n) => refs.has(n))) return match;
            return numbers
              .map((n) => (refs.has(n) ? `[\\[${n}\\]](${CITATION_HREF}${n})` : `\\[${n}\\]`))
              .join('');
          })
    )
    .join('');
}

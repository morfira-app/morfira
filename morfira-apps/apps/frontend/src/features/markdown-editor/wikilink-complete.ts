import type { Completion, CompletionContext, CompletionResult } from '@codemirror/autocomplete';

/**
 * `[[` completion for note links.
 *
 * The decomposition is deliberately pulled out as a **pure** function: it decides whether the
 * cursor is in an open wikilink and which prefix has already been typed — that is the logic that
 * can go wrong, and it is testable without CodeMirror.
 */
export interface WikilinkContext {
  /** Position from which the link text begins (directly after `[[`). */
  from: number;
  /** What the user has typed up to the cursor. */
  typed: string;
}

/**
 * Finds an open `[[…` link to the left of the cursor.
 *
 * Open means: there is a `[[` before the cursor, and between them stands no `]]` (the link would
 * already be closed) and no line break (wikilinks are single-line). A `|` ends the title part —
 * after it stands the display text, for which there are no suggestions.
 */
export function findWikilinkContext(textBefore: string, cursor: number): WikilinkContext | null {
  const open = textBefore.lastIndexOf('[[');
  if (open === -1) return null;
  const inner = textBefore.slice(open + 2);
  if (inner.includes(']]') || inner.includes('\n') || inner.includes('|')) return null;
  return { from: cursor - inner.length, typed: inner };
}

/**
 * Decompose `[[Title#Sec`: target note and the typed section prefix (pure). Without `#` it is no
 * section link. `[[#Sec` means the note itself — the title is then empty.
 */
export function splitHeadingTarget(typed: string): { title: string; heading: string } | null {
  const hash = typed.indexOf('#');
  if (hash === -1) return null;
  return { title: typed.slice(0, hash).trim(), heading: typed.slice(hash + 1) };
}

/**
 * Headings of a Markdown text in document order (pure) — the same rule as Core's
 * `heading_titles`: only `#` headings, nothing inside a code block, empty sections count too.
 */
export function markdownHeadings(text: string): string[] {
  const headings: string[] = [];
  let inFence = false;
  for (const line of text.split(/\r?\n/)) {
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const match = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line);
    const title = match?.[1]?.trim();
    if (title) headings.push(title);
  }
  return headings;
}

/**
 * The line (from 0) of the heading to jump to — or `null`.
 *
 * The heading text is compared case-insensitively; a path (`Teil › Abschnitt`, which is how Core
 * names a location) counts with its last heading. A `#` in a code block is no heading — the same
 * rule as `markdownHeadings` and Core's splitter.
 */
export function headingLineIndex(text: string, heading: string): number | null {
  const wanted = (heading.split('›').pop() ?? '').trim().toLowerCase();
  if (!wanted) return null;
  let inFence = false;
  const lines = text.split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i] ?? '';
    if (/^\s*(```|~~~)/.test(line)) {
      inFence = !inFence;
      continue;
    }
    if (inFence) continue;
    const title = /^#{1,6}\s+(.*?)\s*#*\s*$/.exec(line)?.[1]?.trim();
    if (title && title.toLowerCase() === wanted) return i;
  }
  return null;
}

/** Titles that match the typed prefix — case ignored, order preserved. */
export function matchTitles(titles: readonly string[], typed: string, limit = 20): string[] {
  const needle = typed.trim().toLowerCase();
  const seen = new Set<string>();
  const hits: string[] = [];
  for (const title of titles) {
    const clean = title.trim();
    if (!clean || seen.has(clean.toLowerCase())) continue;
    if (needle && !clean.toLowerCase().includes(needle)) continue;
    seen.add(clean.toLowerCase());
    hits.push(clean);
    if (hits.length >= limit) break;
  }
  return hits;
}

/**
 * What a suggestion inserts and how many characters after the cursor it overwrites (pure).
 *
 * When one types `[[`, the bracket completion places `]]` right after it. The suggestion brings
 * its brackets along itself — without reconciliation `[[Titel]]]]` stood afterward, and what one
 * kept typing landed between the two pairs (visual check 2026-10-04). So closing brackets already
 * present directly after the cursor are taken over instead of doubled.
 */
export function wikilinkInsertion(
  title: string,
  textAfter: string
): { insert: string; consume: number } {
  const consume = textAfter.startsWith(']]') ? 2 : textAfter.startsWith(']') ? 1 : 0;
  return { insert: `${title}]]`, consume };
}

/**
 * CodeMirror source for the suggestions. `titles()` is queried on every keystroke, so that newly
 * created notes can be suggested at once, without rebuilding the editor.
 *
 * If the link contains a `#`, the headings of the target note come (`headings(title)`, empty
 * title = the note itself) — `[[Handbuch#Url` suggests "Urlaub" (vacation). Without `headings` it
 * stays with titles, and after the `#` the completion is silent.
 */
export function wikilinkCompletion(
  titles: () => readonly string[],
  headings?: (title: string) => readonly string[]
) {
  return (context: CompletionContext): CompletionResult | null => {
    const line = context.state.doc.lineAt(context.pos);
    const before = context.state.sliceDoc(line.from, context.pos);
    const link = findWikilinkContext(before, context.pos);
    if (link === null) return null;
    const section = splitHeadingTarget(link.typed);
    if (section && !headings) return null;
    const candidates = section
      ? matchTitles(headings?.(section.title) ?? [], section.heading)
      : matchTitles(titles(), link.typed);
    const from = section ? link.from + link.typed.indexOf('#') + 1 : link.from;
    const options = candidates.map((label) => {
      // Close the brackets right away too — the link is then complete, and the cursor stands
      // after it, even if the bracket completion had already placed `]]`.
      const apply: Completion['apply'] = (view, _completion, start, to) => {
        const { insert, consume } = wikilinkInsertion(label, view.state.sliceDoc(to, to + 2));
        view.dispatch({
          changes: { from: start, to: to + consume, insert },
          selection: { anchor: start + insert.length },
        });
      };
      return { label, type: section ? 'property' : 'text', apply };
    });
    if (options.length === 0) return null;
    return { from, options, filter: false };
  };
}

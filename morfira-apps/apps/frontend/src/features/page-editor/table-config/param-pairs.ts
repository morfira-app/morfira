/**
 * Value→text pairs in the column editor (`badge`: `labels`, `colors`) — one line per pair, `value = text`.
 *
 * One line instead of a comma list because labels may contain commas; the equals sign
 * splits only once so that a text can carry one itself. A line that begins with the equals sign names
 * the empty value (`= open`): without a name a badge draws nothing for it (ADR 0639). Pure, so that the
 * way there and back is testable.
 */
export function parsePairs(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const zeile of text.split('\n')) {
    const i = zeile.indexOf('=');
    if (i < 0) continue;
    const anzeige = zeile.slice(i + 1).trim();
    if (anzeige) out[zeile.slice(0, i).trim()] = anzeige;
  }
  return out;
}

export function formatPairs(pairs: unknown): string {
  if (!pairs || typeof pairs !== 'object' || Array.isArray(pairs)) return '';
  return Object.entries(pairs as Record<string, unknown>)
    .map(([k, v]) => `${k} = ${String(v)}`.trimStart())
    .join('\n');
}

/**
 * Value→text pairs in the column editor (`badge`: `labels`, `colors`) — one line per pair, `value = text`.
 *
 * One line instead of a comma list because labels may contain commas; the equals sign
 * splits only once so that a text can carry one itself. Pure, so that the way there and back is
 * testable.
 */
export function parsePairs(text: string): Record<string, string> {
  const out: Record<string, string> = {};
  for (const zeile of text.split('\n')) {
    const i = zeile.indexOf('=');
    if (i <= 0) continue;
    const wert = zeile.slice(0, i).trim();
    const anzeige = zeile.slice(i + 1).trim();
    if (wert && anzeige) out[wert] = anzeige;
  }
  return out;
}

export function formatPairs(pairs: unknown): string {
  if (!pairs || typeof pairs !== 'object' || Array.isArray(pairs)) return '';
  return Object.entries(pairs as Record<string, unknown>)
    .map(([k, v]) => `${k} = ${String(v)}`)
    .join('\n');
}

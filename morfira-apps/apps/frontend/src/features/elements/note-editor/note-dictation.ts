/**
 * Dictation in the notebook (ADR 0522) — the pure parts.
 *
 * The dictated text arrives at the caret, as if typed. Unlike a result of the AI help
 * it needs no comparison: these are the human's own words, and undo takes them back.
 */

/**
 * The text with the spacing the spot needs (pure): a space after a word, nothing at the
 * start of a line or after a space — and a space after it, so that one can keep dictating.
 */
export function dictationInsert(before: string, text: string): string {
  const sauber = text.replace(/\s+/g, ' ').trim();
  if (!sauber) return '';
  const davor = before === '' || /\s$/.test(before) ? '' : ' ';
  return `${davor}${sauber} `;
}

/** `mm:ss` for the running recording (pure). */
export function aufnahmeZeit(sekunden: number): string {
  const s = Math.max(0, Math.floor(sekunden));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

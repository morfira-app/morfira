/**
 * JSON with sorted keys: two values with the same content give the same text, whatever the order of
 * their fields. Lists keep their order, a field without a value (`undefined`) does not count.
 *
 * Every confirmation code of a structured input hangs on this form (ADR 0642). A model repeats its
 * input from the run log, and there it is `jsonb`, which stores keys in an order of its own. With a
 * plain `JSON.stringify` the same records gave a new code, and the person confirmed again and again.
 */
export function kanonisch(wert: unknown): string {
  if (Array.isArray(wert)) return `[${wert.map(kanonisch).join(',')}]`;
  if (wert && typeof wert === 'object') {
    const o = wert as Record<string, unknown>;
    return `{${Object.keys(o)
      .sort()
      .filter((k) => o[k] !== undefined)
      .map((k) => `${JSON.stringify(k)}:${kanonisch(o[k])}`)
      .join(',')}}`;
  }
  return JSON.stringify(wert) ?? 'null';
}

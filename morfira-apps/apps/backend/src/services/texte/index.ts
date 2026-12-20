import { DE, type TextKey } from './de.js';
import { EN } from './en.js';
import { formatLocale, instanceDefaultLocale, userLocale } from '../locale.js';

export type { TextKey } from './de.js';

/**
 * **The server's small text catalog** (ADR 0592) — for texts that reach a person without a browser.
 * German and English; any other language (a third one in the frontend manifest, ADR 0026) gets
 * English, the language the instance can always be addressed in.
 */
const KATALOGE: Record<string, Record<TextKey, string>> = { de: DE, en: EN };

/** The catalog of a language — `de-AT` uses `de`, an unknown language English. */
function katalog(sprache: string): Record<TextKey, string> {
  return KATALOGE[sprache.slice(0, 2).toLowerCase()] ?? EN;
}

/** Pure: the text of `key` in `sprache`, placeholders `{{name}}` filled from `werte` (as given). */
export function text(
  sprache: string,
  key: TextKey,
  werte: Record<string, string | number> = {}
): string {
  return katalog(sprache)[key].replace(/\{\{\s*(\w+)\s*\}\}/g, (ganz, name: string) =>
    name in werte ? String(werte[name]) : ganz
  );
}

/** A number in the format of the language and the instance's region (ADR 0590). */
export function zahl(sprache: string, n: number, optionen?: Intl.NumberFormatOptions): string {
  return new Intl.NumberFormat(formatLocale(sprache.slice(0, 2)), optionen).format(n);
}

/** A point in time (ISO or `Date`) in the format of the language and region. */
export function datum(
  sprache: string,
  wert: string | Date,
  optionen: Intl.DateTimeFormatOptions = { dateStyle: 'medium', timeStyle: 'short' }
): string {
  const d = typeof wert === 'string' ? new Date(wert) : wert;
  if (Number.isNaN(d.getTime())) return String(wert);
  return new Intl.DateTimeFormat(formatLocale(sprache.slice(0, 2)), optionen).format(d);
}

/** The language a person reads in (their choice, else the instance default — ADR 0589). */
export async function spracheVon(person: string): Promise<string> {
  return userLocale(person);
}

/** The language of texts to the operators (alerts, operations mail) — the instance default. */
export function betriebsSprache(): string {
  return instanceDefaultLocale();
}

import de from './de.json';
import en from './en.json';
import schemaDe from './schema/de.json';
import schemaEn from './schema/en.json';
import { nestKeys } from '../lib/schema-texte.js';

/**
 * Data-driven locale list (G6): this manifest is the **only** place that knows the
 * supported platform languages. A new language = one locale bundle
 * (`<code>.json`) + one entry here — no change to `i18n.ts`, `KontoMenue`,
 * `LocalizableField`, `localizeDeep` or the `$i18n` logic (all already locale-agnostic).
 * German remains default + `fallbackLng`.
 *
 * The texts of the element settings live in their own flat files `schema/<code>.json`
 * (ADR 0026, Nachtrag AP5) and hang under `schema` — a language brings both files.
 */
export interface LocaleBundle {
  /** Two-letter code (ISO 639-1) — travels as Accept-Language/`sys.LOCALE`. */
  code: string;
  /** Short label for switcher/LocalizableField tabs. */
  label: string;
  messages: Record<string, unknown>;
}

export const DEFAULT_LOCALE = 'de';

export const LOCALE_BUNDLES: LocaleBundle[] = [
  { code: 'de', label: 'DE', messages: { ...de, schema: nestKeys(schemaDe) } },
  { code: 'en', label: 'EN', messages: { ...en, schema: nestKeys(schemaEn) } },
];

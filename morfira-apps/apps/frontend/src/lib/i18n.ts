import i18n from 'i18next';
import { initReactI18next } from 'react-i18next';
import LanguageDetector from 'i18next-browser-languagedetector';
import { DEFAULT_LOCALE, LOCALE_BUNDLES, type LocaleBundle } from '../locales/index.js';
import { LOCALE_STORAGE_KEY } from './locale-preferences.js';

export { DEFAULT_LOCALE };

/** Since G6 no longer a fixed union — the set of languages is data (locale manifest). */
export type Locale = string;

/** Pure: manifest → i18next resources. Tested — a new language needs no code here. */
export function buildResources(
  bundles: LocaleBundle[]
): Record<string, { translation: Record<string, unknown> }> {
  return Object.fromEntries(bundles.map((b) => [b.code, { translation: b.messages }]));
}

export const SUPPORTED_LOCALES: readonly string[] = LOCALE_BUNDLES.map((b) => b.code);
export {
  LOCALE_STORAGE_KEY,
  applyLocalePreferences,
  chooseLocale,
  rememberLocaleChoice,
  type LocalePreferences,
} from './locale-preferences.js';

/**
 * `<html lang>` follows the language of the interface (ADR 0622). It stood fixed as `de` in
 * `index.html`: a screen reader then read the English interface with German pronunciation
 * (WCAG 3.1.1). Only the language part counts, as for the translations (`de-DE` → `de`).
 */
export function syncDocumentLanguage(language: string | undefined): void {
  const code = (language ?? '').split('-')[0]?.trim().toLowerCase();
  if (code && typeof document !== 'undefined') document.documentElement.lang = code;
}

export function localeLabel(code: string): string {
  return LOCALE_BUNDLES.find((b) => b.code === code)?.label ?? code.toUpperCase();
}

void i18n
  .use(LanguageDetector)
  .use(initReactI18next)
  .init({
    resources: buildResources(LOCALE_BUNDLES),
    fallbackLng: DEFAULT_LOCALE,
    supportedLngs: [...SUPPORTED_LOCALES],
    // Only the two-letter language matters (de-DE → de).
    load: 'languageOnly',
    nonExplicitSupportedLngs: true,
    interpolation: { escapeValue: false },
    detection: {
      order: ['localStorage', 'navigator'],
      lookupLocalStorage: LOCALE_STORAGE_KEY,
      // Nothing is cached automatically (ADR 0589): the stored value means “chosen by the person”.
      // Cached on detection, a French browser would store the fallback `de` on its first visit, and
      // the instance default could never apply afterwards.
      caches: [],
    },
  });

i18n.on('initialized', () => syncDocumentLanguage(i18n.resolvedLanguage ?? i18n.language));
i18n.on('languageChanged', syncDocumentLanguage);
// With inline resources the start may already be over when the listeners are registered.
if (i18n.isInitialized) syncDocumentLanguage(i18n.resolvedLanguage ?? i18n.language);

export default i18n;

import i18n from 'i18next';
import { LOCALE_BUNDLES } from '../locales/index.js';

/**
 * Which language applies, and where a choice is kept (ADR 0589). Kept apart from `lib/i18n.ts`, which
 * initializes i18next with React: the sign-in hook and the shell need only this decision, and tests
 * that replace `react-i18next` must be able to import it.
 */

/** Where an explicit choice of this browser is kept (the server keeps it per person). */
export const LOCALE_STORAGE_KEY = 'morfira-lang';

const SUPPORTED: readonly string[] = LOCALE_BUNDLES.map((b) => b.code);

/** What the server says about languages: the instance default and the person's own choice. */
export interface LocalePreferences {
  default?: string | null | undefined;
  user?: string | null | undefined;
}

/**
 * Pure: which language applies (ADR 0589). Order: the person's choice on the server → the choice
 * stored in this browser → the first supported browser language → the instance default. Returns the
 * language and whether it is a choice to remember in this browser, or `null` if nothing is supported.
 */
export function chooseLocale(
  prefs: LocalePreferences,
  stored: string | null,
  browserLanguages: readonly string[],
  supported: readonly string[] = SUPPORTED
): { locale: string; remember: boolean } | null {
  const pick = (code: string | null | undefined): string | null => {
    const two = code?.trim().slice(0, 2).toLowerCase();
    return two && supported.includes(two) ? two : null;
  };
  const user = pick(prefs.user);
  if (user) return { locale: user, remember: true };
  const own = pick(stored);
  if (own) return { locale: own, remember: false };
  for (const lang of browserLanguages) {
    const browser = pick(lang);
    if (browser) return { locale: browser, remember: false };
  }
  const fallback = pick(prefs.default);
  return fallback ? { locale: fallback, remember: false } : null;
}

function readStored(): string | null {
  try {
    return localStorage.getItem(LOCALE_STORAGE_KEY);
  } catch {
    return null;
  }
}

function writeStored(locale: string): void {
  try {
    localStorage.setItem(LOCALE_STORAGE_KEY, locale);
  } catch {
    // Private mode or blocked storage: the server keeps the choice anyway.
  }
}

/** Apply what the server reports (shell start, sign-in page). Never overrides a choice without cause. */
export function applyLocalePreferences(prefs: LocalePreferences): void {
  const browser = typeof navigator === 'undefined' ? [] : [...(navigator.languages ?? [navigator.language])];
  const choice = chooseLocale(prefs, readStored(), browser);
  if (!choice) return;
  if (choice.remember) writeStored(choice.locale);
  if (choice.locale !== i18n.language) void i18n.changeLanguage(choice.locale);
}

/** The person picks a language (account menu): remembered in this browser; the caller switches and stores it on the server. */
export function rememberLocaleChoice(locale: string): void {
  writeStored(locale);
}


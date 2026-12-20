/**
 * Content i18n localizer — runs on backend AND frontend (shared package).
 *
 * A localizable content value is stored as an `$i18n` node:
 *   { "$i18n": { "de": "Hallo", "en": "Hello" } }
 *
 * `localizeDeep` walks an arbitrary JSON value and replaces every `$i18n` node
 * with the string for the active locale (falling back to `defaultLocale`, then
 * to the first available entry, then to an empty string). All other values are
 * returned unchanged. This keeps element components free of i18n logic — they
 * always receive plain strings.
 */

import type { I18nNode } from '@morfira/types';

export type { I18nNode } from '@morfira/types';

export const DEFAULT_LOCALE = 'de';

export type Localized<T> = T | I18nNode;

export function isI18nNode(value: unknown): value is I18nNode {
  return (
    typeof value === 'object' &&
    value !== null &&
    !Array.isArray(value) &&
    '$i18n' in value &&
    typeof (value as { $i18n: unknown }).$i18n === 'object' &&
    (value as { $i18n: unknown }).$i18n !== null
  );
}

/** Resolve a single `$i18n` node (or a plain string) to a string for `locale`. */
export function localizeValue(
  value: unknown,
  locale: string,
  defaultLocale = DEFAULT_LOCALE
): string {
  if (!isI18nNode(value)) {
    return value !== undefined && value !== null ? String(value) : '';
  }
  const dict = value.$i18n;
  const picked = dict[locale] ?? dict[defaultLocale] ?? Object.values(dict)[0];
  return picked ?? '';
}

/**
 * Recursively replace every `$i18n` node in `value` with the localized string.
 * Plain values, arrays and objects are traversed; non-i18n nodes stay intact.
 */
export function localizeDeep(
  value: unknown,
  locale: string,
  defaultLocale = DEFAULT_LOCALE
): unknown {
  if (isI18nNode(value)) {
    return localizeValue(value, locale, defaultLocale);
  }

  if (Array.isArray(value)) {
    return value.map((item) => localizeDeep(item, locale, defaultLocale));
  }

  if (typeof value === 'object' && value !== null) {
    const out: Record<string, unknown> = {};
    for (const [key, val] of Object.entries(value as Record<string, unknown>)) {
      out[key] = localizeDeep(val, locale, defaultLocale);
    }
    return out;
  }

  return value;
}

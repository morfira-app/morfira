// @vitest-environment node
import { describe, it, expect } from 'vitest';
import { LOCALE_BUNDLES, DEFAULT_LOCALE, type LocaleBundle } from '../locales/index.js';
import { buildResources, SUPPORTED_LOCALES, localeLabel } from '../lib/i18n.js';

describe('locale manifest (G6)', () => {
  it('contains unique ISO-639-1 codes and the default locale', () => {
    const codes = LOCALE_BUNDLES.map((b) => b.code);
    expect(new Set(codes).size).toBe(codes.length);
    for (const code of codes) expect(code).toMatch(/^[a-z]{2}$/);
    expect(codes).toContain(DEFAULT_LOCALE);
    expect(DEFAULT_LOCALE).toBe('de');
  });

  it('derives SUPPORTED_LOCALES and labels from the manifest', () => {
    expect(SUPPORTED_LOCALES).toEqual(LOCALE_BUNDLES.map((b) => b.code));
    expect(localeLabel('de')).toBe('DE');
    expect(localeLabel('zz')).toBe('ZZ'); // unknown code → code as label, no crash
  });

  it('a third language becomes usable through a bundle entry alone (acceptance)', () => {
    const third: LocaleBundle = { code: 'fr', label: 'FR', messages: { common: { ok: 'OK' } } };
    const resources = buildResources([...LOCALE_BUNDLES, third]);
    expect(Object.keys(resources)).toEqual(['de', 'en', 'fr']);
    expect(resources['fr']!.translation).toEqual(third.messages);
    // Existing bundles stay unchanged
    expect(resources['de']!.translation).toBe(LOCALE_BUNDLES[0]!.messages);
  });
});

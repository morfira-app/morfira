import { describe, it, expect, vi, beforeAll, afterEach } from 'vitest';
import { createElement, act } from 'react';
import { createRoot, type Root } from 'react-dom/client';
import type { AuthUser } from '../stores/auth-store.js';

/**
 * ADR 0589: which language applies, and where a choice is kept.
 *
 * Order: the person's choice on the server → the choice stored in this browser → the first supported
 * browser language → the instance default. Only a choice is stored, never a detected language —
 * otherwise a French browser would store the fallback on its first visit and the instance default
 * could never apply. The account menu stores a choice in the browser and on the server.
 */

const changeLanguage = vi.fn();
vi.mock('react-i18next', () => ({
  useTranslation: () => ({ t: (key: string) => key, i18n: { language: 'de', changeLanguage } }),
  initReactI18next: { type: '3rdParty', init: () => undefined },
}));
const put = vi.fn().mockResolvedValue({ data: {} });
vi.mock('../lib/api-client.js', () => ({ api: { put } }));

const { chooseLocale, LOCALE_STORAGE_KEY } = await import('../lib/i18n.js');
const { KontoMenue } = await import('../features/shell/KontoMenue.js');

const NUR = ['de', 'en'] as const;

describe('chooseLocale', () => {
  it('the person’s choice on the server wins and is remembered', () => {
    expect(chooseLocale({ user: 'en', default: 'de' }, 'de', ['de-DE'], NUR)).toEqual({
      locale: 'en',
      remember: true,
    });
  });

  it('then the choice of this browser', () => {
    expect(chooseLocale({ default: 'de' }, 'en', ['de-DE'], NUR)).toEqual({ locale: 'en', remember: false });
  });

  it('then the first supported browser language', () => {
    expect(chooseLocale({ default: 'de' }, null, ['fr-FR', 'en-US', 'de'], NUR)).toEqual({
      locale: 'en',
      remember: false,
    });
  });

  it('the instance default only if the browser speaks no supported language', () => {
    expect(chooseLocale({ default: 'en' }, null, ['fr-FR', 'it'], NUR)).toEqual({
      locale: 'en',
      remember: false,
    });
    expect(chooseLocale({ default: 'en' }, null, ['de-AT'], NUR)?.locale).toBe('de');
  });

  it('ignores unsupported or malformed values at every step', () => {
    expect(chooseLocale({ user: 'fr', default: 'xx' }, 'it', ['es'], NUR)).toBeNull();
    expect(chooseLocale({ user: 'EN' }, null, [], NUR)?.locale).toBe('en');
  });
});

describe('Account menu stores the choice', () => {
  beforeAll(() => {
    (globalThis as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;
  });
  let root: Root | undefined;
  let container: HTMLElement | undefined;
  afterEach(() => {
    if (root) act(() => root!.unmount());
    container?.remove();
    localStorage.removeItem(LOCALE_STORAGE_KEY);
    changeLanguage.mockReset();
    put.mockClear();
  });

  it('switches, remembers in the browser and stores on the server', () => {
    const user = { username: 'anna', displayName: 'Anna', roles: [], isAdmin: false } as unknown as AuthUser;
    container = document.createElement('div');
    document.body.appendChild(container);
    root = createRoot(container);
    act(() => root!.render(createElement(KontoMenue, { user, onKonto: vi.fn(), onLogout: vi.fn() })));
    const klick = (id: string) =>
      act(() => (container!.querySelector(`[data-testid="${id}"]`) as HTMLElement).click());
    klick('konto-menue');
    klick('konto-sprache-en');
    expect(changeLanguage).toHaveBeenCalledWith('en');
    expect(localStorage.getItem(LOCALE_STORAGE_KEY)).toBe('en');
    expect(put).toHaveBeenCalledWith('/api/branding/locale', { locale: 'en' });
  });
});
